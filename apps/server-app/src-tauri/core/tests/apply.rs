mod common;

use std::fs;
use std::io;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::process::ExitStatusExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::Mutex;
use std::sync::atomic::AtomicBool;
use std::thread::{self, sleep};
use std::time::{Duration, Instant};

use rumo_server_core::app::{self, Host, Start};
use rumo_server_core::backup::{Backups, Kind as BackupKind, copy_tree_with};
use rumo_server_core::launchctl::{Launchctl, program_of};
use rumo_server_core::lock::{self, Acquired, InstanceLock};
use rumo_server_core::log_file::{AppLog, LogFile};
use rumo_server_core::login_item::Build;
use rumo_server_core::overrides::Overrides;
use rumo_server_core::paths::{AppPaths, Root};
use rumo_server_core::spec::run_dir;
use rumo_server_core::status::Status;
use rumo_server_core::updates::apply::{
    self, APP_MANAGEMENT, BUNDLED_UPDATER, Limits, NOTED, can_go_back, launch_updater,
    stage_previous, staging_folder,
};
use rumo_server_core::updates::bundle;
use rumo_server_core::updates::guard::Guard;
use rumo_server_core::updates::journal::{
    By, Job, Journal, Kind, Step, Swap, Verdict, WENT_BACK, When,
};
use rumo_server_core::updates::launch::{Launcher, SystemLauncher};
use rumo_server_core::updates::preferences::Preferences;
use rumo_server_core::updates::started::Report;
use rumo_server_core::worker_stop::{Known, Reason, stop};
use tempfile::TempDir;

const STUB: &str = env!("CARGO_BIN_EXE_stub_app");
const UPDATER: &str = env!("CARGO_BIN_EXE_rumo-updater");
const OLD: &str = "0.0.5";
const NEW: &str = "0.0.6";
// Each is waited out only when the test expects it to expire; otherwise it must outlast a slow runner.
const PATIENT: Duration = Duration::from_secs(30);
const EXPIRES: Duration = Duration::from_millis(1500);
// Long enough for the new app to start, migrate and report, and be waited out after that.
const EXPIRES_AFTER_A_START: Duration = Duration::from_secs(6);
const STEADY: Duration = Duration::from_millis(300);
const NEVER_BUSY: u64 = 1_000_000;
const DATA: &str = "rows of the owner\n";

fn executable(file: &Path, text: &str) {
    fs::write(file, text).unwrap();
    fs::set_permissions(file, fs::Permissions::from_mode(0o755)).unwrap();
}

fn until(what: &str, mut done: impl FnMut() -> bool) {
    let started = Instant::now();
    while !done() {
        assert!(
            started.elapsed() < Duration::from_secs(20),
            "timed out waiting for {what}"
        );
        sleep(Duration::from_millis(20));
    }
}

// On Linux a process another test starts can briefly hold a copied program open for writing.
fn launch(command: &mut Command) -> Child {
    let started = Instant::now();
    loop {
        match command.spawn() {
            Err(error)
                if error.kind() == io::ErrorKind::ExecutableFileBusy
                    && started.elapsed() < Duration::from_secs(20) =>
            {
                sleep(Duration::from_millis(20));
            }
            spawned => return spawned.unwrap(),
        }
    }
}

fn processes() -> Vec<(u32, String)> {
    let output = Command::new("ps")
        .args(["-A", "-ww", "-o", "pid=,command="])
        .output()
        .unwrap();
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(|line| {
            let (pid, command) = line.trim_start().split_once(' ')?;
            Some((pid.parse().ok()?, command.to_string()))
        })
        .collect()
}

struct Bed {
    dir: TempDir,
    lock: Duration,
    report: Duration,
    longest: Duration,
    steady: Duration,
    busy_load: u64,
}

impl Drop for Bed {
    fn drop(&mut self) {
        self.kill_all();
    }
}

impl Bed {
    // Only processes whose command names this test's own folder.
    fn own_processes(&self) -> Vec<u32> {
        let own = self.dir.path().file_name().unwrap().to_str().unwrap();
        processes()
            .into_iter()
            .filter(|(_, command)| command.contains(own))
            .map(|(pid, _)| pid)
            .collect()
    }

    fn kill_all(&self) {
        for pid in self.own_processes() {
            unsafe { libc::kill(pid as i32, libc::SIGKILL) };
        }
    }

    fn new() -> Bed {
        let bed = Bed {
            dir: tempfile::tempdir().unwrap(),
            lock: PATIENT,
            report: PATIENT,
            longest: PATIENT,
            steady: STEADY,
            busy_load: NEVER_BUSY,
        };
        fs::create_dir_all(bed.data()).unwrap();
        fs::write(bed.data().join("db"), DATA).unwrap();
        fs::write(bed.root().join("data-schema-version"), "s1\n").unwrap();
        fs::create_dir_all(bed.root().join("libexec")).unwrap();
        fs::write(bed.root().join("libexec/rumo-keychain"), "helper").unwrap();
        fs::create_dir_all(bed.path("Applications")).unwrap();
        executable(
            &bed.path("open.sh"),
            "#!/bin/sh\nwhile [ $# -gt 1 ]; do\n  [ \"$1\" = --env ] && export \"$2\" && shift\n  shift\ndone\n\"$1/Contents/MacOS/rumo-server\" >/dev/null 2>&1 &\n",
        );
        let updater = bed.paths().installed_updater();
        fs::create_dir_all(updater.parent().unwrap()).unwrap();
        fs::copy(UPDATER, updater).unwrap();
        bed
    }

