use std::any::Any;
use std::collections::HashMap;
use std::fs;
use std::hash::{BuildHasher, Hasher, RandomState};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle, ThreadId};
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::log_file::AppLog;
use crate::paths::AppPaths;
use crate::timestamp;
use crate::updates::apply::{self, APP_MANAGEMENT, NOTED};
use crate::updates::document::Fields;
use crate::updates::idle::{self, Hold};
use crate::updates::journal::{
    By, Job, JobResult, Journal, Kind, LastCheck, Step, Swap, TaskResult, TaskState, Verdict, When,
};
use crate::updates::preferences::Preferences;
use crate::updates::releases::{Trust, version_numbers};
use crate::updates::returning::{self, Judgment, Patience, Seen, Tracked};
use crate::updates::staging;
use crate::worker_paths::WorkerPaths;

const ASK_LIMIT: Duration = Duration::from_secs(60);
// A failure older than this is history; a restart does not bring its row back.
const FAILURE_SHOWN_FOR: Duration = Duration::from_secs(24 * 60 * 60);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Timings {
    pub first_check: Duration,
    pub check_every: Duration,
    pub check_spread: Duration,
    pub check_gap: Duration,
    pub poll: Duration,
    pub hold: Duration,
    pub look: Duration,
    pub wait: Duration,
    pub nudge: Duration,
    pub follow: Duration,
    pub tick: Duration,
}

impl Timings {
    pub fn production() -> Timings {
        Timings {
            first_check: Duration::from_secs(60),
            check_every: Duration::from_secs(6 * 60 * 60),
            check_spread: Duration::from_secs(30 * 60),
            check_gap: Duration::from_secs(10),
            poll: Duration::from_secs(5),
            hold: Duration::from_secs(15),
            look: Duration::from_secs(5),
            wait: Duration::from_secs(5 * 60),
            nudge: Duration::from_secs(2 * 60),
            follow: Duration::from_secs(60 * 60),
            tick: Duration::from_secs(1),
        }
    }

    pub fn parse(text: &str) -> Option<Timings> {
        let mut timings = Timings::production();
        for pair in text.split(',') {
            let (key, value) = pair.split_once('=')?;
            let value = Duration::from_millis(value.parse().ok()?);
            match key {
                "first" => timings.first_check = value,
                "every" => timings.check_every = value,
                "spread" => timings.check_spread = value,
                "gap" => timings.check_gap = value,
                "poll" => timings.poll = value,
                "hold" => timings.hold = value,
                "look" => timings.look = value,
                "wait" => timings.wait = value,
                "nudge" => timings.nudge = value,
                "follow" => timings.follow = value,
                "tick" => timings.tick = value,
                _ => return None,
            }
        }
        Some(timings)
    }
}

// Everything the desk does outside its own files.
pub trait Surroundings: Send + Sync + 'static {
    // `None` while an action of the app is running. Whatever is returned keeps new ones out.
    fn hold_actions(&self) -> Option<Box<dyn Any + Send>>;
    fn worker_running(&self) -> bool;
    fn suspend_worker(&self);
    fn resume_worker(&self);
    fn keychain_ready(&self) -> Result<(), String>;
    fn free_space(&self, at: &Path) -> Option<u64>;
    fn trust(&self) -> Trust;
    fn newest(&self, installed: &str, cancel: &AtomicBool) -> Result<Option<String>, String>;
    fn stage(&self, version: &str, into: &Path, cancel: &AtomicBool) -> Result<PathBuf, String>;
    fn launch_updater(&self) -> Result<(), String>;
    fn quit(&self);
    fn failed(&self, reason: &str);
    fn show_task(&self, id: &str, cancel: &AtomicBool) -> Result<String, String>;
    fn reply_to_task(&self, id: &str, cancel: &AtomicBool) -> Result<(), String>;
    fn slots(&self, cancel: &AtomicBool) -> usize;
}

