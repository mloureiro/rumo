use std::fs::{self, DirBuilder};
use std::io;
use std::os::unix::fs::{DirBuilderExt, MetadataExt, PermissionsExt};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::AtomicBool;
use std::thread::{self, sleep};
use std::time::{Duration, Instant};

use crate::backup::Backups;
use crate::load;
use crate::lock::{self, Acquired, InstanceLock};
use crate::log_file::AppLog;
use crate::orphans;
use crate::paths::AppPaths;
use crate::spec::run_dir;
use crate::timestamp;
use crate::updates::bundle;
use crate::updates::document::{Fields, sync_folder};
use crate::updates::idle::{self, Hold};
use crate::updates::journal::{
    Job, JobResult, Journal, Kind, Left, Step, Swap, Verdict, WENT_BACK,
};
use crate::updates::launch::Launcher;
use crate::updates::preferences::Preferences;
use crate::updates::releases::version_numbers;
use crate::updates::staging::{self, app_name};
use crate::updates::started::Report;
use crate::upgrade::{self, RECORD_FILE};
use crate::worker_stop::Reason;

pub const BUNDLED_UPDATER: &str = "updater/rumo-updater";
pub const STAGING_FOLDER: &str = ".rumo-server-update";
pub const APP_MANAGEMENT: &str = "app-management";
pub const NOTED: &str = "noted";
// Both are removed by name, next to a data folder the owner chooses.
const REPLACED: &str = "rumo-update-replaced";
const RESTORING: &str = "rumo-update-restoring";
const INTERRUPTED: &str = "the update was interrupted before the app was replaced";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    pub lock: Duration,
    pub report: Duration,
    pub longest: Duration,
    pub busy_load: u64,
    pub steady: Duration,
    pub start: Duration,
    pub stop: Duration,
    pub relaunch: Duration,
    pub poll: Duration,
}

impl Limits {
    pub fn production() -> Limits {
        Limits {
            lock: Duration::from_secs(150),
            report: Duration::from_secs(180),
            longest: Duration::from_secs(15 * 60),
            busy_load: 200,
            steady: Duration::from_secs(30),
            start: Duration::from_secs(30),
            stop: Duration::from_secs(60),
            relaunch: Duration::from_secs(10 * 60),
            poll: Duration::from_millis(200),
        }
    }

    pub fn parse(text: &str) -> Option<Limits> {
        let mut limits = Limits::production();
        for pair in text.split(',') {
            let (key, value) = pair.split_once('=')?;
            let number = value.parse().ok()?;
            let value = Duration::from_millis(number);
            match key {
                "lock" => limits.lock = value,
                "report" => limits.report = value,
                "longest" => limits.longest = value,
                "busyLoad" => limits.busy_load = number,
                "steady" => limits.steady = value,
                "start" => limits.start = value,
                "stop" => limits.stop = value,
                "relaunch" => limits.relaunch = value,
                "poll" => limits.poll = value,
                _ => return None,
            }
        }
        Some(limits)
    }
}

// The places between two acts, where a test stops the updater to kill it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Point {
    Waiting,
    Locked,
    Copied,
    Replacing,
    Swapped,
    Parked,
    Launched,
    GoingBack,
    DataSwapped,
    DataRestored,
    SwappedBack,
    Ended,
}

impl Point {
    pub fn name(self) -> &'static str {
        match self {
            Point::Waiting => "waiting",
            Point::Locked => "locked",
            Point::Copied => "copied",
            Point::Replacing => "replacing",
            Point::Swapped => "swapped",
            Point::Parked => "parked",
            Point::Launched => "launched",
            Point::GoingBack => "going-back",
            Point::DataSwapped => "data-swapped",
            Point::DataRestored => "data-restored",
            Point::SwappedBack => "swapped-back",
            Point::Ended => "ended",
        }
    }
}

pub struct Updater<'a> {
    pub paths: AppPaths,
    pub launcher: &'a dyn Launcher,
    pub limits: Limits,
    pub log: AppLog,
    pub reached: &'a dyn Fn(Point),
}