    fn path(&self, relative: &str) -> PathBuf {
        self.dir.path().join(relative)
    }

    fn root(&self) -> PathBuf {
        self.path("root")
    }

    fn paths(&self) -> AppPaths {
        AppPaths::new(&self.root())
    }

    fn data(&self) -> PathBuf {
        self.root().join("data")
    }

    fn app(&self) -> PathBuf {
        self.path("Applications/Rumo Server.app")
    }

    fn staged(&self) -> PathBuf {
        staging_folder(&self.app())
            .join(NEW)
            .join("Rumo Server.app")
    }

    fn bundle(&self, at: &Path, version: &str, schema: &str, behaviour: &str) {
        let resources = at.join(bundle::RESOURCES_RELATIVE);
        fs::create_dir_all(resources.join("api")).unwrap();
        fs::create_dir_all(at.join("Contents/MacOS")).unwrap();
        fs::copy(STUB, at.join(bundle::EXECUTABLE_RELATIVE)).unwrap();
        fs::write(
            at.join("Contents/Info.plist"),
            format!("<dict>\n<key>CFBundleShortVersionString</key>\n<string>{version}</string>\n</dict>\n"),
        )
        .unwrap();
        fs::write(at.join("Contents/Resources/behaviour"), behaviour).unwrap();
        fs::write(resources.join("api/schema-version"), format!("{schema}\n")).unwrap();
    }

    fn installed_and_staged(&self, new_schema: &str, behaviour: &str) {
        self.bundle(&self.app(), OLD, "s1", "good");
        self.bundle(&self.staged(), NEW, new_schema, behaviour);
    }

    fn swap(&self, staged: PathBuf, worker_ran: bool) -> Swap {
        Swap {
            app: self.app(),
            staged,
            data_dir: self.data(),
            backup_dir: self.root().join("backups"),
            worker_ran,
            ..Swap::default()
        }
    }

    fn queue(&self, from: &str, to: &str, swap: Swap) {
        let journal = Journal {
            job: Some(Job {
                kind: Kind::Server,
                when: When::Now,
                by: By::Owner,
                queued_at: "2026-12-29T10:00:00.000Z".to_string(),
                step: Step::Stopping,
                from: from.to_string(),
                to: to.to_string(),
                tasks: Vec::new(),
                swap: Some(swap),
                extra: Default::default(),
            }),
            ..Journal::default()
        };
        journal.save(&self.paths().update_journal()).unwrap();
    }

    fn update(&self, worker_ran: bool) {
        self.queue(OLD, NEW, self.swap(self.staged(), worker_ran));
    }

    fn command(&self, program: &Path) -> Command {
        let mut command = Command::new(program);
        command
            .env_clear()
            .env("PATH", "/usr/bin:/bin")
            .env("HOME", self.path("home"))
            .env("RUMO_E2E", "1")
            .env(
                "RUMO_UPDATE_TIMINGS",
                format!(
                    "lock={},report={},longest={},busyLoad={},steady={},start=1500,stop=300,relaunch={},poll=20",
                    self.lock.as_millis(),
                    self.report.as_millis(),
                    self.longest.as_millis(),
                    self.busy_load,
                    self.steady.as_millis(),
                    PATIENT.as_millis()
                ),
            )
            .env("RUMO_OPEN_PROGRAM", self.path("open.sh"))
            .stdin(Stdio::null());
        command
    }

    fn updater(&self, pause: Option<&str>) -> Child {
        let mut command = self.command(&self.paths().installed_updater());
        command.arg(self.root());
        if let Some(pause) = pause {
            command.env("RUMO_UPDATE_PAUSE", pause);
        }
        launch(&mut command)
    }

    fn run_updater(&self) {
        let mut updater = self.updater(None);
        until("the updater to end", || {
            updater.try_wait().unwrap().is_some()
        });
    }

    fn kill_worker(&self) {
        let own = self.own_processes();
        let workers: Vec<u32> = processes()
            .into_iter()
            .filter(|(pid, command)| own.contains(pid) && command.ends_with(" --work"))
            .map(|(pid, _)| pid)
            .collect();
        assert_eq!(workers.len(), 1, "{workers:?}");
        unsafe { libc::kill(workers[0] as i32, libc::SIGKILL) };
    }

    fn wait_for_pause(&self, point: &str) {
        let paused = self.paths().updates_dir().join("paused");
        until(&format!("the point {point}"), || {
            fs::read_to_string(&paused).is_ok_and(|found| found == point)
        });
    }

    fn updater_log(&self) -> String {
        fs::read_to_string(self.paths().updater_log()).unwrap_or_default()
    }

    fn start_app(&self) -> Child {
        launch(
            self.command(&self.app().join(bundle::EXECUTABLE_RELATIVE))
                .env("RUMO_SERVER_ROOT", self.root()),
        )
    }

    fn journal(&self) -> Journal {
        let log = AppLog::new(LogFile::new(self.path("test.log")));
        Journal::load(&self.paths().update_journal(), &log)
    }

    fn held(&self) -> Vec<String> {
        let log = AppLog::new(LogFile::new(self.path("test.log")));
        Preferences::load(&self.paths().update_preferences(), &log).held
    }

    fn version(&self, at: &Path) -> Option<String> {
        bundle::version(at)
    }

    fn starts(&self) -> Vec<String> {
        fs::read_to_string(self.root().join("starts.log"))
            .unwrap_or_default()
            .lines()
            .filter_map(|line| Some(line.split_once(' ')?.0.to_string()))
            .collect()
    }

    fn running(&self) -> Vec<u32> {
        bundle::app_processes(&self.app())
    }