#[derive(Debug, Clone)]
pub struct Place {
    pub paths: AppPaths,
    // `None` for an app that does not run from a bundle, which nothing can replace.
    pub app: Option<PathBuf>,
    pub installed: String,
    pub folders: Result<Folders, String>,
    pub log: AppLog,
    pub timings: Timings,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Folders {
    pub data: PathBuf,
    pub backups: PathBuf,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Request {
    Status,
    Check,
    Start(When),
    Cancel,
    Back,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refusal {
    pub code: &'static str,
    pub message: String,
}

impl Refusal {
    fn new(code: &'static str, message: impl Into<String>) -> Refusal {
        Refusal {
            code,
            message: message.into(),
        }
    }
}

pub type Answer = Result<Value, Refusal>;

type Prepared = Result<(String, PathBuf), String>;
type Looked = Vec<(String, Option<Seen>)>;

enum Message {
    Ask(Request, Sender<Answer>),
    Checked {
        newest: Result<Option<String>, String>,
        keychain: Result<(), String>,
    },
    Prepared(u64, Prepared),
    Looked {
        seen: Looked,
        slots: usize,
    },
    Replied(String, Result<(), String>),
    Stop,
}

pub struct Desk {
    sender: Sender<Message>,
    state: Arc<Mutex<Value>>,
    cancel: Arc<AtomicBool>,
    thread: Mutex<Option<JoinHandle<()>>>,
    thread_id: ThreadId,
}

impl Desk {
    pub fn start(place: Place, around: Arc<dyn Surroundings>) -> Desk {
        let (sender, inbox) = mpsc::channel();
        let cancel = Arc::new(AtomicBool::new(false));
        let state = Arc::new(Mutex::new(Value::Null));
        let mut engine = Engine::new(
            place,
            around,
            sender.clone(),
            inbox,
            Arc::clone(&state),
            Arc::clone(&cancel),
        );
        engine.begin();
        engine.publish();
        let thread = thread::spawn(move || engine.run());
        let thread_id = thread.thread().id();
        Desk {
            sender,
            state,
            cancel,
            thread: Mutex::new(Some(thread)),
            thread_id,
        }
    }

    // Read without the desk, so that it never waits for what the desk is doing.
    pub fn state(&self) -> Value {
        self.state.lock().unwrap().clone()
    }

    pub fn ask(&self, request: Request) -> Answer {
        if request == Request::Status {
            return Ok(self.state());
        }
        let (reply, answer) = mpsc::channel();
        let gone = || Refusal::new("stopping", "the app is stopping");
        self.sender
            .send(Message::Ask(request, reply))
            .map_err(|_| gone())?;
        match answer.recv_timeout(ASK_LIMIT) {
            Ok(answer) => answer,
            Err(RecvTimeoutError::Timeout) => {
                Err(Refusal::new("busy", "the app is busy, ask again"))
            }
            Err(RecvTimeoutError::Disconnected) => Err(gone()),
        }
    }

    pub fn stop(&self) {
        self.cancel.store(true, Ordering::SeqCst);
        let _ = self.sender.send(Message::Stop);
        if thread::current().id() != self.thread_id
            && let Some(thread) = self.thread.lock().unwrap().take()
        {
            let _ = thread.join();
        }
    }
}

impl Drop for Desk {
    fn drop(&mut self) {
        self.stop();
    }
}

struct Preparing {
    id: u64,
    cancel: Arc<AtomicBool>,
}

#[derive(Default)]
struct Follow {
    since: Option<Instant>,
    next: Option<Instant>,
    looking: bool,
    tasks: HashMap<String, Tracked>,
    settled: HashMap<String, TaskState>,
    reasons: HashMap<String, String>,
}

struct Engine {
    place: Place,
    around: Arc<dyn Surroundings>,
    sender: Sender<Message>,
    inbox: Receiver<Message>,
    state: Arc<Mutex<Value>>,
    stopping: Arc<AtomicBool>,
    journal: Journal,
    owned: bool,
    // Set once the updater is started: the app is on its way out.
    handed: Option<Box<dyn Any + Send>>,
    next_check: Instant,
    last_check: Option<Instant>,
    checking: bool,
    keychain: Result<(), String>,
    preparing: Option<Preparing>,
    prepared_count: u64,
    workers: Vec<JoinHandle<()>>,
    hold: Hold,
    next_poll: Instant,
    follow: Follow,
    // The journal in memory is ahead of the file, so the app must not be left without it.
    stop_received: bool,
}

fn updater_has_it(journal: &Journal) -> bool {
    journal.job.as_ref().is_some_and(|job| {
        job.kind == Kind::Server
            && matches!(
                job.step,
                Step::Stopping | Step::Copying | Step::Replacing | Step::Starting
            )
    })
}

fn before_stopping(step: Step) -> bool {
    matches!(step, Step::Queued | Step::Downloading | Step::Waiting)
}

fn is_back(job: &Job) -> bool {
    job.swap.as_ref().is_some_and(|swap| swap.back)
}

fn noted(result: &JobResult) -> Vec<String> {
    result
        .extra
        .get(NOTED)
        .and_then(|ids| serde_json::from_value(ids.clone()).ok())
        .unwrap_or_default()
}

fn size_of(path: &Path) -> u64 {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return 0;
    };
    if !meta.is_dir() {
        return meta.len();
    }
    fs::read_dir(path)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| size_of(&entry.path()))
        .sum()
}

fn existing(path: &Path) -> &Path {
    path.ancestors()
        .find(|path| path.exists())
        .unwrap_or_else(|| Path::new("/"))
}

fn can_write(folder: &Path) -> bool {
    use std::os::unix::ffi::OsStrExt;

    std::ffi::CString::new(folder.as_os_str().as_bytes())
        .is_ok_and(|folder| unsafe { libc::access(folder.as_ptr(), libc::W_OK | libc::X_OK) } == 0)
}

impl Engine {
    fn new(
        place: Place,
        around: Arc<dyn Surroundings>,
        sender: Sender<Message>,
        inbox: Receiver<Message>,
        state: Arc<Mutex<Value>>,
        stopping: Arc<AtomicBool>,
    ) -> Engine {
        let journal = Journal::load(&place.paths.update_journal(), &place.log);
        let now = Instant::now();
        Engine {
            next_check: now + place.timings.first_check,
            next_poll: now,
            owned: !updater_has_it(&journal),
            journal,
            place,
            around,
            sender,
            inbox,
            state,
            stopping,
            handed: None,
            last_check: None,
            checking: false,
            keychain: Ok(()),
            preparing: None,
            prepared_count: 0,
            workers: Vec::new(),
            hold: Hold::default(),
            follow: Follow::default(),
            stop_received: false,
        }
    }