struct Task {
    job: Job,
    swap: Swap,
}

impl Task {
    fn current(&self) -> Job {
        Job {
            swap: Some(self.swap.clone()),
            ..self.job.clone()
        }
    }
}

struct Previous {
    version: String,
    bundle: PathBuf,
}

pub fn staging_folder(app: &Path) -> PathBuf {
    app.parent()
        .unwrap_or_else(|| Path::new("/"))
        .join(STAGING_FOLDER)
}

pub fn is_running(paths: &AppPaths) -> bool {
    lock::is_held(&paths.updater_lock()).unwrap_or(false)
}

// Copies the updater out of the bundle, because the bundle is moved away while it runs.
pub fn launch_updater(paths: &AppPaths, resources: &Path) -> Result<(), String> {
    let target = paths.installed_updater();
    let copied = || -> io::Result<()> {
        let folder = target.parent().ok_or(io::ErrorKind::InvalidInput)?;
        DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(folder)?;
        let partial = bundle::partial_of(&target);
        let _ = fs::remove_file(&partial);
        fs::write(&partial, fs::read(resources.join(BUNDLED_UPDATER))?)?;
        fs::set_permissions(&partial, fs::Permissions::from_mode(0o700))?;
        fs::rename(&partial, &target)?;
        sync_folder(folder);
        Ok(())
    };
    copied().map_err(|error| format!("the updater cannot be copied: {error}"))?;
    spawn_updater(paths)
}

pub(crate) fn wait_until(limit: Duration, poll: Duration, mut done: impl FnMut() -> bool) -> bool {
    let started = Instant::now();
    loop {
        if done() {
            return true;
        }
        if started.elapsed() >= limit {
            return false;
        }
        sleep(poll);
    }
}

// Not by process: the old app may still be exiting after it let the lock go.
pub(crate) fn app_is_up(paths: &AppPaths) -> bool {
    lock::is_held(&paths.lock_file()).unwrap_or(false)
}

pub(crate) fn launch(
    paths: &AppPaths,
    launcher: &dyn Launcher,
    limits: Limits,
    log: &AppLog,
    app: &Path,
) {
    log.info(&format!("starting {}", app.display()));
    if let Err(error) = launcher.start(app) {
        log.error(&format!("the app was not started: {error}"));
    }
    if wait_until(limits.start, limits.poll, || app_is_up(paths)) {
        return;
    }
    log.info("the app is not up, opening it");
    if let Err(error) = launcher.open(app) {
        log.error(&format!("the app was not opened: {error}"));
    }
}