    // One app holds the lock, and it is the installed one.
    fn wait_for_server(&self, version: &str) {
        until(&format!("version {version} to run"), || {
            self.starts().last().map(String::as_str) == Some(version)
                && lock::is_held(&self.paths().lock_file()).unwrap()
        });
        assert_eq!(self.version(&self.app()).as_deref(), Some(version));
    }

    fn whole(&self, at: &Path) -> bool {
        self.version(at).is_some()
            && at.join(bundle::EXECUTABLE_RELATIVE).is_file()
            && at.join("Contents/Resources/behaviour").is_file()
    }

    fn data_text(&self) -> String {
        fs::read_to_string(self.data().join("db")).unwrap()
    }

    fn copies(&self) -> Vec<String> {
        Backups::new(self.root().join("backups"), self.data())
            .entries()
            .into_iter()
            .filter(|entry| entry.kind == BackupKind::PreUpdate && !entry.partial)
            .map(|entry| entry.name)
            .collect()
    }

    fn outcome(&self) -> (Verdict, String) {
        let result = self.journal().result.expect("a result");
        (result.outcome, result.reason.unwrap_or_default())
    }

    fn paused(&self) -> Option<(String, String)> {
        self.journal().left.map(|left| (left.version, left.code))
    }

    fn nothing_changed(&self) {
        assert_eq!(self.version(&self.app()).as_deref(), Some(OLD));
        assert_eq!(self.version(&self.staged()).as_deref(), Some(NEW));
        assert_eq!(self.data_text(), DATA);
        assert!(self.journal().job.is_none());
        assert_eq!(self.outcome().0, Verdict::Failed);
        assert!(self.held().is_empty());
        assert_eq!(self.paused(), None);
    }
}

#[test]
fn server_app_135_a_good_update_keeps_the_old_app_and_two_copies_of_the_data() {
    let bed = Bed::new();
    bed.installed_and_staged("s2", "good");
    for old in [
        "pre-update-0.0.3-20260101T000000000Z",
        "pre-update-0.0.4-20260201T000000000Z",
    ] {
        fs::create_dir_all(bed.root().join("backups").join(old)).unwrap();
    }
    let older = bed.paths().update_previous().join("0.0.4");
    bed.bundle(&older, "0.0.4", "s1", "good");
    let replaced = bed.root().join("data.rumo-update-replaced");
    fs::create_dir_all(&replaced).unwrap();
    let owners = bed.root().join("data.replaced");
    fs::create_dir_all(&owners).unwrap();
    let mut app = bed.start_app();
    until("the old app", || {
        lock::is_held(&bed.paths().lock_file()).unwrap()
    });
    bed.update(true);

    let mut updater = bed.updater(None);
    sleep(Duration::from_millis(200));
    assert_eq!(bed.version(&bed.app()).as_deref(), Some(OLD));
    assert!(bed.copies().len() == 2, "no copy while the app runs");
    app.kill().unwrap();
    app.wait().unwrap();
    until("the updater to end", || {
        updater.try_wait().unwrap().is_some()
    });

    bed.wait_for_server(NEW);
    let journal = bed.journal();
    assert_eq!(journal.job.unwrap().step, Step::Returning);
    assert_eq!(journal.installed.as_deref(), Some(NEW));
    assert!(journal.result.is_none());
    let kept = bed.paths().update_previous().join(OLD);
    assert!(bed.whole(&kept) && !older.exists());
    assert!(!staging_folder(&bed.app()).exists());
    assert!(!replaced.exists(), "what an earlier failed version wrote");
    assert!(owners.exists(), "a folder of the owner stays");
    let copies = bed.copies();
    assert_eq!(copies.len(), 2, "{copies:?}");
    let copy = copies.iter().find(|name| name.contains(OLD)).unwrap();
    let copied = bed.root().join("backups").join(copy).join("db");
    assert_eq!(fs::read_to_string(copied).unwrap(), DATA);
    assert!(copies.iter().any(|name| name.contains("0.0.4")));
    assert_eq!(
        fs::read_to_string(bed.root().join("libexec/rumo-keychain")).unwrap(),
        "helper"
    );
}

#[test]
fn server_app_136_a_version_that_never_reports_is_swapped_back_and_held() {
    for (new_schema, behaviour, reason) in [
        ("s1", "silent", "did not start"),
        ("s2", "noapi", "did not bring up the API"),
        ("s2", "silent deaf", "did not start"),
        ("s2", "crash", "did not start"),
    ] {
        let mut bed = Bed::new();
        bed.report = if behaviour == "noapi" {
            EXPIRES_AFTER_A_START
        } else {
            EXPIRES
        };
        bed.installed_and_staged(new_schema, behaviour);
        let elsewhere = bed.path("Elsewhere/Rumo Server.app");
        bed.bundle(&elsewhere, NEW, "s1", "good");
        let mut other = launch(
            bed.command(&elsewhere.join(bundle::EXECUTABLE_RELATIVE))
                .env("RUMO_SERVER_ROOT", bed.path("other-root")),
        );
        bed.update(true);

        bed.run_updater();

        bed.wait_for_server(OLD);
        let (verdict, said) = bed.outcome();
        assert_eq!(verdict, Verdict::WentBack, "{behaviour}");
        assert_eq!(said, format!("version {NEW} {reason}"));
        assert!(bed.journal().job.is_none());
        assert_eq!(bed.held(), [NEW]);
        assert_eq!(bed.paused(), Some(went_back()), "{behaviour}");
        assert_eq!(bed.data_text(), DATA, "{behaviour}");
        let record = fs::read_to_string(bed.root().join("data-schema-version")).unwrap();
        assert_eq!(record, "s1\n");
        // A second copy opened while the first was slow to start exits once it finds the lock taken.
        until("one app to be left", || bed.running().len() == 1);
        assert_eq!(bed.copies().len(), 1);
        assert!(
            other.try_wait().unwrap().is_none(),
            "another copy was stopped"
        );
        other.kill().unwrap();
        other.wait().unwrap();
    }
}