    fn begin(&mut self) {
        if !self.owned {
            return;
        }
        self.restore();
        self.take_over();
    }

    // A job that had not stopped anything yet starts again from the download.
    fn restore(&mut self) {
        let Some(job) = &mut self.journal.job else {
            self.clear_leftovers();
            return;
        };
        if job.kind == Kind::Server && job.step == Step::Returning {
            return;
        }
        let known = job.kind == Kind::Server
            && before_stopping(job.step)
            && job.when != When::Unknown
            && job.by != By::Unknown;
        let done = !is_back(job)
            && version_numbers(&job.to)
                .zip(version_numbers(&self.place.installed))
                .is_some_and(|(to, installed)| to <= installed);
        if !known || done {
            self.place.log.info(&format!(
                "a queued update to {} is dropped: {}",
                job.to,
                if done {
                    "it is installed"
                } else {
                    "this version cannot run it"
                }
            ));
            self.journal.job = None;
        } else {
            job.step = Step::Queued;
            job.from = self.place.installed.clone();
            job.swap = job.swap.take().filter(|swap| swap.back).map(|_| Swap {
                back: true,
                ..Swap::default()
            });
        }
        self.clear_leftovers();
        self.save();
    }

    fn clear_leftovers(&self) {
        if let Some(app) = &self.place.app {
            staging::clean(&apply::staging_folder(app), None);
        }
        let _ = fs::remove_dir_all(self.place.paths.update_downloads());
    }

    // What the updater, or the app before this one, left to be done.
    fn take_over(&mut self) {
        let Some(result) = &self.journal.result else {
            return;
        };
        let before = self.journal.app_management;
        if result.extra.get("code").and_then(Value::as_str) == Some(APP_MANAGEMENT) {
            self.journal.app_management = true;
        } else if result.outcome == Verdict::Updated {
            self.journal.app_management = false;
        }
        let recent = timestamp::parse(&result.ended_at)
            .and_then(|ended| ended.elapsed().ok())
            .is_some_and(|age| age < FAILURE_SHOWN_FOR);
        if matches!(result.outcome, Verdict::Failed | Verdict::WentBack) && recent {
            self.around
                .failed(result.reason.as_deref().unwrap_or("no reason given"));
        }
        if before != self.journal.app_management {
            self.save();
        }
    }

    fn save(&mut self) -> bool {
        match self.journal.save(&self.place.paths.update_journal()) {
            Ok(()) => true,
            Err(error) => {
                self.place
                    .log
                    .error(&format!("the journal cannot be written: {error}"));
                false
            }
        }
    }

    fn run(mut self) {
        while !self.stop_received && !self.stopping.load(Ordering::SeqCst) {
            match self.inbox.recv_timeout(self.place.timings.tick) {
                Ok(message) => self.handle(message),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => break,
            }
            self.advance();
            self.publish();
        }
        if let Some(preparing) = &self.preparing {
            preparing.cancel.store(true, Ordering::SeqCst);
        }
        for worker in self.workers.drain(..) {
            let _ = worker.join();
        }
    }