// In its own session, so that it outlives the app and a signal to the app's group misses it.
fn spawn_updater(paths: &AppPaths) -> Result<(), String> {
    let mut command = Command::new(paths.installed_updater());
    command
        .arg(paths.root())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    unsafe {
        command.pre_exec(|| {
            libc::setsid();
            Ok(())
        });
    }
    let mut child = command
        .spawn()
        .map_err(|error| format!("the updater cannot be started: {error}"))?;
    thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

fn previous(paths: &AppPaths) -> Option<Previous> {
    fs::read_dir(paths.update_previous())
        .ok()?
        .flatten()
        .filter_map(|entry| {
            let version = entry.file_name().into_string().ok()?;
            let numbers = version_numbers(&version)?;
            (bundle::version(&entry.path()).as_deref() == Some(&version)).then(|| {
                (
                    numbers,
                    Previous {
                        version,
                        bundle: entry.path(),
                    },
                )
            })
        })
        .max_by_key(|(numbers, _)| *numbers)
        .map(|(_, previous)| previous)
}

// Going back keeps the data, so it is offered only while the previous app can read it.
pub fn can_go_back(paths: &AppPaths) -> Result<String, String> {
    let previous = previous(paths).ok_or("there is no previous version on this Mac")?;
    let resources = previous.bundle.join(bundle::RESOURCES_RELATIVE);
    let older = upgrade::bundled_version(&resources)?;
    let recorded = upgrade::recorded_version(&paths.root().join(RECORD_FILE))?;
    if recorded.as_deref() == Some(older.as_str()) {
        Ok(previous.version)
    } else {
        Err(format!(
            "version {} cannot read the data as it is now",
            previous.version
        ))
    }
}

// The previous app is copied, so that it stays where it is if going back fails.
pub fn stage_previous(paths: &AppPaths, app: &Path) -> Result<PathBuf, String> {
    let version = can_go_back(paths)?;
    let staged = staging_folder(app).join(&version).join(app_name());
    bundle::copy(&paths.update_previous().join(&version), &staged)
        .map_err(|error| format!("the previous version cannot be copied: {error}"))?;
    Ok(staged)
}

pub(crate) fn record_end(
    paths: &AppPaths,
    log: &AppLog,
    job: &Job,
    outcome: Verdict,
    reason: &str,
    code: Option<&str>,
) {
    let mut extra = Fields::new();
    if let Some(code) = code {
        extra.insert("code".to_string(), code.into());
    }
    if job.swap.as_ref().is_some_and(|swap| swap.back) {
        extra.insert("back".to_string(), true.into());
    }
    // Their runs were stopped for this job, so whoever starts next still has to look for them.
    if !job.tasks.is_empty() {
        extra.insert(NOTED.to_string(), job.tasks.clone().into());
    }
    let result = JobResult {
        kind: job.kind,
        outcome,
        reason: Some(reason.to_string()),
        from: job.from.clone(),
        to: job.to.clone(),
        started_at: job.queued_at.clone(),
        ended_at: timestamp::now(),
        tasks: Vec::new(),
        extra,
    };
    log.info(&format!(
        "update from {} to {} ended, {outcome:?}: {reason}",
        job.from, job.to
    ));
    let file = paths.update_journal();
    let mut journal = Journal::load(&file, log);
    journal.job = None;
    journal.result = Some(result);
    let did_not_work = job
        .swap
        .as_ref()
        .is_some_and(|swap| swap.going_back.is_some() && !swap.back);
    if did_not_work {
        journal.left = Some(Left {
            version: job.to.clone(),
            code: WENT_BACK.to_string(),
            extra: Fields::new(),
        });
    }
    if let Err(error) = journal.save(&file) {
        log.error(&format!("the journal cannot be written: {error}"));
    }
}

fn hold(paths: &AppPaths, log: &AppLog, version: &str) {
    let file = paths.update_preferences();
    let mut preferences = Preferences::load(&file, log);
    if preferences.held.iter().any(|held| held == version) {
        return;
    }
    preferences.held.push(version.to_string());
    if let Err(error) = preferences.save(&file) {
        log.error(&format!("version {version} cannot be held back: {error}"));
    }
}

// Called by an app that holds `app.lock` and has not started anything yet.
// True when it must quit, because a way back is pending and the data may be half restored.
pub fn hand_over_at_start(paths: &AppPaths, log: &AppLog) -> bool {
    let journal = Journal::load(&paths.update_journal(), log);
    let Some(job) = journal.job.filter(|job| job.kind == Kind::Server) else {
        return false;
    };
    let going_back = job
        .swap
        .as_ref()
        .is_some_and(|swap| swap.going_back.is_some());
    let resume = || {
        if is_running(paths) {
            return true;
        }
        match spawn_updater(paths) {
            Ok(()) => true,
            Err(error) => {
                log.error(&error);
                record_end(paths, log, &job, Verdict::Failed, &error, None);
                false
            }
        }
    };
    if going_back {
        return resume();
    }
    let replaced = job
        .swap
        .as_ref()
        .is_some_and(|swap| bundle::version(&swap.app).as_deref() == Some(job.to.as_str()));
    match job.step {
        Step::Starting => {
            resume();
        }
        Step::Replacing if replaced => {
            resume();
        }
        Step::Stopping | Step::Copying | Step::Replacing if !is_running(paths) => {
            record_end(paths, log, &job, Verdict::Failed, INTERRUPTED, None);
        }
        _ => {}
    }
    false
}

impl Updater<'_> {
    pub fn run(&self) {
        let _only = match lock::acquire_at_start(&self.paths.updater_lock()) {
            Ok(Acquired::Held(lock)) => lock,
            Ok(Acquired::AlreadyRunning) => {
                self.log
                    .info("another updater is working, leaving it to it");
                return;
            }
            Err(error) => {
                self.log
                    .error(&format!("the updater lock cannot be taken: {error}"));
                return;
            }
        };
        let journal = Journal::load(&self.paths.update_journal(), &self.log);
        let Some(job) = journal.job.filter(|job| job.kind == Kind::Server) else {
            self.log.info("there is no server update to do");
            return;
        };
        let Some(swap) = job.swap.clone() else {
            self.log.info("the update does not say what to replace");
            return;
        };
        let task = Task { job, swap };
        if task.swap.going_back.is_some() {
            return self.go_back(task);
        }
        match task.job.step {
            Step::Replacing if self.installed(&task).as_deref() == Some(task.job.to.as_str()) => {
                self.watch(task)
            }
            Step::Stopping | Step::Copying | Step::Replacing => self.replace(task),
            Step::Starting => self.watch(task),
            _ => self.log.info("the update needs nothing from the updater"),
        }
    }

    fn installed(&self, task: &Task) -> Option<String> {
        bundle::version(&task.swap.app)
    }

    fn save(&self, task: &Task) -> Result<(), String> {
        let file = self.paths.update_journal();
        let mut journal = Journal::load(&file, &self.log);
        journal.job = Some(task.current());
        journal
            .save(&file)
            .map_err(|error| format!("the journal cannot be written: {error}"))
    }

    fn take_app(&self) -> Option<InstanceLock> {
        match InstanceLock::acquire(&self.paths.lock_file()) {
            Ok(Acquired::Held(lock)) => Some(lock),
            Ok(Acquired::AlreadyRunning) => None,
            Err(error) => {
                self.log
                    .error(&format!("the app lock cannot be taken: {error}"));
                None
            }
        }
    }

    fn sweep(&self) {
        orphans::sweep(
            &run_dir(&self.paths),
            self.limits.stop,
            self.limits.poll,
            &|line| self.log.info(line),
        );
    }

    fn app_is_up(&self) -> bool {
        app_is_up(&self.paths)
    }

    fn launch(&self, task: &Task) {
        launch(
            &self.paths,
            self.launcher,
            self.limits,
            &self.log,
            &task.swap.app,
        );
    }

    // Nothing was replaced: the installed app is started again once it has let go.
    fn give_up(&self, task: &Task, reason: &str, code: Option<&str>, lock: Option<InstanceLock>) {
        record_end(
            &self.paths,
            &self.log,
            &task.current(),
            Verdict::Failed,
            reason,
            code,
        );
        let free = lock.is_some()
            || wait_until(self.limits.relaunch, self.limits.poll, || !self.app_is_up());
        drop(lock);
        if free {
            self.launch(task);
        }
    }

    fn replace(&self, mut task: Task) {
        (self.reached)(Point::Waiting);
        self.log.info("waiting for the app to stop");
        let mut lock = None;
        wait_until(self.limits.lock, self.limits.poll, || {
            lock = self.take_app();
            lock.is_some()
        });
        // An app started meanwhile may have recorded the end, so it is no longer ours to touch.
        if !self.is_still_ours(&task) {
            self.log.info("the update ended while waiting for the app");
            return;
        }
        let Some(lock) = lock else {
            let lock = self.stop_app(&task);
            return self.give_up(&task, "the app did not stop in time", None, lock);
        };
        (self.reached)(Point::Locked);
        self.sweep();
        let app = task.swap.app.clone();
        if !bundle::api_processes(&app).is_empty() {
            return self.give_up(&task, "the API did not stop", None, Some(lock));
        }
        if self.installed(&task).as_deref() != Some(task.job.from.as_str()) {
            let reason = format!("the installed app is not version {}", task.job.from);
            return self.give_up(&task, &reason, None, Some(lock));
        }
        if bundle::version(&task.swap.staged).as_deref() != Some(task.job.to.as_str()) {
            let reason = format!("the downloaded version {} is not there", task.job.to);
            return self.give_up(&task, &reason, None, Some(lock));
        }
        if let Err(reason) = self.copy_data(&mut task) {
            return self.give_up(&task, &reason, None, Some(lock));
        }
        (self.reached)(Point::Copied);
        task.job.step = Step::Replacing;
        if let Err(reason) = self.save(&task) {
            return self.give_up(&task, &reason, None, Some(lock));
        }
        let _ = fs::remove_file(self.paths.update_started());
        (self.reached)(Point::Replacing);
        self.log.info(&format!(
            "replacing version {} with {}",
            task.job.from, task.job.to
        ));
        if let Err(error) = bundle::exchange(&task.swap.staged, &app) {
            let refused = error.kind() == io::ErrorKind::PermissionDenied;
            let reason = if refused {
                format!(
                    "macOS did not let the app be replaced ({error}). Allow Rumo Server in System Settings, Privacy & Security, App Management, and check that you can change the folder that holds the app"
                )
            } else {
                format!("the app could not be replaced: {error}")
            };
            let code = refused.then_some(APP_MANAGEMENT);
            return self.give_up(&task, &reason, code, Some(lock));
        }
        (self.reached)(Point::Swapped);
        drop(lock);
        self.watch(task);
    }

    fn is_still_ours(&self, task: &Task) -> bool {
        Journal::load(&self.paths.update_journal(), &self.log)
            .job
            .is_some_and(|job| {
                job.kind == Kind::Server
                    && job.queued_at == task.job.queued_at
                    && matches!(job.step, Step::Stopping | Step::Copying | Step::Replacing)
            })
    }

    fn data_dir(&self, task: &Task) -> PathBuf {
        fs::canonicalize(&task.swap.data_dir).unwrap_or_else(|_| task.swap.data_dir.clone())
    }

    fn record_file(&self) -> PathBuf {
        self.paths.root().join(RECORD_FILE)
    }

    fn backups(&self, task: &Task) -> Backups {
        Backups::new(task.swap.backup_dir.clone(), self.data_dir(task))
    }

    fn copy_data(&self, task: &mut Task) -> Result<(), String> {
        task.job.step = Step::Copying;
        task.swap.copy = None;
        task.swap.schema_before = upgrade::recorded_version(&self.record_file())?;
        self.save(task)?;
        let backups = self.backups(task);
        if !upgrade::database_exists(&backups.data_dir) {
            self.log.info("there is no database to copy");
            return Ok(());
        }
        self.log.info("copying the data");
        let name = backups
            .pre_update(&task.job.from, &AtomicBool::new(false), &self.log)
            .map_err(|reason| format!("the data could not be copied: {reason}"))?;
        self.log.info(&format!("data copied to {name}"));
        task.swap.copy = Some(name);
        Ok(())
    }

    fn previous_of(&self, version: &str) -> PathBuf {
        self.paths.update_previous().join(version)
    }

    // The replaced app sits where the new one was staged until it is put away.
    fn park(&self, task: &Task) {
        let from = task.job.from.as_str();
        if bundle::version(&task.swap.staged).as_deref() != Some(from) {
            return;
        }
        if let Err(error) = bundle::relocate(&task.swap.staged, &self.previous_of(from)) {
            self.log.error(&format!(
                "version {from} stays at {}: {error}",
                task.swap.staged.display()
            ));
        }
    }

    fn watch(&self, mut task: Task) {
        if self.installed(&task).as_deref() != Some(task.job.to.as_str()) {
            let reason = "the app was changed by something else during the update";
            record_end(
                &self.paths,
                &self.log,
                &task.current(),
                Verdict::Failed,
                reason,
                None,
            );
            if !self.app_is_up() {
                self.launch(&task);
            }
            return;
        }
        task.job.step = Step::Starting;
        if let Err(reason) = self.save(&task) {
            self.log.error(&reason);
        }
        self.park(&task);
        (self.reached)(Point::Parked);
        if !self.app_is_up() {
            self.launch(&task);
        }
        (self.reached)(Point::Launched);
        self.log.info("waiting for the new version to report");
        let Err(failure) = self.hold_report(&task) else {
            return self.finish(task);
        };
        // The new version may have started tasks, which going back stops too.
        for run in idle::runs(&run_dir(&self.paths)) {
            if !task.job.tasks.contains(&run) {
                task.job.tasks.push(run);
            }
        }
        task.swap.going_back = Some(format!("version {} {failure}", task.job.to));
        if let Err(reason) = self.save(&task) {
            return self.give_up(&task, &reason, None, None);
        }
        self.go_back(task);
    }

    fn hold_report(&self, task: &Task) -> Result<(), &'static str> {
        let asked = Instant::now();
        let mut hold = Hold::default();
        let mut holding = None;
        let mut seen = None;
        let mut was_good = false;
        let mut calm = Duration::ZERO;
        let mut turned = asked;
        loop {
            let now = Instant::now();
            if !load::is_high(self.limits.busy_load) {
                calm += now - turned;
            }
            turned = now;
            let waited_out = calm >= self.limits.report || asked.elapsed() >= self.limits.longest;
            let report = Report::read(&self.paths).filter(|report| {
                report.version == task.job.to
                    && bundle::app_processes(&task.swap.app).contains(&report.pid)
            });
            // Going back does not answer a Keychain dialog, and restarts the app once more.
            let good = report
                .as_ref()
                .filter(|report| {
                    report.api
                        && (report.worker
                            || !task.swap.worker_ran
                            || report.stopped.as_deref() == Some(Reason::Keychain.name()))
                })
                .map(|report| report.pid);
            seen = report.or(seen.take());
            was_good |= good.is_some();
            if good != holding {
                hold.reset();
                holding = good.filter(|_| !waited_out);
            }
            if holding.is_some() && hold.observe(true, Instant::now(), self.limits.steady) {
                return Ok(());
            }
            if holding.is_none() && waited_out {
                break;
            }
            sleep(self.limits.poll);
        }
        Err(match seen {
            _ if was_good => "started but did not stay up",
            None => "did not start",
            Some(report) if !report.api => "did not bring up the API",
            Some(_) => "did not start the worker",
        })
    }

    // Old copies and old apps go only once the new version has proved itself.
    fn finish(&self, mut task: Task) {
        task.job.step = Step::Returning;
        if task.swap.back {
            hold(&self.paths, &self.log, &task.job.from);
        }
        let file = self.paths.update_journal();
        let mut journal = Journal::load(&file, &self.log);
        journal.installed = Some(task.job.to.clone());
        journal.job = Some(task.current());
        if let Err(error) = journal.save(&file) {
            self.log
                .error(&format!("the journal cannot be written: {error}"));
            return;
        }
        self.log.info(&format!("version {} is up", task.job.to));
        self.backups(&task).prune_pre_update(&self.log);
        let _ = bundle::remove(&beside(&self.data_dir(&task), REPLACED));
        let kept = self.previous_of(&task.job.from);
        if bundle::version(&kept).as_deref() != Some(task.job.from.as_str()) {
            return;
        }
        for entry in fs::read_dir(self.paths.update_previous())
            .into_iter()
            .flatten()
            .flatten()
        {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name != task.job.from && version_numbers(&name).is_some() {
                let _ = bundle::remove(&entry.path());
            }
        }
        staging::clean(&staging_folder(&task.swap.app), None);
    }

    // The new app may hang or be restarted by launchd, so it is stopped until the lock is ours.
    fn stop_app(&self, task: &Task) -> Option<InstanceLock> {
        let app = &task.swap.app;
        let mut lock = None;
        let asked = Instant::now();
        wait_until(self.limits.lock, self.limits.poll, || {
            let running = bundle::app_processes(app);
            let signal = if asked.elapsed() >= self.limits.stop {
                libc::SIGKILL
            } else {
                libc::SIGTERM
            };
            for pid in &running {
                unsafe { libc::kill(*pid as libc::pid_t, signal) };
            }
            if !running.is_empty() {
                return false;
            }
            lock = self.take_app();
            if lock.is_some() {
                self.sweep();
                if !bundle::api_processes(app).is_empty() {
                    lock = None;
                }
            }
            lock.is_some()
        });
        lock
    }

    // Safe to run again after a kill at any point.
    fn restore_data(&self, task: &mut Task) -> Result<(), String> {
        let Some(copy) = task.swap.copy.clone() else {
            return Ok(());
        };
        let record = self.record_file();
        let now = upgrade::recorded_version(&record)?;
        if task.swap.restored.is_none() && now == task.swap.schema_before {
            self.log
                .info("the data format did not change, the data stays");
            return Ok(());
        }
        let data = self.data_dir(task);
        let staged = beside(&data, RESTORING);
        let failed = |error: io::Error| format!("the data copy could not be put back: {error}");
        let inode = |path: &Path| fs::metadata(path).ok().map(|found| found.ino());
        let swapped = task.swap.restored.is_some() && inode(&data) == task.swap.restored;
        if !swapped {
            if task.swap.restored.is_none() || inode(&staged) != task.swap.restored {
                self.log.info(&format!("putting the data copy {copy} back"));
                bundle::copy(&task.swap.backup_dir.join(&copy), &staged).map_err(failed)?;
                task.swap.restored = inode(&staged);
                self.save(task)?;
            }
            if data.exists() {
                bundle::exchange(&staged, &data).map_err(failed)?;
            } else {
                fs::rename(&staged, &data).map_err(failed)?;
            }
        }
        (self.reached)(Point::DataSwapped);
        match &task.swap.schema_before {
            Some(version) => upgrade::record(&record, version)?,
            None => {
                let _ = fs::remove_file(&record);
            }
        }
        // What the failed version wrote is kept until the next good update.
        if staged.exists() {
            bundle::relocate(&staged, &beside(&data, REPLACED)).map_err(failed)?;
        }
        Ok(())
    }

    fn restore_app(&self, task: &Task) -> Result<(), String> {
        let from = task.job.from.as_str();
        let holds = |path: &Path| bundle::version(path).as_deref() == Some(from);
        let app = &task.swap.app;
        if holds(app) {
            return Ok(());
        }
        let slot = &task.swap.staged;
        let failed = |error: io::Error| format!("version {from} could not be put back: {error}");
        if !holds(slot) {
            let kept = self.previous_of(from);
            if !holds(&kept) {
                return Err(format!("version {from} is not on this Mac any more"));
            }
            bundle::relocate(&kept, slot).map_err(failed)?;
        }
        bundle::exchange(slot, app).map_err(failed)
    }

    // The data goes back before the app, so that an old app never meets newer data.
    fn go_back(&self, mut task: Task) {
        let why = task.swap.going_back.clone().unwrap_or_default();
        (self.reached)(Point::GoingBack);
        self.log.info(&format!("going back: {why}"));
        let Some(lock) = self.stop_app(&task) else {
            let reason = format!("{why}, and it could not be stopped to go back");
            return self.give_up(&task, &reason, None, None);
        };
        let restored = self.restore_data(&mut task).and_then(|()| {
            (self.reached)(Point::DataRestored);
            self.restore_app(&task)
        });
        if let Err(error) = restored {
            let reason = format!("{why}, and {error}");
            return self.give_up(&task, &reason, None, Some(lock));
        }
        (self.reached)(Point::SwappedBack);
        hold(&self.paths, &self.log, &task.job.to);
        staging::clean(&staging_folder(&task.swap.app), None);
        record_end(
            &self.paths,
            &self.log,
            &task.current(),
            Verdict::WentBack,
            &why,
            None,
        );
        (self.reached)(Point::Ended);
        drop(lock);
        self.launch(&task);
    }
}

fn beside(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(".");
    name.push(suffix);
    PathBuf::from(name)
}