#[test]
fn server_app_136_the_data_stays_as_it_is_when_its_format_did_not_change() {
    let mut bed = Bed::new();
    bed.report = EXPIRES;
    bed.installed_and_staged("s1", "silent");
    bed.update(false);
    let mut updater = bed.updater(Some("launched"));
    until("the new app", || bed.starts() == [NEW]);
    fs::write(bed.data().join("db"), "written by the new version\n").unwrap();
    updater.kill().unwrap();
    updater.wait().unwrap();
    bed.kill_worker();
    until("the updater to be gone", || {
        !apply::is_running(&bed.paths())
    });

    bed.run_updater();

    bed.wait_for_server(OLD);
    assert_eq!(bed.data_text(), "written by the new version\n");
}

fn went_back() -> (String, String) {
    (NEW.to_string(), WENT_BACK.to_string())
}

#[test]
fn server_app_245_a_version_that_could_not_be_taken_back_pauses_too() {
    let bed = Bed::new();
    bed.installed_and_staged("s1", "good");
    bed.bundle(&bed.app(), NEW, "s1", "good");
    let mut swap = bed.swap(bed.path("nowhere/Rumo Server.app"), true);
    swap.going_back = Some(format!("version {NEW} did not start"));
    bed.queue(OLD, NEW, swap);

    bed.run_updater();

    assert_eq!(bed.outcome().0, Verdict::Failed);
    assert_eq!(bed.paused(), Some(went_back()));
}

#[test]
fn server_app_137_the_worker_counts_only_when_it_ran_before() {
    for (worker_ran, wanted) in [(false, NEW), (true, OLD)] {
        let mut bed = Bed::new();
        if worker_ran {
            bed.report = EXPIRES;
        }
        bed.installed_and_staged("s1", "noworker");
        bed.update(worker_ran);

        bed.run_updater();

        bed.wait_for_server(wanted);
    }
}

#[test]
fn server_app_196_a_new_version_that_waits_for_the_keychain_is_kept_and_one_that_crashes_goes_back()
{
    for (reason, wanted) in [(Reason::Keychain, NEW), (Reason::Crash, OLD)] {
        let mut status = Status::initial();
        status.worker_stop = Some(stop(
            match reason {
                Reason::Keychain => Known::Reading,
                _ => Known::Process {
                    exited: Some("worker-listen"),
                    mark: None,
                },
            },
            "2026-12-29T10:00:00.000Z",
        ));
        let said = Report::of(NEW, &status).stopped.expect("the reason");
        let mut bed = Bed::new();
        if wanted == OLD {
            bed.report = EXPIRES;
        }
        bed.installed_and_staged("s1", &format!("noworker stopped={said}"));
        bed.update(true);

        bed.run_updater();

        bed.wait_for_server(wanted);
    }
}

fn killed_then_started_again(point: &str, behaviour: &str) -> Bed {
    let mut bed = Bed::new();
    if behaviour != "good" {
        bed.report = EXPIRES_AFTER_A_START;
    }
    bed.installed_and_staged("s2", behaviour);
    bed.update(true);
    let mut updater = bed.updater(Some(point));
    bed.wait_for_pause(point);
    updater.kill().unwrap();
    updater.wait().unwrap();

    assert!(bed.whole(&bed.app()), "{point}: half an app");
    let copied = bed.copies().iter().any(|name| {
        let file = bed.root().join("backups").join(name).join("db");
        fs::read_to_string(file).is_ok_and(|text| text == DATA)
    });
    assert!(
        bed.data_text() == DATA || copied,
        "{point}: the data is lost"
    );

    // As after a power cut: nothing is left running, and the installed app is started.
    until("every process to be gone", || {
        bed.kill_all();
        bed.own_processes().is_empty()
    });
    let mut app = bed.start_app();
    sleep(Duration::from_millis(100));
    let _ = app.try_wait();
    until(&format!("{point}: the update to settle"), || {
        bed.journal()
            .job
            .is_none_or(|job| job.step == Step::Returning)
            && lock::is_held(&bed.paths().lock_file()).unwrap()
            && !apply::is_running(&bed.paths())
    });
    assert!(bed.whole(&bed.app()), "{point}: half an app");
    bed
}

#[test]
fn server_app_138_killed_before_the_swap_the_old_version_starts_and_nothing_changed() {
    for point in ["waiting", "locked", "copied", "replacing"] {
        let bed = killed_then_started_again(point, "good");
        bed.wait_for_server(OLD);
        bed.nothing_changed();
    }
}

#[test]
fn server_app_138_killed_after_the_swap_the_next_start_finishes_the_update() {
    for point in ["swapped", "parked", "launched"] {
        let bed = killed_then_started_again(point, "good");
        bed.wait_for_server(NEW);
        assert_eq!(bed.journal().installed.as_deref(), Some(NEW), "{point}");
        assert!(
            bed.whole(&bed.paths().update_previous().join(OLD)),
            "{point}"
        );
    }
}