    fn handle(&mut self, message: Message) {
        match message {
            Message::Ask(request, reply) => {
                let outcome = self.answer(request);
                self.publish();
                let state = self.state.lock().unwrap().clone();
                let _ = reply.send(outcome.map(|()| state));
            }
            Message::Checked { newest, keychain } => self.checked(newest, keychain),
            Message::Prepared(id, prepared) => self.prepared(id, prepared),
            Message::Looked { seen, slots } => self.looked(seen, slots),
            Message::Replied(id, outcome) => self.replied(id, outcome),
            Message::Stop => self.stop_received = true,
        }
    }

    // Reads the file again while the updater owns it.
    fn reload(&mut self) {
        self.journal = Journal::load(&self.place.paths.update_journal(), &self.place.log);
        if !updater_has_it(&self.journal) {
            self.owned = true;
            self.handed = None;
            self.take_over();
        }
    }

    fn advance(&mut self) {
        let now = Instant::now();
        self.workers.retain(|worker| !worker.is_finished());
        if !self.owned {
            if now >= self.next_poll {
                self.next_poll = now + self.place.timings.tick;
                self.reload();
            }
            return;
        }
        if now >= self.next_check {
            self.schedule_check(now);
            self.start_check(now);
        }
        match self.journal.job.as_ref().map(|job| (job.kind, job.step)) {
            Some((Kind::Server, Step::Queued | Step::Downloading)) => self.prepare(),
            Some((Kind::Server, Step::Waiting)) => self.wait(now),
            Some((Kind::Server, Step::Returning)) => self.follow(now),
            None if self
                .journal
                .result
                .as_ref()
                .is_some_and(|result| !noted(result).is_empty()) =>
            {
                self.follow(now)
            }
            _ => {}
        }
    }

    fn schedule_check(&mut self, now: Instant) {
        let spread = self.place.timings.check_spread.as_millis() as u64;
        let extra = match spread {
            0 => 0,
            spread => RandomState::new().build_hasher().finish() % spread,
        };
        self.next_check = now + self.place.timings.check_every + Duration::from_millis(extra);
    }

    fn start_check(&mut self, now: Instant) {
        let recent = self
            .last_check
            .is_some_and(|last| now.duration_since(last) < self.place.timings.check_gap);
        if self.checking || recent {
            return;
        }
        self.checking = true;
        self.last_check = Some(now);
        let around = Arc::clone(&self.around);
        let sender = self.sender.clone();
        let cancel = Arc::clone(&self.stopping);
        let installed = self.place.installed.clone();
        self.workers.push(thread::spawn(move || {
            let newest = around.newest(&installed, &cancel);
            let keychain = around.keychain_ready();
            let _ = sender.send(Message::Checked { newest, keychain });
        }));
    }

    fn checked(&mut self, newest: Result<Option<String>, String>, keychain: Result<(), String>) {
        self.checking = false;
        self.keychain = keychain;
        if !self.owned {
            return;
        }
        let at = timestamp::now();
        let good_before = self
            .journal
            .last_check
            .as_ref()
            .and_then(|check| check.good_at.clone());
        let (ok, reason) = match newest {
            Ok(newest) => {
                self.journal.latest.server = newest;
                (true, None)
            }
            Err(reason) => {
                self.place
                    .log
                    .error(&format!("the check for a newer version failed: {reason}"));
                (false, Some(reason))
            }
        };
        self.journal.last_check = Some(LastCheck {
            good_at: if ok { Some(at.clone()) } else { good_before },
            at,
            ok,
            reason,
            extra: Fields::new(),
        });
        // A queued update takes the newest version there is when it starts.
        let latest = self.journal.latest.server.clone();
        if let Some(job) = &mut self.journal.job
            && job.step == Step::Waiting
            && !is_back(job)
            && latest
                .as_deref()
                .and_then(version_numbers)
                .zip(version_numbers(&job.to))
                .is_some_and(|(latest, to)| latest > to)
        {
            job.step = Step::Queued;
        }
        self.save();
    }

    fn blocked(&self) -> Option<(&'static str, String, bool)> {
        let all = |code, message: String| Some((code, message, true));
        let Some(app) = &self.place.app else {
            return all(
                "no-app",
                "this server does not run from an app that can be replaced".to_string(),
            );
        };
        if let Err(error) = &self.place.folders {
            return all("settings", error.clone());
        }
        if app.to_string_lossy().contains("/AppTranslocation/") {
            return all(
                "translocated",
                "macOS runs the app from a temporary place. Move Rumo Server to Applications and open it again"
                    .to_string(),
            );
        }
        let folder = app.parent().unwrap_or_else(|| Path::new("/"));
        if !can_write(folder) {
            return all(
                "folder",
                format!("the folder {} cannot be written", folder.display()),
            );
        }
        if let Err(error) = &self.keychain {
            return Some(("keychain", error.clone(), false));
        }
        self.journal.app_management.then(|| {
            (
                APP_MANAGEMENT,
                "macOS did not let the app be replaced. Allow Rumo Server in System Settings, Privacy & Security, App Management, then update once by hand"
                    .to_string(),
                false,
            )
        })
    }

    fn can_start(&self) -> Result<(), Refusal> {
        match self.blocked() {
            Some((_, message, true)) => Err(Refusal::new("blocked", message)),
            _ => Ok(()),
        }
    }

    fn answer(&mut self, request: Request) -> Result<(), Refusal> {
        if !self.owned {
            return match request {
                Request::Status | Request::Check => Ok(()),
                Request::Cancel => Err(Refusal::new("too-late", "the update is being installed")),
                Request::Start(_) | Request::Back => {
                    Err(Refusal::new("job-running", "an update is being installed"))
                }
            };
        }
        match request {
            Request::Status => Ok(()),
            Request::Check => {
                self.start_check(Instant::now());
                Ok(())
            }
            Request::Start(when) => self.queue(when),
            Request::Cancel => self.cancel(),
            Request::Back => self.queue_back(),
        }
    }

    fn queue(&mut self, when: When) -> Result<(), Refusal> {
        if let Some(job) = &mut self.journal.job {
            // Only a queued "when idle" can become "now".
            if before_stopping(job.step) && job.when == When::Idle && when == When::Now {
                job.when = When::Now;
                job.by = By::Owner;
                self.save();
                return Ok(());
            }
            return Err(Refusal::new(
                "job-running",
                "an update is already queued or running",
            ));
        }
        self.can_start()?;
        let to = self
            .journal
            .latest
            .server
            .clone()
            .filter(|latest| version_numbers(latest) > version_numbers(&self.place.installed))
            .ok_or_else(|| Refusal::new("nothing-newer", "there is no newer version to install"))?;
        self.add_job(when, to, None)
    }

    fn queue_back(&mut self) -> Result<(), Refusal> {
        if self.journal.job.is_some() {
            return Err(Refusal::new(
                "job-running",
                "an update is already queued or running",
            ));
        }
        self.can_start()?;
        let to = apply::can_go_back(&self.place.paths)
            .map_err(|reason| Refusal::new("cannot-go-back", reason))?;
        self.add_job(
            When::Now,
            to,
            Some(Swap {
                back: true,
                ..Swap::default()
            }),
        )
    }

    fn add_job(&mut self, when: When, to: String, swap: Option<Swap>) -> Result<(), Refusal> {
        // Following the tasks of the last result ends where a new job begins.
        self.settle_result();
        self.journal.nudged.clear();
        self.journal.job = Some(Job {
            kind: Kind::Server,
            when,
            by: By::Owner,
            queued_at: timestamp::now(),
            step: Step::Queued,
            from: self.place.installed.clone(),
            to,
            tasks: Vec::new(),
            swap,
            extra: Fields::new(),
        });
        self.hold.reset();
        if self.save() {
            Ok(())
        } else {
            self.journal.job = None;
            Err(Refusal::new("failed", "the update cannot be written down"))
        }
    }

    fn cancel(&mut self) -> Result<(), Refusal> {
        let Some(job) = &self.journal.job else {
            return Err(Refusal::new("no-job", "there is no update to cancel"));
        };
        if !before_stopping(job.step) {
            return Err(Refusal::new("too-late", "the update is being installed"));
        }
        self.journal.job = None;
        if let Some(preparing) = self.preparing.take() {
            preparing.cancel.store(true, Ordering::SeqCst);
        }
        self.save();
        if self.workers.is_empty() {
            self.clear_leftovers();
        }
        Ok(())
    }