#[test]
fn server_app_138_killed_while_going_back_the_next_start_finishes_going_back() {
    for point in [
        "going-back",
        "data-swapped",
        "data-restored",
        "swapped-back",
    ] {
        let bed = killed_then_started_again(point, "noapi");
        bed.wait_for_server(OLD);
        assert_eq!(bed.outcome().0, Verdict::WentBack, "{point}");
        assert_eq!(bed.data_text(), DATA, "{point}");
        let record = fs::read_to_string(bed.root().join("data-schema-version")).unwrap();
        assert_eq!(record, "s1\n", "{point}");
        let replaced = fs::read_to_string(bed.root().join("data.rumo-update-replaced/db")).unwrap();
        assert!(replaced.contains("migrated by 0.0.6"), "{point}");
        assert_eq!(bed.held(), [NEW], "{point}");
    }
}

#[test]
fn server_app_139_an_app_that_never_stops_is_stopped_and_nothing_changes() {
    for (behaviour, signal) in [("good", libc::SIGTERM), ("deaf", libc::SIGKILL)] {
        let mut bed = Bed::new();
        bed.lock = EXPIRES;
        bed.installed_and_staged("s2", "good");
        bed.bundle(&bed.app(), OLD, "s1", behaviour);
        let mut app = bed.start_app();
        until("the old app", || bed.starts() == [OLD]);
        bed.update(true);
        let mut updater = bed.updater(None);

        let mut ended = None;
        until("the hung app to be stopped", || {
            ended = app.try_wait().unwrap();
            ended.is_some()
        });
        assert_eq!(ended.unwrap().signal(), Some(signal), "{behaviour}");
        until("the updater to end", || {
            updater.try_wait().unwrap().is_some()
        });
        until("the app to be started again", || bed.starts() == [OLD, OLD]);
        bed.nothing_changed();
        assert_eq!(bed.outcome().1, "the app did not stop in time");
        assert!(bed.copies().is_empty());
    }
}

#[test]
fn server_app_139_a_process_of_the_api_that_stays_keeps_the_data_from_being_copied() {
    let mut bed = Bed::new();
    bed.lock = EXPIRES;
    bed.installed_and_staged("s2", "good");
    let api = bed
        .app()
        .join(bundle::RESOURCES_RELATIVE)
        .join("api/rumo-api");
    fs::copy(STUB, &api).unwrap();
    let mut left = launch(&mut bed.command(&api));
    bed.update(true);

    bed.run_updater();

    bed.wait_for_server(OLD);
    bed.nothing_changed();
    assert_eq!(bed.outcome().1, "the API did not stop");
    assert!(bed.copies().is_empty());
    left.kill().unwrap();
    left.wait().unwrap();
}

#[test]
fn server_app_140_a_refused_swap_changes_nothing_and_the_old_app_runs_again() {
    let bed = Bed::new();
    bed.installed_and_staged("s2", "good");
    let folder = bed.path("Applications");
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o555)).unwrap();
    bed.update(true);

    bed.run_updater();

    fs::set_permissions(&folder, fs::Permissions::from_mode(0o755)).unwrap();
    bed.wait_for_server(OLD);
    bed.nothing_changed();
    assert!(bed.outcome().1.contains("App Management"));
    assert_eq!(bed.journal().result.unwrap().extra["code"], APP_MANAGEMENT);
}

#[test]
fn server_app_141_a_disk_that_cannot_clone_gets_a_full_copy() {
    fn refused(_: &Path, _: &Path) -> io::Result<()> {
        Err(io::ErrorKind::Unsupported.into())
    }
    let dir = tempfile::tempdir().unwrap();
    let from = dir.path().join("from");
    fs::create_dir_all(from.join("inner")).unwrap();
    executable(&from.join("inner/file"), "bytes");
    let to = dir.path().join("to");

    copy_tree_with(&from, &to, &AtomicBool::new(false), refused).unwrap();

    assert_eq!(fs::read_to_string(to.join("inner/file")).unwrap(), "bytes");
    let mode = fs::metadata(to.join("inner/file")).unwrap().permissions();
    assert_eq!(mode.mode() & 0o777, 0o755);
}

#[test]
fn server_app_142_going_back_by_hand_keeps_the_data_and_is_refused_with_another_format() {
    let bed = Bed::new();
    bed.installed_and_staged("s1", "good");
    assert!(can_go_back(&bed.paths()).is_err());
    bed.update(true);
    bed.run_updater();
    bed.wait_for_server(NEW);
    fs::write(bed.data().join("db"), "written by the new version\n").unwrap();
    assert_eq!(can_go_back(&bed.paths()).as_deref(), Ok(OLD));

    fs::write(bed.root().join("data-schema-version"), "s9\n").unwrap();
    let refused = stage_previous(&bed.paths(), &bed.app()).unwrap_err();
    assert!(refused.contains("cannot read the data"), "{refused}");
    fs::write(bed.root().join("data-schema-version"), "s1\n").unwrap();

    let staged = stage_previous(&bed.paths(), &bed.app()).unwrap();
    for pid in bed.running() {
        unsafe { libc::kill(pid as i32, libc::SIGKILL) };
    }
    let mut swap = bed.swap(staged, true);
    swap.back = true;
    bed.queue(NEW, OLD, swap);
    bed.run_updater();

    bed.wait_for_server(OLD);
    assert_eq!(bed.data_text(), "written by the new version\n");
    assert_eq!(bed.held(), [NEW]);
    assert_eq!(bed.paused(), None);
    assert!(bed.whole(&bed.paths().update_previous().join(NEW)));
    assert!(!bed.paths().update_previous().join(OLD).exists());
}