    fn prepare(&mut self) {
        // A cancelled download may still be writing where the next one will.
        if self.preparing.is_some() || !self.workers.is_empty() {
            return;
        }
        let (Some(app), Some(job)) = (self.place.app.clone(), &mut self.journal.job) else {
            return self.fail("this server does not run from an app that can be replaced");
        };
        job.step = Step::Downloading;
        let back = is_back(job);
        self.save();
        self.prepared_count += 1;
        let id = self.prepared_count;
        let cancel = Arc::new(AtomicBool::new(false));
        self.preparing = Some(Preparing {
            id,
            cancel: Arc::clone(&cancel),
        });
        let around = Arc::clone(&self.around);
        let sender = self.sender.clone();
        let paths = self.place.paths.clone();
        let installed = self.place.installed.clone();
        self.workers.push(thread::spawn(move || {
            let into = apply::staging_folder(&app);
            staging::clean(&into, None);
            let prepared = if back {
                apply::can_go_back(&paths)
                    .and_then(|to| Ok((to, apply::stage_previous(&paths, &app)?)))
            } else {
                around
                    .newest(&installed, &cancel)
                    .and_then(|newest| newest.ok_or("there is no newer version".to_string()))
                    .and_then(|to| {
                        let staged = around.stage(&to, &into, &cancel)?;
                        Ok((to, staged))
                    })
            };
            let _ = sender.send(Message::Prepared(id, prepared));
        }));
    }

    fn prepared(&mut self, id: u64, prepared: Prepared) {
        if self
            .preparing
            .as_ref()
            .is_none_or(|preparing| preparing.id != id)
        {
            return;
        }
        self.preparing = None;
        let (to, staged) = match prepared {
            Ok(prepared) => prepared,
            Err(reason) => return self.fail(&reason),
        };
        let (Some(app), Ok(folders), Some(job)) = (
            self.place.app.clone(),
            self.place.folders.clone(),
            &mut self.journal.job,
        ) else {
            return;
        };
        let back = is_back(job);
        job.to = to;
        job.step = Step::Waiting;
        job.swap = Some(Swap {
            app,
            staged,
            data_dir: folders.data,
            backup_dir: folders.backups,
            back,
            ..Swap::default()
        });
        self.hold.reset();
        self.next_poll = Instant::now();
        self.save();
    }

    fn runs(&self) -> Vec<String> {
        idle::runs(&WorkerPaths::new(self.place.paths.root()).run())
    }

    fn wait(&mut self, now: Instant) {
        let Some(when) = self.journal.job.as_ref().map(|job| job.when) else {
            return;
        };
        if when == When::Idle {
            if now < self.next_poll {
                return;
            }
            self.next_poll = now + self.place.timings.poll;
            let idle = self.runs().is_empty();
            if !self.hold.observe(idle, now, self.place.timings.hold) {
                return;
            }
        }
        self.commit();
    }

    fn checks(&mut self, by: By) -> Result<(), String> {
        if let Some((_, message, all)) = self.blocked()
            && (all || by != By::Owner)
        {
            return Err(message);
        }
        if by != By::Owner {
            self.around.keychain_ready()?;
        }
        let (Some(app), Ok(folders)) = (&self.place.app, &self.place.folders) else {
            return Err("this server cannot be replaced".to_string());
        };
        let needed = 2 * size_of(app) + size_of(&folders.data);
        for place in [app.as_path(), folders.backups.as_path()] {
            let free = self.around.free_space(existing(place));
            if let Some(free) = free.filter(|free| *free < needed) {
                return Err(format!(
                    "not enough free disk: {} MB needed, {} MB free",
                    needed.div_ceil(1_000_000),
                    free / 1_000_000
                ));
            }
        }
        Ok(())
    }

    // The only way to a stopped app. Every way out that does not stop it resumes the worker.
    fn commit(&mut self) {
        let Some(ticket) = self.around.hold_actions() else {
            return;
        };
        let Some(by) = self.journal.job.as_ref().map(|job| job.by) else {
            return;
        };
        if let Err(reason) = self.checks(by) {
            return self.fail(&reason);
        }
        let worker_ran = self.around.worker_running();
        self.around.suspend_worker();
        // What was asked while the worker was stopping still counts.
        while let Ok(message) = self.inbox.try_recv() {
            self.handle(message);
        }
        let runs = self.runs();
        let stopping = self.stop_received || self.stopping.load(Ordering::SeqCst);
        let ready = self.journal.job.as_ref().is_some_and(|job| {
            job.step == Step::Waiting && (job.when == When::Now || runs.is_empty())
        });
        if stopping || !ready {
            self.hold.reset();
            self.around.resume_worker();
            return;
        }
        let Some(job) = &mut self.journal.job else {
            return;
        };
        job.tasks = runs;
        job.step = Step::Stopping;
        if let Some(swap) = &mut job.swap {
            swap.worker_ran = worker_ran;
        }
        let launched = if self.save() {
            self.around.launch_updater()
        } else {
            Err("the update cannot be written down".to_string())
        };
        match launched {
            Ok(()) => {
                self.owned = false;
                self.handed = Some(ticket);
                self.next_poll = Instant::now() + self.place.timings.tick;
                self.around.quit();
            }
            Err(reason) => {
                // Nothing was stopped, so there is nothing to look for afterwards.
                if let Some(job) = &mut self.journal.job {
                    job.tasks.clear();
                }
                self.fail(&reason);
                self.around.resume_worker();
            }
        }
    }

    // Before the stop: nothing was changed.
    fn fail(&mut self, reason: &str) {
        let Some(job) = self.journal.job.take() else {
            return;
        };
        self.place
            .log
            .error(&format!("the update to {} failed: {reason}", job.to));
        let mut extra = Fields::new();
        if is_back(&job) {
            extra.insert("back".to_string(), true.into());
        }
        self.journal.result = Some(JobResult {
            kind: job.kind,
            outcome: Verdict::Failed,
            reason: Some(reason.to_string()),
            from: job.from,
            to: job.to,
            started_at: job.queued_at,
            ended_at: timestamp::now(),
            tasks: Vec::new(),
            extra,
        });
        self.save();
        self.clear_leftovers();
        self.around.failed(reason);
    }

    fn followed(&self) -> Vec<String> {
        match (&self.journal.job, &self.journal.result) {
            (Some(job), _) if job.step == Step::Returning => job.tasks.clone(),
            (None, Some(result)) => noted(result),
            _ => Vec::new(),
        }
    }

    fn follow(&mut self, now: Instant) {
        let pending: Vec<String> = self
            .followed()
            .into_iter()
            .filter(|id| !self.follow.settled.contains_key(id))
            .collect();
        let since = *self.follow.since.get_or_insert(now);
        if pending.is_empty() || now.duration_since(since) >= self.place.timings.follow {
            return self.settle();
        }
        if self.follow.looking || self.follow.next.is_some_and(|next| now < next) {
            return;
        }
        self.follow.looking = true;
        self.follow.next = Some(now + self.place.timings.look);
        let around = Arc::clone(&self.around);
        let sender = self.sender.clone();
        let cancel = Arc::clone(&self.stopping);
        self.workers.push(thread::spawn(move || {
            let seen: Looked = pending
                .into_iter()
                .map(|id| {
                    let answer = around.show_task(&id, &cancel).ok();
                    let seen = answer.as_deref().and_then(returning::seen);
                    (id, seen)
                })
                .collect();
            let waiting = seen.iter().any(|(_, seen)| *seen == Some(Seen::Todo));
            let slots = if waiting { around.slots(&cancel) } else { 0 };
            let _ = sender.send(Message::Looked { seen, slots });
        }));
    }

    fn looked(&mut self, seen: Looked, slots: usize) {
        self.follow.looking = false;
        if !self.owned {
            return;
        }
        let now = Instant::now();
        let at_limit = self.runs().len() >= slots;
        let patience = Patience {
            task: self.place.timings.wait,
            nudge: self.place.timings.nudge,
        };
        for (id, seen) in seen {
            let Some(seen) = seen else { continue };
            let sent = self.journal.nudged.contains(&id);
            let tracked = self.follow.tasks.entry(id.clone()).or_default();
            // Sent before a restart: only the time it has to work is left.
            if sent {
                tracked.nudged_at.get_or_insert(now);
            }
            match returning::judge(tracked, seen, at_limit, now, patience) {
                Judgment::Wait => {}
                Judgment::Settle(state) => {
                    self.follow.settled.insert(id, state);
                }
                Judgment::Nudge => self.nudge(id, now),
            }
        }
    }

    // Written down before it is sent, so that no restart sends it twice.
    fn nudge(&mut self, id: String, now: Instant) {
        self.journal.nudged.push(id.clone());
        if !self.save() {
            return;
        }
        self.follow.tasks.entry(id.clone()).or_default().nudged_at = Some(now);
        self.place.log.info(&format!(
            "task {id} did not come back, sending \"continua\""
        ));
        let around = Arc::clone(&self.around);
        let sender = self.sender.clone();
        let cancel = Arc::clone(&self.stopping);
        self.workers.push(thread::spawn(move || {
            let outcome = around.reply_to_task(&id, &cancel);
            let _ = sender.send(Message::Replied(id, outcome));
        }));
    }

    fn replied(&mut self, id: String, outcome: Result<(), String>) {
        let Err(reason) = outcome else { return };
        self.place
            .log
            .error(&format!("\"continua\" was not sent to {id}: {reason}"));
        self.follow.reasons.insert(id.clone(), reason);
        self.follow.settled.insert(id, TaskState::Missing);
    }