#[test]
fn server_app_143_a_second_updater_leaves_the_update_to_the_first() {
    let bed = Bed::new();
    bed.installed_and_staged("s2", "good");
    bed.update(true);
    let held = InstanceLock::acquire(&bed.paths().updater_lock()).unwrap();
    assert!(matches!(held, Acquired::Held(_)));

    bed.run_updater();

    assert_eq!(bed.journal().job.unwrap().step, Step::Stopping);
    assert_eq!(bed.version(&bed.app()).as_deref(), Some(OLD));
    assert!(bed.starts().is_empty());
}

#[test]
fn server_app_144_an_app_with_a_damaged_journal_starts_its_server() {
    let bed = common::Bed::new();
    let root = bed.custom_root("state");
    let paths = root.paths();
    fs::create_dir_all(paths.updates_dir()).unwrap();
    fs::write(paths.update_journal(), "{\"job\": {\"kind\":").unwrap();
    let host = Host {
        home: bed.home.clone(),
        login_name: "tester".to_string(),
        root_env: Some(root.path().as_os_str().to_owned()),
        overrides: Overrides {
            credential_store_file: Some(bed.dir.path().join("credentials.json")),
            ..Overrides::default()
        },
        build: Build::Debug,
        executable: PathBuf::from("/nowhere/rumo-server"),
    };

    assert!(matches!(app::start(&host).unwrap(), Start::Running(_)));
}

#[test]
fn server_app_145_the_updater_runs_from_its_copy_in_a_session_of_its_own() {
    let bed = Bed::new();
    fs::remove_file(bed.paths().installed_updater()).unwrap();
    let resources = bed.path("resources");
    let bundled = resources.join(BUNDLED_UPDATER);
    fs::create_dir_all(bundled.parent().unwrap()).unwrap();
    executable(&bundled, "#!/bin/sh\nwhile :; do sleep 1; done\n");

    launch_updater(&bed.paths(), &resources).unwrap();

    fs::remove_dir_all(&resources).unwrap();
    let copy = bed.paths().installed_updater().display().to_string();
    let mut found = None;
    until("the updater", || {
        found = processes()
            .into_iter()
            .find(|(_, command)| command.contains(&copy));
        found.is_some()
    });
    let pid = found.unwrap().0 as i32;
    assert_eq!(unsafe { libc::getsid(pid) }, pid);
}

#[derive(Default)]
struct Loaded {
    program: Option<PathBuf>,
    kicked: Mutex<usize>,
}

impl Launchctl for Loaded {
    fn bootout(&self, _: &str) -> io::Result<()> {
        Ok(())
    }

    fn loaded_program(&self, _: &str) -> Option<PathBuf> {
        self.program.clone()
    }

    fn kickstart(&self, _: &str) -> io::Result<()> {
        *self.kicked.lock().unwrap() += 1;
        Ok(())
    }
}

#[test]
fn server_app_146_the_login_item_is_used_only_when_it_starts_this_app_of_the_default_root() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("Rumo Server.app");
    let asked = dir.path().join("asked");
    let opener = dir.path().join("open.sh");
    executable(
        &opener,
        &format!(
            "#!/bin/sh\nprintf '%s\\n' \"$*\" >> '{}'\n",
            asked.display()
        ),
    );
    let ours = app.join(bundle::EXECUTABLE_RELATIVE);
    let home = dir.path().join("home");
    let default = Root::resolve(None, &home).unwrap();
    let custom = Root::resolve(Some(dir.path().join("state").as_os_str()), &home).unwrap();

    for (root, program, kicked, rooted) in [
        (&default, Some(ours.clone()), 1, false),
        (&default, Some(PathBuf::from("/other")), 0, false),
        (&default, None, 0, false),
        (&custom, Some(ours.clone()), 0, true),
    ] {
        let _ = fs::remove_file(&asked);
        let launchctl = Loaded {
            program,
            ..Loaded::default()
        };
        let launcher = SystemLauncher {
            root: root.clone(),
            launchctl: &launchctl,
            open_program: Some(opener.clone()),
            env: &|name| (name == "RUMO_E2E").then(|| "1".to_string()),
        };

        launcher.start(&app).unwrap();

        assert_eq!(*launchctl.kicked.lock().unwrap(), kicked);
        let opened = fs::read_to_string(&asked).unwrap_or_default();
        assert_eq!(opened.is_empty(), kicked == 1, "{opened}");
        let passed = format!("--env RUMO_SERVER_ROOT={}", custom.path().display());
        assert_eq!(opened.contains(&passed), rooted, "{opened}");
        if kicked == 0 {
            assert!(opened.starts_with("-n ") && opened.contains("--env RUMO_E2E=1"));
            assert!(opened.trim_end().ends_with("Rumo Server.app"), "{opened}");
        }
    }
    assert_eq!(
        program_of("gui/501/x = {\n\tstate = running\n\tprogram = /A B/x\n}"),
        Some(PathBuf::from("/A B/x"))
    );
}

#[test]
fn server_app_234_a_version_that_dies_after_a_good_report_is_taken_back() {
    let mut bed = Bed::new();
    bed.report = EXPIRES_AFTER_A_START;
    bed.steady = PATIENT;
    bed.installed_and_staged("s2", "good dies=2000");
    bed.update(true);

    bed.run_updater();

    bed.wait_for_server(OLD);
    assert_eq!(
        bed.outcome(),
        (
            Verdict::WentBack,
            format!("version {NEW} started but did not stay up")
        )
    );
    assert_eq!(bed.data_text(), DATA);
    assert_eq!(bed.held(), [NEW]);
}