    fn task_results(&self, ids: &[String]) -> Vec<TaskResult> {
        ids.iter()
            .map(|id| {
                let mut extra = Fields::new();
                if self.journal.nudged.contains(id) {
                    extra.insert("continua".to_string(), true.into());
                }
                if let Some(reason) = self.follow.reasons.get(id) {
                    extra.insert("reason".to_string(), reason.clone().into());
                }
                TaskResult {
                    id: id.clone(),
                    state: self
                        .follow
                        .settled
                        .get(id)
                        .copied()
                        .unwrap_or(TaskState::Missing),
                    extra,
                }
            })
            .collect()
    }

    fn settle_result(&mut self) {
        let ids = self.journal.result.as_ref().map(noted).unwrap_or_default();
        if !ids.is_empty() {
            let tasks = self.task_results(&ids);
            if let Some(result) = &mut self.journal.result {
                result.tasks = tasks;
                result.extra.remove(NOTED);
            }
        }
        self.follow = Follow::default();
    }

    fn settle(&mut self) {
        if self.journal.job.is_none() {
            self.settle_result();
            self.save();
            return;
        }
        let tasks = self.task_results(&self.followed());
        let Some(job) = self.journal.job.take() else {
            return;
        };
        let mut extra = Fields::new();
        if is_back(&job) {
            extra.insert("back".to_string(), true.into());
        }
        self.place
            .log
            .info(&format!("updated from {} to {}", job.from, job.to));
        self.journal.installed = Some(job.to.clone());
        self.journal.app_management = false;
        self.journal.result = Some(JobResult {
            kind: job.kind,
            outcome: Verdict::Updated,
            reason: None,
            from: job.from,
            to: job.to,
            started_at: job.queued_at,
            ended_at: timestamp::now(),
            tasks,
            extra,
        });
        self.follow = Follow::default();
        self.save();
    }

    fn publish(&self) {
        let next = self.snapshot();
        *self.state.lock().unwrap() = next;
    }

    fn snapshot(&self) -> Value {
        let journal = &self.journal;
        let installed = &self.place.installed;
        let newer = |version: &&String| version_numbers(version) > version_numbers(installed);
        let job = journal.job.as_ref().map(|job| {
            let waiting_for = if before_stopping(job.step) && job.when == When::Idle {
                self.runs()
            } else {
                Vec::new()
            };
            let tasks: Vec<Value> = job
                .tasks
                .iter()
                .map(|id| json!({ "id": id, "state": self.follow.settled.get(id) }))
                .collect();
            json!({
                "kind": job.kind,
                "when": job.when,
                "by": job.by,
                "queuedAt": job.queued_at,
                "step": job.step,
                "from": job.from,
                "to": job.to,
                "back": is_back(job),
                "waitingFor": waiting_for,
                "tasks": tasks,
            })
        });
        let result = journal.result.as_ref().map(|result| {
            let tasks: Vec<Value> = result
                .tasks
                .iter()
                .map(|task| json!({ "id": task.id, "state": task.state }))
                .collect();
            json!({
                "kind": result.kind,
                "outcome": result.outcome,
                "reason": result.reason,
                "from": result.from,
                "to": result.to,
                "startedAt": result.started_at,
                "endedAt": result.ended_at,
                "back": result.extra.get("back").and_then(Value::as_bool) == Some(true),
                "code": result.extra.get("code").and_then(Value::as_str),
                "tasks": tasks,
            })
        });
        let held = Preferences::load(&self.place.paths.update_preferences(), &self.place.log).held;
        let back = apply::can_go_back(&self.place.paths);
        json!({
            "v": journal.v,
            "installed": installed,
            "latest": {
                "server": journal.latest.server.as_ref().filter(newer),
                "web": journal.latest.web,
            },
            "lastCheck": journal.last_check.as_ref().map(|check| json!({
                "at": check.at,
                "ok": check.ok,
                "reason": check.reason,
                "goodAt": check.good_at,
            })),
            "checking": self.checking,
            "job": job,
            "result": result,
            "auto": Value::Null,
            "held": held,
            "trust": match self.around.trust() {
                Trust::Signature => "signature",
                Trust::Checksum => "checksum",
            },
            "blocked": self.blocked().map(|(code, message, all)| json!({
                "code": code,
                "message": message,
                "stops": if all { "all" } else { "auto" },
            })),
            "canGoBack": back.as_ref().ok(),
            "goBackRefused": back.as_ref().err(),
        })
    }
}