#[test]
fn server_app_235_a_good_report_that_breaks_off_has_to_last_again_from_the_start() {
    for behaviour in ["falls=1000", "respawns=1000"] {
        let mut bed = Bed::new();
        bed.steady = Duration::from_secs(3);
        bed.installed_and_staged("s1", behaviour);
        bed.update(true);

        bed.run_updater();

        assert_eq!(bed.journal().job.unwrap().step, Step::Returning);
        assert_eq!(bed.journal().installed.as_deref(), Some(NEW), "{behaviour}");
        let written = |file: PathBuf| fs::metadata(file).unwrap().modified().unwrap();
        let accepted = written(bed.paths().update_journal());
        let held = accepted.duration_since(written(bed.root().join("back")));
        assert!(held.is_ok_and(|held| held >= bed.steady), "{behaviour}");
    }
}

#[test]
fn server_app_236_a_good_report_that_began_in_time_is_let_last_past_the_report_time() {
    let mut bed = Bed::new();
    bed.report = EXPIRES_AFTER_A_START;
    bed.steady = EXPIRES_AFTER_A_START + Duration::from_millis(500);
    bed.installed_and_staged("s1", "good");
    bed.update(true);
    let started = Instant::now();

    bed.run_updater();

    assert!(started.elapsed() >= bed.steady);
    bed.wait_for_server(NEW);
    assert_eq!(bed.journal().installed.as_deref(), Some(NEW));
}

#[test]
fn server_app_257_an_overloaded_mac_gives_a_new_version_longer_to_report_good() {
    let mut bed = Bed::new();
    bed.busy_load = 0;
    bed.report = EXPIRES;
    bed.installed_and_staged("s1", "good late=3000");
    bed.update(true);

    bed.run_updater();

    bed.wait_for_server(NEW);
    assert_eq!(bed.journal().installed.as_deref(), Some(NEW));
}

#[test]
fn server_app_258_an_overloaded_mac_takes_a_version_that_does_not_work_back_in_the_end() {
    let mut bed = Bed::new();
    bed.busy_load = 0;
    bed.longest = EXPIRES_AFTER_A_START;
    bed.installed_and_staged("s2", "noapi");
    bed.update(true);

    bed.run_updater();

    bed.wait_for_server(OLD);
    assert_eq!(
        bed.outcome(),
        (
            Verdict::WentBack,
            format!("version {NEW} did not bring up the API")
        )
    );
}

#[test]
fn server_app_237_tasks_the_new_version_started_are_noted_when_it_is_taken_back() {
    let mut bed = Bed::new();
    bed.report = EXPIRES_AFTER_A_START;
    bed.installed_and_staged("s1", "noapi lane");
    bed.update(true);
    let mut journal = bed.journal();
    journal.job.as_mut().unwrap().tasks = vec!["noted-before".to_string()];
    journal.save(&bed.paths().update_journal()).unwrap();

    bed.run_updater();

    bed.wait_for_server(OLD);
    assert!(
        run_dir(&bed.paths())
            .join("begun-by-the-new-version.lane")
            .exists()
    );
    let noted = bed.journal().result.unwrap().extra[NOTED].clone();
    let noted: Vec<String> = serde_json::from_value(noted).unwrap();
    assert_eq!(noted, ["noted-before", "begun-by-the-new-version"]);
}

fn worker_killed(point: &str, behaviour: &str) -> Bed {
    let mut bed = Bed::new();
    if behaviour != "good" {
        bed.report = EXPIRES_AFTER_A_START;
    }
    bed.installed_and_staged("s2", behaviour);
    bed.update(true);
    let mut updater = bed.updater(Some(point));
    bed.wait_for_pause(point);
    bed.kill_worker();
    until(&format!("{point}: the updater to end"), || {
        updater.try_wait().unwrap().is_some()
    });
    assert!(bed.whole(&bed.app()), "{point}: half an app");
    bed
}

fn each_point(points: &[&str], check: impl Fn(&str) + Sync) {
    thread::scope(|scope| {
        for point in points {
            let check = &check;
            scope.spawn(move || check(point));
        }
    });
}

#[test]
fn server_app_238_a_worker_killed_around_the_swap_is_started_again_and_the_update_finishes() {
    let points = [
        "waiting",
        "locked",
        "copied",
        "replacing",
        "swapped",
        "parked",
        "launched",
    ];
    each_point(&points, |point| {
        let bed = worker_killed(point, "good");
        bed.wait_for_server(NEW);
        // An app started between two workers starts an updater of its own, which may outlast the guard.
        until(&format!("{point}: the update to be accepted"), || {
            bed.journal().installed.as_deref() == Some(NEW)
        });
        assert!(
            bed.whole(&bed.paths().update_previous().join(OLD)),
            "{point}"
        );
    });
}

#[test]
fn server_app_238_a_worker_killed_while_going_back_is_started_again_and_goes_back() {
    let points = [
        "going-back",
        "data-swapped",
        "data-restored",
        "swapped-back",
    ];
    each_point(&points, |point| {
        let bed = worker_killed(point, "noapi");
        bed.wait_for_server(OLD);
        until(&format!("{point}: the end to be recorded"), || {
            let journal = bed.journal();
            journal.job.is_none() && journal.result.is_some()
        });
        assert_eq!(bed.outcome().0, Verdict::WentBack, "{point}");
        assert_eq!(bed.data_text(), DATA, "{point}");
    });
}

#[test]
fn server_app_239_a_worker_killed_after_the_end_was_recorded_leaves_the_app_running() {
    let bed = worker_killed("ended", "noapi");

    bed.wait_for_server(OLD);
    assert_eq!(bed.starts(), [NEW, OLD]);
    assert_eq!(bed.outcome().0, Verdict::WentBack);
}

fn guard_with_dying_workers(bed: &Bed, relaunch: Duration, mut died: impl FnMut()) {
    let home = bed.path("home");
    let launchctl = Loaded::default();
    let guard = Guard {
        paths: bed.paths(),
        launcher: &SystemLauncher {
            root: Root::resolve(Some(bed.root().as_os_str()), &home).unwrap(),
            launchctl: &launchctl,
            open_program: Some(bed.path("open.sh")),
            env: &|_| None,
        },
        limits: Limits {
            start: EXPIRES,
            relaunch,
            poll: Duration::from_millis(20),
            ..Limits::production()
        },
        log: AppLog::new(LogFile::new(bed.paths().updater_log())),
    };
    guard.run(|| -> io::Result<ExitStatus> {
        died();
        Command::new("/bin/sh").args(["-c", "kill -9 $$"]).status()
    });
}

// The old app is running and holds the lock, with an update queued that has not replaced it.
fn old_app_and_an_update() -> (Bed, Child) {
    let bed = Bed::new();
    bed.installed_and_staged("s1", "good");
    let app = bed.start_app();
    until("the old app", || bed.starts() == [OLD]);
    bed.update(true);
    (bed, app)
}

#[test]
fn server_app_240_an_app_still_quitting_after_the_last_death_is_waited_for_and_started_again() {
    let (bed, app) = old_app_and_an_update();
    let mut app = Some(app);
    let mut quitting = None;
    let mut runs = 0;

    guard_with_dying_workers(&bed, PATIENT, || {
        runs += 1;
        if runs == 3 {
            let mut app = app.take().unwrap();
            quitting = Some(thread::spawn(move || {
                sleep(EXPIRES * 2);
                app.kill().unwrap();
                app.wait().unwrap();
            }));
        }
    });

    quitting.unwrap().join().unwrap();
    until("the app to be started again", || bed.starts() == [OLD, OLD]);
    bed.wait_for_server(OLD);
}

#[test]
fn server_app_240_an_app_that_never_quits_is_left_as_it_is_and_the_log_says_so() {
    let (bed, mut app) = old_app_and_an_update();

    guard_with_dying_workers(&bed, EXPIRES, || {});

    assert!(app.try_wait().unwrap().is_none(), "the app was signalled");
    assert!(bed.updater_log().contains("the app has not quit"));
    assert_eq!(bed.starts(), [OLD]);
    assert_eq!(bed.journal().job.unwrap().step, Step::Stopping);
    app.kill().unwrap();
    app.wait().unwrap();
}

#[test]
fn server_app_240_an_update_ended_during_the_wait_leaves_the_app_that_runs_alone() {
    let (bed, mut app) = old_app_and_an_update();
    let mut runs = 0;
    let mut ending = None;

    guard_with_dying_workers(&bed, PATIENT, || {
        runs += 1;
        if runs == 3 {
            let paths = bed.paths();
            let mut journal = bed.journal();
            ending = Some(thread::spawn(move || {
                sleep(EXPIRES);
                journal.job = None;
                journal.save(&paths.update_journal()).unwrap();
            }));
        }
    });

    ending.unwrap().join().unwrap();
    assert!(app.try_wait().unwrap().is_none(), "the app was signalled");
    assert!(!bed.updater_log().contains("the app has not quit"));
    assert_eq!(bed.starts(), [OLD]);
    app.kill().unwrap();
    app.wait().unwrap();
}

#[test]
fn server_app_240_a_worker_that_dies_each_time_is_run_three_times_and_the_app_is_started() {
    for going_back in [None, Some("version 0.0.6 did not start".to_string())] {
        let bed = Bed::new();
        bed.installed_and_staged("s1", "good");
        let mut swap = bed.swap(bed.staged(), true);
        swap.going_back = going_back.clone();
        bed.queue(OLD, NEW, swap);
        let mut runs = 0;

        guard_with_dying_workers(&bed, Limits::production().relaunch, || runs += 1);

        assert_eq!(runs, 3);
        if going_back.is_none() {
            bed.wait_for_server(OLD);
        } else {
            assert!(bed.starts().is_empty());
            assert!(bed.updater_log().contains("the app is not started"));
        }
    }
}

#[test]
fn server_app_241_an_update_that_ended_while_the_updater_waited_signals_and_replaces_nothing() {
    for app_quits in [false, true] {
        let mut bed = Bed::new();
        bed.lock = if app_quits {
            PATIENT
        } else {
            EXPIRES_AFTER_A_START
        };
        bed.installed_and_staged("s2", "good");
        let mut app = bed.start_app();
        until("the old app", || bed.starts() == [OLD]);
        bed.update(true);
        let mut updater = bed.updater(None);
        until("the updater to wait", || {
            bed.updater_log().contains("waiting for the app to stop")
        });
        let mut journal = bed.journal();
        journal.job = None;
        journal.save(&bed.paths().update_journal()).unwrap();
        if app_quits {
            app.kill().unwrap();
            app.wait().unwrap();
        }

        until("the updater to end", || {
            updater.try_wait().unwrap().is_some()
        });

        if !app_quits {
            assert!(app.try_wait().unwrap().is_none(), "the app was signalled");
        }
        let _ = app.kill();
        app.wait().unwrap();
        assert!(bed.journal().job.is_none() && bed.journal().result.is_none());
        assert_eq!(bed.version(&bed.app()).as_deref(), Some(OLD));
        assert!(bed.copies().is_empty());
        assert_eq!(bed.starts(), [OLD]);
    }
}
