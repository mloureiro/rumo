use std::any::Any;
use std::collections::{BTreeSet, HashMap};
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
    By, Job, JobResult, Journal, Kind, LastCheck, Left, Restart, Step, StopSeen, Swap, TaskResult,
    TaskState, Verdict, WENT_BACK, When,
};
use crate::updates::preferences::Preferences;
use crate::updates::releases::{NewerWeb, Trust, version_numbers};
use crate::updates::returning::{self, Judgment, Patience, Seen, Tracked};
use crate::updates::staging::{self, Staged};
use crate::updates::web_slot::WebSlot;
use crate::worker_paths::WorkerPaths;
use crate::worker_stop::Stop;

const ASK_LIMIT: Duration = Duration::from_secs(60);
// A failure older than this is history; a restart does not bring its row back.
const FAILURE_SHOWN_FOR: Duration = Duration::from_secs(24 * 60 * 60);
const STOPPED_AT: &str = "stoppedAt";
const NEEDS_KEYCHAIN: &str = "needs-keychain";
const TRIED: &str = "tried";
const CANCELLED: &str = "cancelled";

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

pub trait Surroundings: Send + Sync + 'static {
    // `None` while an action of the app is running. Whatever is returned keeps new ones out.
    fn hold_actions(&self) -> Option<Box<dyn Any + Send>>;
    fn worker_running(&self) -> bool;
    fn worker_up(&self) -> bool;
    fn worker_stop(&self) -> Option<Stop>;
    fn suspend_worker(&self);
    fn resume_worker(&self);
    fn keychain_ready(&self) -> Result<(), String>;
    fn free_space(&self, at: &Path) -> Option<u64>;
    fn trust(&self) -> Trust;
    fn newest(&self, installed: &str, cancel: &AtomicBool) -> Result<Option<String>, String>;
    fn stage(&self, version: &str, into: &Path, cancel: &AtomicBool) -> Result<Staged, String>;
    fn newer_web(
        &self,
        installed: &str,
        server_contract: &str,
        cancel: &AtomicBool,
    ) -> Result<Option<NewerWeb>, String>;
    // Puts the files of that browser client release in `into`.
    fn stage_web(&self, version: &str, into: &Path, cancel: &AtomicBool) -> Result<(), String>;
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
    pub app: Option<PathBuf>,
    pub installed: String,
    // The browser client inside the app.
    pub bundled_web: PathBuf,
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
    Auto(bool),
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

type Prepared = Result<(String, PathBuf, bool), String>;
type Looked = Vec<(String, Result<Seen, String>)>;

enum Message {
    Ask(Request, Sender<Answer>),
    Checked {
        newest: Result<Option<String>, String>,
        web: Result<Option<NewerWeb>, String>,
        keychain: Result<(), String>,
        disk: Option<(u64, Result<(), String>)>,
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
    run_dir: PathBuf,
    thread: Mutex<Option<JoinHandle<()>>>,
    thread_id: ThreadId,
}

impl Desk {
    pub fn start(place: Place, around: Arc<dyn Surroundings>) -> Desk {
        let (sender, inbox) = mpsc::channel();
        let cancel = Arc::new(AtomicBool::new(false));
        let state = Arc::new(Mutex::new(Value::Null));
        let run_dir = WorkerPaths::new(place.paths.root()).run();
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
            run_dir,
            thread: Mutex::new(Some(thread)),
            thread_id,
        }
    }

    // Read without the desk, so that it never waits for what the desk is doing.
    pub fn state(&self) -> Value {
        self.state.lock().unwrap().clone()
    }

    pub fn ask(&self, request: Request) -> Answer {
        let mut answer = self.answer_to(request)?;
        if let Some(state) = answer.as_object_mut() {
            state.insert("running".to_string(), json!(idle::runs(&self.run_dir)));
        }
        Ok(answer)
    }

    fn answer_to(&self, request: Request) -> Answer {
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

// Where the tasks that are looked for come from, one at a time and in this order.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Source {
    Job,
    Result,
    Restart,
}

#[derive(Default)]
struct Follow {
    source: Option<Source>,
    since: Option<Instant>,
    next: Option<Instant>,
    looking: bool,
    tasks: HashMap<String, Tracked>,
    settled: HashMap<String, TaskState>,
    // What the last look found, for the reason of a task that is given up on.
    seen: HashMap<String, Result<Seen, String>>,
}

const SUPERSEDED: &str =
    "another update was started before it was seen running again. Check the task on the board";
const GRANT_REFUSAL: &str = "may not act as you yet";
const ERROR_SHOWN: usize = 120;

pub(super) fn shortened(error: &str) -> String {
    error.chars().take(ERROR_SHOWN).collect()
}

// Written for the owner, who ran no command, and short enough to be read whole.
fn refused(error: &str) -> String {
    if error.contains(GRANT_REFUSAL) {
        "this machine may not act as you yet. Grant it in Settings \u{203a} Machines on the board, then continue the task yourself"
            .to_string()
    } else {
        format!(
            "\"continua\" could not be sent ({}). Continue the task yourself",
            shortened(error)
        )
    }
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
    handed: Option<Box<dyn Any + Send>>,
    web: WebSlot,
    next_check: Instant,
    last_check: Option<Instant>,
    checking: bool,
    keychain: Result<(), String>,
    disk: Result<(), String>,
    preparing: Option<Preparing>,
    prepared_count: u64,
    workers: Vec<JoinHandle<()>>,
    hold: Hold,
    next_poll: Instant,
    // What the last poll saw, so that publishing reads no run record.
    waiting_for: Vec<String>,
    // Read at the start and when the updater hands back, the only times they change.
    preferences: Preferences,
    go_back: Result<String, String>,
    resumed: bool,
    // The updater still writes the preferences and the kept apps for a moment after it hands back.
    updater_ending: bool,
    follow: Follow,
    // What the worker was last seen to be, while a task or a restart waits for it.
    worker_up: bool,
    worker_stopped: Option<StopSeen>,
    started_at: String,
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

fn noted(record: &Fields) -> Vec<String> {
    record
        .get(NOTED)
        .and_then(|ids| serde_json::from_value(ids.clone()).ok())
        .unwrap_or_default()
}

fn is_returning(job: &Job) -> bool {
    job.kind == Kind::Server && job.step == Step::Returning
}

fn is_open(restart: &Restart) -> bool {
    restart.ended_at.is_none()
}

fn summary(tasks: &[TaskResult]) -> String {
    let listed = |state: TaskState, said: &str| {
        let ids: Vec<String> = tasks
            .iter()
            .filter(|task| task.state == state)
            .map(
                |task| match task.extra.get("reason").and_then(Value::as_str) {
                    Some(reason) => format!("{} ({reason})", task.id),
                    None => task.id.clone(),
                },
            )
            .collect();
        (!ids.is_empty()).then(|| format!("{said} {}", ids.join(", ")))
    };
    let parts: Vec<String> = [
        listed(TaskState::Back, "back"),
        listed(TaskState::MovedOn, "moved on"),
        listed(TaskState::Missing, "missing"),
    ]
    .into_iter()
    .flatten()
    .collect();
    match parts.is_empty() {
        true => "no task was running".to_string(),
        false => parts.join("; "),
    }
}

fn task_view(task: &TaskResult) -> Value {
    json!({
        "id": task.id,
        "state": task.state,
        "continua": task.extra.contains_key("continua"),
        "reason": task.extra.get("reason"),
    })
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

fn disk_room(
    around: &dyn Surroundings,
    app: &Path,
    folders: &Folders,
    app_copies: u64,
) -> Result<(), String> {
    let needed = app_copies * size_of(app) + size_of(&folders.data);
    for place in [app, folders.backups.as_path()] {
        let free = around.free_space(existing(place));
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
            web: WebSlot::new(&place.paths, &place.bundled_web),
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
            disk: Ok(()),
            preparing: None,
            prepared_count: 0,
            workers: Vec::new(),
            hold: Hold::default(),
            waiting_for: Vec::new(),
            preferences: Preferences::default(),
            go_back: Err(String::new()),
            resumed: false,
            updater_ending: false,
            follow: Follow::default(),
            worker_up: false,
            worker_stopped: None,
            started_at: timestamp::now(),
            stop_received: false,
        }
    }

    fn read_folders(&mut self) {
        self.preferences =
            Preferences::load(&self.place.paths.update_preferences(), &self.place.log);
        self.go_back = apply::can_go_back(&self.place.paths);
    }

    fn begin(&mut self) {
        self.read_folders();
        self.updater_ending = self
            .journal
            .job
            .as_ref()
            .is_some_and(|job| job.step == Step::Returning);
        self.next_poll = Instant::now() + self.place.timings.tick;
        if !self.owned {
            return;
        }
        self.settle_web();
        self.restore();
        self.take_over();
        self.note_start();
    }

    fn settle_web(&mut self) -> bool {
        match self.web.settle() {
            Ok(false) => false,
            Ok(true) => {
                self.place
                    .log
                    .info("the browser client inside the app is served");
                true
            }
            Err(error) => {
                self.place
                    .log
                    .error(&format!("the browser client link cannot be made: {error}"));
                false
            }
        }
    }

    fn restore(&mut self) {
        if self
            .journal
            .job
            .as_ref()
            .is_some_and(|job| job.kind == Kind::Web)
        {
            return self.restore_web();
        }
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
            && job.by != By::Unknown
            && (job.by != By::Auto || self.preferences.auto);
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

    fn restore_web(&mut self) {
        let installed = self.web.installed();
        let Some(job) = &mut self.journal.job else {
            return;
        };
        let known = matches!(job.step, Step::Queued | Step::Downloading | Step::Replacing)
            && job.when != When::Unknown
            && job.by != By::Unknown
            && (job.by != By::Auto || self.preferences.auto);
        let done = version_numbers(&job.to)
            .zip(installed.as_deref().and_then(version_numbers))
            .is_some_and(|(to, installed)| to <= installed);
        // The link was swapped and the app stopped before it wrote the result.
        if known && self.web.is_serving(&job.to) {
            self.end_web_job();
        } else if !known || done {
            self.place.log.info(&format!(
                "a queued browser client update to {} is dropped",
                job.to
            ));
            self.journal.job = None;
        } else {
            job.step = Step::Queued;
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

    fn take_over(&mut self) {
        let Some(result) = &self.journal.result else {
            return;
        };
        let before = self.journal.app_management;
        if result.extra.get("code").and_then(Value::as_str) == Some(APP_MANAGEMENT) {
            self.journal.app_management = true;
        } else if result.kind == Kind::Server && result.outcome == Verdict::Updated {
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

    // Publishes only after something happened, so that an idle app reads no file.
    fn run(mut self) {
        while !self.stop_received && !self.stopping.load(Ordering::SeqCst) {
            let mut changed = false;
            match self.inbox.recv_timeout(self.place.timings.tick) {
                Ok(message) => {
                    self.handle(message);
                    changed = true;
                }
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => break,
            }
            if self.advance() || changed {
                self.publish();
            }
        }
        if let Some(preparing) = &self.preparing {
            preparing.cancel.store(true, Ordering::SeqCst);
        }
        // Before the services stop: the runs are in the folder only until then.
        if self.stopping.load(Ordering::SeqCst) {
            self.note_stop();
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
            Message::Checked {
                newest,
                web,
                keychain,
                disk,
            } => self.checked(newest, web, keychain, disk),
            Message::Prepared(id, prepared) => self.prepared(id, prepared),
            Message::Looked { seen, slots } => self.looked(seen, slots),
            Message::Replied(id, outcome) => self.replied(id, outcome),
            Message::Stop => self.stop_received = true,
        }
    }

    fn reload(&mut self) -> bool {
        let read = Journal::load(&self.place.paths.update_journal(), &self.place.log);
        let changed = read != self.journal;
        self.journal = read;
        if !updater_has_it(&self.journal) {
            self.owned = true;
            self.handed = None;
            self.read_folders();
            self.updater_ending = true;
            self.take_over();
            return true;
        }
        self.resume_updater();
        changed
    }

    // An updater that died while this app was starting would leave the job to nobody.
    fn resume_updater(&mut self) {
        let Some(job) = &self.journal.job else {
            return;
        };
        if self.resumed
            || self.handed.is_some()
            || job.step != Step::Starting
            || apply::is_running(&self.place.paths)
        {
            return;
        }
        self.resumed = true;
        self.place
            .log
            .info("the updater ended while this app was starting, starting it again");
        if let Err(error) = self.around.launch_updater() {
            self.place.log.error(&error);
            apply::record_end(
                &self.place.paths,
                &self.place.log,
                job,
                Verdict::Failed,
                &error,
                None,
            );
        }
    }

    // True when what `status` answers may have changed.
    fn advance(&mut self) -> bool {
        let now = Instant::now();
        self.workers.retain(|worker| !worker.is_finished());
        if !self.owned {
            if now < self.next_poll {
                return false;
            }
            self.next_poll = now + self.place.timings.tick;
            return self.reload();
        }
        let mut changed = false;
        if self.updater_ending && !apply::is_running(&self.place.paths) {
            self.updater_ending = false;
            self.read_folders();
            changed = true;
        }
        if now >= self.next_check {
            self.schedule_check(now);
            self.start_check(now);
            changed = true;
        }
        changed |= self.see_worker();
        // A folder removed by hand leaves the link with no page behind it.
        if !self.web.is_whole() {
            changed |= self.settle_web();
        }
        match self.journal.job.as_ref().map(|job| (job.kind, job.step)) {
            Some((Kind::Server, Step::Queued | Step::Downloading | Step::Waiting)) => {
                changed |= self.advance_to_stop(now);
            }
            Some((Kind::Web, Step::Queued | Step::Downloading)) => changed |= self.prepare_web(),
            _ => {}
        }
        if self.owned
            && let Some(source) = self.source()
        {
            changed |= self.follow(source, now);
        }
        changed
    }

    fn see_worker(&mut self) -> bool {
        if self.source().is_none() {
            return false;
        }
        let up = self.around.worker_up();
        let stopped = self.around.worker_stop().map(|stop| StopSeen {
            reason: stop.reason.name().to_string(),
            detail: stop.detail,
            since: stop.since,
            extra: Fields::new(),
        });
        let mut changed = up != self.worker_up || stopped != self.worker_stopped;
        self.worker_up = up;
        self.worker_stopped = stopped.clone();
        // The fix for the stop may be a new version, so an update does not wait for it.
        if stopped.is_some() && self.journal.job.as_ref().is_some_and(is_returning) {
            self.leave_returning();
            changed = true;
        }
        if let Some(restart) = &mut self.journal.restart
            && is_open(restart)
            && restart.up_at.is_none()
        {
            if up {
                restart.up_at = Some(timestamp::now());
            } else if stopped.is_some() && restart.stop != stopped {
                restart.stop = stopped;
            } else {
                return changed;
            }
            self.save();
            changed = true;
        }
        changed
    }

    fn leave_returning(&mut self) {
        let Some(job) = &self.journal.job else {
            return;
        };
        let (pending, done): (Vec<String>, Vec<String>) = job
            .tasks
            .iter()
            .cloned()
            .partition(|id| !self.follow.settled.contains_key(id));
        let next = Restart {
            stopped_at: job
                .extra
                .get(STOPPED_AT)
                .and_then(Value::as_str)
                .map(str::to_string),
            started_at: Some(self.started_at.clone()),
            from: job.from.clone(),
            to: job.to.clone(),
            ..Restart::default()
        };
        let done = self.task_results(&done, None);
        if !pending.is_empty() {
            self.open_restart(next, &pending);
        }
        self.end_job(done);
    }

    // A restart that is still open keeps what it has, and takes the tasks of this stop as well.
    fn open_restart(&mut self, mut next: Restart, ids: &[String]) {
        let mut pending = Vec::new();
        if let Some(open) = self.journal.restart.take().filter(is_open) {
            pending = noted(&open.extra);
            next.stop = open.stop.filter(|_| open.up_at.is_none());
            next.tasks = open.tasks;
            next.extra = open.extra;
            if self.follow.source == Some(Source::Restart) {
                for id in &pending {
                    if let Some(state) = self.follow.settled.get(id) {
                        next.tasks.push(self.task_result(id, *state, None));
                    }
                }
                pending.retain(|id| !self.follow.settled.contains_key(id));
                self.follow = Follow::default();
            }
        }
        pending.retain(|id| !ids.contains(id));
        pending.extend_from_slice(ids);
        next.tasks.retain(|task| !ids.contains(&task.id));
        next.extra.insert(NOTED.to_string(), pending.into());
        self.journal.restart = Some(next);
    }

    // A task that was running has used up any "continua" sent to it before.
    fn forget_sent(&mut self, ids: &[String]) {
        self.journal.nudged.retain(|id| !ids.contains(id));
        self.journal.unsent.retain(|id, _| !ids.contains(id));
    }

    // The tasks some record is still waiting for.
    fn open_ids(&self) -> BTreeSet<String> {
        let journal = &self.journal;
        let job = journal.job.iter().flat_map(|job| job.tasks.clone());
        let result = journal
            .result
            .iter()
            .flat_map(|result| noted(&result.extra));
        let restart = journal
            .restart
            .iter()
            .filter(|restart| is_open(restart))
            .flat_map(|restart| noted(&restart.extra));
        job.chain(result).chain(restart).collect()
    }

    // What was written about a task goes with the last record that waits for it, so that a later
    // restart can send it "continua" again.
    fn prune_sent(&mut self) {
        let open = self.open_ids();
        self.journal.nudged.retain(|id| open.contains(id));
        self.journal.unsent.retain(|id, _| open.contains(id));
    }

    fn note_stop(&mut self) {
        if !self.owned {
            return;
        }
        let runs = self.runs();
        let has_worker = self.around.worker_up() || self.around.worker_stop().is_some();
        let open = self.journal.restart.as_ref().is_some_and(is_open);
        if runs.is_empty() && !open && !has_worker {
            return;
        }
        self.forget_sent(&runs);
        let next = Restart {
            stopped_at: Some(timestamp::now()),
            from: self.place.installed.clone(),
            to: self.place.installed.clone(),
            ..Restart::default()
        };
        self.open_restart(next, &runs);
        self.prune_sent();
        self.save();
    }

    // Read before the worker's first tick, which clears the records of the runs that are gone.
    fn note_start(&mut self) {
        let installed = self.place.installed.clone();
        if let Some(restart) = &mut self.journal.restart
            && is_open(restart)
            && restart.started_at.is_none()
        {
            restart.started_at = Some(self.started_at.clone());
            restart.to = installed;
        } else {
            let runs = self.runs();
            if runs.is_empty() {
                return;
            }
            self.forget_sent(&runs);
            let next = Restart {
                started_at: Some(self.started_at.clone()),
                from: installed.clone(),
                to: installed,
                ..Restart::default()
            };
            self.open_restart(next, &runs);
            self.prune_sent();
        }
        self.save();
    }

    fn advance_to_stop(&mut self, now: Instant) -> bool {
        let Some((when, step)) = self.journal.job.as_ref().map(|job| (job.when, job.step)) else {
            return false;
        };
        let mut changed = false;
        let polled = when == When::Idle && now >= self.next_poll;
        if polled {
            self.next_poll = now + self.place.timings.poll;
            changed = self.observe_runs();
        }
        if step != Step::Waiting {
            return self.prepare() || changed;
        }
        let ready = match when {
            When::Idle => {
                polled
                    && self
                        .hold
                        .observe(self.waiting_for.is_empty(), now, self.place.timings.hold)
            }
            _ => true,
        };
        if ready {
            changed |= self.commit();
        }
        changed
    }

    fn observe_runs(&mut self) -> bool {
        let runs = self.runs();
        let changed = runs != self.waiting_for;
        self.waiting_for = runs;
        changed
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
        let page = self.web.installed().zip(self.web.server());
        let replaced = self.replaced();
        let copies = self.app_copies_to_come();
        self.workers.push(thread::spawn(move || {
            let newest = around.newest(&installed, &cancel);
            let web = match page {
                Some((installed, server)) => {
                    around.newer_web(&installed, &server.contract_version, &cancel)
                }
                None => Ok(None),
            };
            let keychain = around.keychain_ready();
            let disk = replaced.zip(copies).map(|((app, folders), copies)| {
                (copies, disk_room(around.as_ref(), &app, &folders, copies))
            });
            let _ = sender.send(Message::Checked {
                newest,
                web,
                keychain,
                disk,
            });
        }));
    }

    fn checked(
        &mut self,
        newest: Result<Option<String>, String>,
        web: Result<Option<NewerWeb>, String>,
        keychain: Result<(), String>,
        disk: Option<(u64, Result<(), String>)>,
    ) {
        self.checking = false;
        self.keychain = keychain;
        // A download that began while this was measured has filled part of what was asked for.
        if let Some((copies, verdict)) = disk
            && self.app_copies_to_come() == Some(copies)
        {
            self.disk = verdict;
        }
        if !self.owned {
            return;
        }
        let at = timestamp::now();
        let good_before = self
            .journal
            .last_check
            .as_ref()
            .and_then(|check| check.good_at.clone());
        let server_failed = newest.map(|newest| self.journal.latest.server = newest);
        let web_failed = web.map(|web| {
            self.journal.latest.web_with_server = web.as_ref().is_some_and(|web| web.with_server);
            self.journal.latest.web = web.map(|web| web.version);
        });
        let reason = server_failed.and(web_failed).err();
        if let Some(reason) = &reason {
            self.place
                .log
                .error(&format!("the check for a newer version failed: {reason}"));
        }
        let ok = reason.is_none();
        self.journal.last_check = Some(LastCheck {
            good_at: if ok { Some(at.clone()) } else { good_before },
            at,
            ok,
            reason,
            extra: Fields::new(),
        });
        // A queued update takes the newest version there is when it starts.
        let latest = self.journal.latest.server.clone();
        let left_alone = latest
            .as_deref()
            .is_some_and(|version| self.is_left_alone(version));
        if let Some(job) = &mut self.journal.job
            && job.step == Step::Waiting
            && !(job.by == By::Auto && left_alone)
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
        let good = self.journal.last_check.as_ref();
        let good = good.is_some_and(|check| check.ok);
        self.apply_auto(good);
    }

    // `None` while an update is on its way in: the disk is half filled then.
    fn app_copies_to_come(&self) -> Option<u64> {
        match self
            .journal
            .job
            .as_ref()
            .filter(|job| job.kind == Kind::Server)
        {
            None => Some(2),
            Some(job) => (job.step == Step::Waiting).then_some(1),
        }
    }

    fn replaced(&self) -> Option<(PathBuf, Folders)> {
        self.place.app.clone().zip(self.place.folders.clone().ok())
    }

    fn reload_preferences(&mut self) {
        self.preferences =
            Preferences::load(&self.place.paths.update_preferences(), &self.place.log);
    }

    fn is_left_alone(&self, version: &str) -> bool {
        self.preferences.held.iter().any(|held| held == version)
            || self
                .journal
                .left
                .as_ref()
                .is_some_and(|left| left.version == version)
    }

    fn is_paused(&self) -> bool {
        self.journal
            .left
            .as_ref()
            .is_some_and(|left| left.code == WENT_BACK)
    }

    fn leave(&mut self, version: String, code: &str) {
        if self.is_paused() {
            return;
        }
        self.journal.left = Some(Left {
            version,
            code: code.to_string(),
            extra: Fields::new(),
        });
    }

    fn apply_auto(&mut self, checked: bool) {
        self.reload_preferences();
        if !self.owned || !self.preferences.auto {
            return;
        }
        let waiting = self.journal.job.as_ref().is_some_and(|job| {
            job.by == By::Auto && job.kind == Kind::Server && before_stopping(job.step)
        });
        if waiting && let Some((_, reason, _)) = self.blocked() {
            return self.give_way(&reason);
        }
        if !checked || self.journal.job.is_some() {
            return;
        }
        let web = self
            .newer_web()
            .filter(|web| !web.with_server && !self.preferences.held_web.contains(&web.version));
        match web {
            Some(web) if self.result_is_free().is_ok() => {
                if let Err(refusal) = self.queue_web(web.version, By::Auto) {
                    self.place.log.error(&refusal.message);
                }
            }
            _ => self.queue_server_by_itself(),
        }
    }

    fn queue_server_by_itself(&mut self) {
        self.reload_preferences();
        if !self.preferences.auto
            || self.journal.job.is_some()
            || self.result_is_free().is_err()
            || self.blocked().is_some()
        {
            return;
        }
        let Some(to) = self.newer_server().filter(|to| !self.is_left_alone(to)) else {
            return;
        };
        self.place.log.info(&format!(
            "version {to} is queued by itself, for when no task is running"
        ));
        if let Err(refusal) = self.add_job(When::Idle, to, None, By::Auto) {
            self.place.log.error(&refusal.message);
        }
    }

    fn give_way(&mut self, reason: &str) {
        if let Some(job) = &self.journal.job {
            self.place.log.info(&format!(
                "the update to {} does not start by itself: {reason}",
                job.to
            ));
        }
        self.drop_job();
    }

    fn switch_auto(&mut self, on: bool) -> Result<(), Refusal> {
        self.reload_preferences();
        let was = self.preferences.auto;
        self.preferences.auto = on;
        if let Err(error) = self
            .preferences
            .save(&self.place.paths.update_preferences())
        {
            self.preferences.auto = was;
            return Err(Refusal::new(
                "failed",
                format!("the switch cannot be written down: {error}"),
            ));
        }
        if !on {
            let made_by_it = self
                .journal
                .job
                .as_ref()
                .is_some_and(|job| job.by == By::Auto && before_stopping(job.step));
            if made_by_it {
                self.drop_job();
            }
            return Ok(());
        }
        if !was {
            self.journal.left = None;
            self.save();
        }
        self.start_check(Instant::now());
        if !self.checking {
            let good = self
                .journal
                .last_check
                .as_ref()
                .is_some_and(|check| check.ok);
            self.apply_auto(good);
        }
        Ok(())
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
        if self.journal.app_management {
            return Some((
                APP_MANAGEMENT,
                "macOS did not let the app be replaced. Allow Rumo Server in System Settings, Privacy & Security, App Management, then update once by hand"
                    .to_string(),
                false,
            ));
        }
        // Only an update that went through writes it. Nobody measured whether macOS asks at the first
        // replacement, so somebody has to be there for that one.
        if self.journal.installed.is_none() {
            return Some((
                "first-by-hand",
                "this server does not update by itself until one update by hand has gone through. Update once while you are at the Mac"
                    .to_string(),
                false,
            ));
        }
        if let Some((code, message)) = self.left_to_the_owner() {
            return Some((code, message, false));
        }
        self.disk
            .as_ref()
            .err()
            .map(|error| ("disk", error.clone(), false))
    }

    fn left_to_the_owner(&self) -> Option<(&'static str, String)> {
        let left = self.journal.left.as_ref()?;
        let version = &left.version;
        if self.is_paused() {
            return Some((
                WENT_BACK,
                format!(
                    "version {version} did not work, so no newer version is installed by itself. Update once by hand, or turn this off and on again"
                ),
            ));
        }
        if self.journal.job.is_some() || self.newer_server().as_ref() != Some(version) {
            return None;
        }
        Some(match left.code.as_str() {
            NEEDS_KEYCHAIN => (
                NEEDS_KEYCHAIN,
                format!(
                    "version {version} makes macOS ask for permission to read the worker's keys. Use Update now while you are at the Mac, and choose Always Allow"
                ),
            ),
            CANCELLED => (
                CANCELLED,
                format!(
                    "you cancelled the update to {version}. A newer version is queued by itself"
                ),
            ),
            _ => (
                TRIED,
                format!(
                    "the update to {version} did not go through, so it is not tried again by itself"
                ),
            ),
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
                Request::Start(_) | Request::Back | Request::Auto(_) => {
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
            Request::Auto(on) => self.switch_auto(on),
        }
    }

    // Tasks that wait for a worker that is not up do not hold a new update back.
    fn release_returning(&mut self) {
        if self.journal.job.as_ref().is_some_and(is_returning) && !self.around.worker_up() {
            self.leave_returning();
        }
    }

    fn queue(&mut self, when: When) -> Result<(), Refusal> {
        self.release_returning();
        let server = self.newer_server();
        // A server update brings its own copy of the browser client, so it takes the place of one.
        let replaces = server.is_some()
            && self
                .journal
                .job
                .as_ref()
                .is_some_and(|job| job.kind == Kind::Web && before_stopping(job.step));
        if replaces {
            self.can_start()?;
            self.drop_job();
        }
        if let Some(job) = &mut self.journal.job {
            let taken = job.by == By::Auto;
            let hurried = job.when == When::Idle && when == When::Now;
            if before_stopping(job.step) && (taken || hurried) {
                if hurried {
                    job.when = When::Now;
                }
                job.by = By::Owner;
                self.save();
                return Ok(());
            }
            return Err(Refusal::new(
                "job-running",
                "an update is already queued or running",
            ));
        }
        let newer_web = self.newer_web().filter(|web| !web.with_server);
        if let (None, Some(web)) = (&server, newer_web) {
            return self.queue_web(web.version, By::Owner);
        }
        self.can_start()?;
        let to = server
            .ok_or_else(|| Refusal::new("nothing-newer", "there is no newer version to install"))?;
        self.add_job(when, to, None, By::Owner)
    }

    fn newer_server(&self) -> Option<String> {
        self.journal
            .latest
            .server
            .clone()
            .filter(|latest| version_numbers(latest) > version_numbers(&self.place.installed))
    }

    fn newer_web(&self) -> Option<NewerWeb> {
        let installed = version_numbers(&self.web.installed()?)?;
        let version = self.journal.latest.web.clone()?;
        (version_numbers(&version)? > installed).then_some(NewerWeb {
            version,
            with_server: self.journal.latest.web_with_server,
        })
    }

    // The tasks of the last update are still followed in its result, which this would replace.
    fn result_is_free(&self) -> Result<(), Refusal> {
        let followed = self
            .journal
            .result
            .as_ref()
            .is_some_and(|result| !noted(&result.extra).is_empty());
        match followed {
            true => Err(Refusal::new(
                "job-running",
                "the tasks of the last update are still being looked for",
            )),
            false => Ok(()),
        }
    }

    // It touches no task, so it waits for nothing.
    fn queue_web(&mut self, to: String, by: By) -> Result<(), Refusal> {
        self.result_is_free()?;
        self.journal.job = Some(Job {
            kind: Kind::Web,
            when: When::Now,
            by,
            queued_at: timestamp::now(),
            step: Step::Queued,
            from: self.web.installed().unwrap_or_default(),
            to,
            tasks: Vec::new(),
            swap: None,
            extra: Fields::new(),
        });
        self.keep_job()
    }

    fn keep_job(&mut self) -> Result<(), Refusal> {
        if self.save() {
            Ok(())
        } else {
            self.journal.job = None;
            Err(Refusal::new("failed", "the update cannot be written down"))
        }
    }

    fn queue_back(&mut self) -> Result<(), Refusal> {
        self.release_returning();
        let replaced = self
            .journal
            .job
            .as_ref()
            .map(|job| job.by == By::Auto && before_stopping(job.step));
        if replaced == Some(false) {
            return Err(Refusal::new(
                "job-running",
                "an update is already queued or running",
            ));
        }
        if let Some(to) = self.web_back() {
            self.result_is_free()?;
            if replaced.is_some() {
                self.drop_job();
            }
            return self.go_back_web(to);
        }
        self.can_start()?;
        let to = apply::can_go_back(&self.place.paths)
            .map_err(|reason| Refusal::new("cannot-go-back", reason))?;
        if replaced.is_some() {
            self.drop_job();
        }
        self.add_job(
            When::Now,
            to,
            Some(Swap {
                back: true,
                ..Swap::default()
            }),
            By::Owner,
        )
    }

    fn web_back(&self) -> Option<String> {
        let to = self.journal.web_back.clone()?;
        let usable = self.web.serves_release()
            && self.web.installed().as_ref() != Some(&to)
            && self.web.copy_of(&to).is_some();
        usable.then_some(to)
    }

    fn go_back_web(&mut self, to: String) -> Result<(), Refusal> {
        let from = self.web.installed().unwrap_or_default();
        let target = self
            .web
            .copy_of(&to)
            .ok_or_else(|| Refusal::new("cannot-go-back", "there is no previous version"))?;
        self.web
            .serve(&target)
            .map_err(|error| Refusal::new("failed", error.to_string()))?;
        self.hold_web(&from);
        self.place
            .log
            .info(&format!("the browser client went back from {from} to {to}"));
        let now = timestamp::now();
        let mut extra = Fields::new();
        extra.insert("back".to_string(), true.into());
        self.journal.web_back = None;
        self.journal.result = Some(JobResult {
            kind: Kind::Web,
            outcome: Verdict::Updated,
            reason: None,
            from,
            to,
            started_at: now.clone(),
            ended_at: now,
            tasks: Vec::new(),
            extra,
        });
        self.save();
        Ok(())
    }

    fn hold_web(&mut self, version: &str) {
        let file = self.place.paths.update_preferences();
        self.preferences = Preferences::load(&file, &self.place.log);
        if !self.preferences.held_web.iter().any(|held| held == version) {
            self.preferences.held_web.push(version.to_string());
        }
        if let Err(error) = self.preferences.save(&file) {
            self.place
                .log
                .error(&format!("version {version} cannot be held back: {error}"));
        }
    }

    fn add_job(
        &mut self,
        when: When,
        to: String,
        swap: Option<Swap>,
        by: By,
    ) -> Result<(), Refusal> {
        self.settle_result(Some(SUPERSEDED));
        self.prune_sent();
        self.journal.job = Some(Job {
            kind: Kind::Server,
            when,
            by,
            queued_at: timestamp::now(),
            step: Step::Queued,
            from: self.place.installed.clone(),
            to,
            tasks: Vec::new(),
            swap,
            extra: Fields::new(),
        });
        self.hold.reset();
        self.next_poll = Instant::now();
        self.observe_runs();
        self.keep_job()
    }

    fn cancel(&mut self) -> Result<(), Refusal> {
        let Some(job) = &self.journal.job else {
            return Err(Refusal::new("no-job", "there is no update to cancel"));
        };
        if !before_stopping(job.step) {
            return Err(Refusal::new("too-late", "the update is being installed"));
        }
        let cancelled = (job.kind == Kind::Server && !is_back(job)).then(|| job.to.clone());
        self.reload_preferences();
        if self.preferences.auto
            && let Some(version) = cancelled
        {
            self.leave(version, CANCELLED);
        }
        self.drop_job();
        Ok(())
    }

    fn drop_job(&mut self) {
        self.journal.job = None;
        if let Some(preparing) = self.preparing.take() {
            preparing.cancel.store(true, Ordering::SeqCst);
        }
        self.save();
        if self.workers.is_empty() {
            self.clear_leftovers();
        }
    }

    fn prepare(&mut self) -> bool {
        // A cancelled download may still be writing where the next one will.
        if self.preparing.is_some() || !self.workers.is_empty() {
            return false;
        }
        let (Some(app), Some(job)) = (self.place.app.clone(), &mut self.journal.job) else {
            self.fail("this server does not run from an app that can be replaced");
            return true;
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
                    .and_then(|to| Ok((to, apply::stage_previous(&paths, &app)?, false)))
            } else {
                around
                    .newest(&installed, &cancel)
                    .and_then(|newest| newest.ok_or("there is no newer version".to_string()))
                    .and_then(|to| {
                        let staged = around.stage(&to, &into, &cancel)?;
                        Ok((to, staged.app, staged.manifest.asks_for_the_keychain()))
                    })
            };
            let _ = sender.send(Message::Prepared(id, prepared));
        }));
        true
    }

    fn prepare_web(&mut self) -> bool {
        // A cancelled download may still be writing where this one will.
        if self.preparing.is_some() || !self.workers.is_empty() {
            return false;
        }
        let Some(job) = &mut self.journal.job else {
            return false;
        };
        job.step = Step::Downloading;
        let to = job.to.clone();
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
        let web = self.web.clone();
        self.workers.push(thread::spawn(move || {
            let prepared = around
                .stage_web(&to, &web.partial(&to), &cancel)
                .and_then(|()| web.install(&to))
                .map(|release| (to, release, false));
            let _ = sender.send(Message::Prepared(id, prepared));
        }));
        true
    }

    fn replace_web(&mut self, release: &Path) {
        let previous = self.web.served();
        if let Some(job) = &mut self.journal.job {
            job.step = Step::Replacing;
        }
        self.save();
        if let Err(error) = self.web.serve(release) {
            return self.fail(&format!("the browser client cannot be replaced: {error}"));
        }
        let keep: Vec<&Path> = [Some(release), previous.as_deref()]
            .into_iter()
            .flatten()
            .collect();
        self.web.prune(&keep);
        self.end_web_job();
        self.queue_server_by_itself();
    }

    fn keeps_the_result(&self, job: &Job) -> bool {
        job.by == By::Auto
            && self.journal.result.as_ref().is_some_and(|result| {
                result.kind == Kind::Server
                    && (result.outcome != Verdict::Updated || !result.tasks.is_empty())
            })
    }

    fn end_web_job(&mut self) {
        let Some(job) = self.journal.job.take() else {
            return;
        };
        self.place.log.info(&format!(
            "the browser client was updated from {} to {}",
            job.from, job.to
        ));
        self.journal.web_back = Some(job.from.clone());
        if self.keeps_the_result(&job) {
            self.save();
            return;
        }
        self.journal.result = Some(JobResult {
            kind: job.kind,
            outcome: Verdict::Updated,
            reason: None,
            from: job.from,
            to: job.to,
            started_at: job.queued_at,
            ended_at: timestamp::now(),
            tasks: Vec::new(),
            extra: Fields::new(),
        });
        self.save();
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
        let (to, staged, asks) = match prepared {
            Ok(prepared) => prepared,
            Err(reason) => return self.fail(&reason),
        };
        if self
            .journal
            .job
            .as_ref()
            .is_some_and(|job| job.kind == Kind::Web)
        {
            return self.replace_web(&staged);
        }
        let by_itself = self
            .journal
            .job
            .as_ref()
            .is_some_and(|job| job.by == By::Auto);
        if by_itself {
            if asks {
                self.leave(to, NEEDS_KEYCHAIN);
                self.give_way("macOS would ask for the Keychain");
                return self.clear_leftovers();
            }
            self.reload_preferences();
            if self.is_left_alone(&to) {
                return self.give_way("it is not tried again by itself");
            }
        }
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

    fn checks(&mut self, by: By) -> Result<(), String> {
        if by != By::Owner {
            self.keychain = self.around.keychain_ready();
        }
        let Some((app, folders)) = self.replaced() else {
            return Err("this server cannot be replaced".to_string());
        };
        self.disk = disk_room(self.around.as_ref(), &app, &folders, 1);
        if let Some((_, message, all)) = self.blocked()
            && (all || by != By::Owner)
        {
            return Err(message);
        }
        self.disk.clone()
    }

    fn commit(&mut self) -> bool {
        let Some(ticket) = self.around.hold_actions() else {
            return false;
        };
        self.stop_the_app(ticket);
        true
    }

    fn stop_the_app(&mut self, ticket: Box<dyn Any + Send>) {
        let Some(by) = self.journal.job.as_ref().map(|job| job.by) else {
            return;
        };
        if let Err(reason) = self.checks(by) {
            return match by {
                By::Auto => self.give_way(&reason),
                _ => self.fail(&reason),
            };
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
            self.waiting_for = runs;
            self.hold.reset();
            self.around.resume_worker();
            return;
        }
        let Some(job) = &mut self.journal.job else {
            return;
        };
        job.tasks = runs.clone();
        job.extra
            .insert(STOPPED_AT.to_string(), timestamp::now().into());
        job.step = Step::Stopping;
        if let Some(swap) = &mut job.swap {
            swap.worker_ran = worker_ran;
        }
        // Written with the stop: whatever goes wrong from here on, it is not stopped for twice.
        let tried = (job.by == By::Auto).then(|| job.to.clone());
        if let Some(version) = tried {
            self.leave(version, TRIED);
        }
        self.forget_sent(&runs);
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
                if let Some(job) = &mut self.journal.job {
                    job.tasks.clear();
                }
                self.fail(&reason);
                self.around.resume_worker();
            }
        }
    }

    fn fail(&mut self, reason: &str) {
        let Some(job) = self.journal.job.take() else {
            return;
        };
        self.place
            .log
            .error(&format!("the update to {} failed: {reason}", job.to));
        if job.kind == Kind::Web && self.keeps_the_result(&job) {
            self.save();
            self.clear_leftovers();
            self.around.failed(reason);
            return self.queue_server_by_itself();
        }
        let mut extra = Fields::new();
        if is_back(&job) {
            extra.insert("back".to_string(), true.into());
        }
        let job_kind = job.kind;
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
        if job_kind == Kind::Web {
            self.queue_server_by_itself();
        }
    }

    fn source(&self) -> Option<Source> {
        if self.journal.job.as_ref().is_some_and(is_returning) {
            Some(Source::Job)
        } else if self
            .journal
            .result
            .as_ref()
            .is_some_and(|result| !noted(&result.extra).is_empty())
        {
            Some(Source::Result)
        } else if self
            .journal
            .restart
            .as_ref()
            .is_some_and(|restart| is_open(restart) && restart.started_at.is_some())
        {
            Some(Source::Restart)
        } else {
            None
        }
    }

    fn followed(&self, source: Source) -> Vec<String> {
        let journal = &self.journal;
        match source {
            Source::Job => journal.job.as_ref().map(|job| job.tasks.clone()),
            Source::Result => journal.result.as_ref().map(|result| noted(&result.extra)),
            Source::Restart => journal
                .restart
                .as_ref()
                .map(|restart| noted(&restart.extra)),
        }
        .unwrap_or_default()
    }

    fn follow(&mut self, source: Source, now: Instant) -> bool {
        if self.follow.source != Some(source) {
            self.follow = Follow {
                source: Some(source),
                ..Follow::default()
            };
        }
        let pending: Vec<String> = self
            .followed(source)
            .into_iter()
            .filter(|id| !self.follow.settled.contains_key(id))
            .collect();
        // A restart with nothing left to look for still ends only once the worker is up.
        let waits_for_up = source == Source::Restart
            && self
                .journal
                .restart
                .as_ref()
                .is_some_and(|restart| restart.up_at.is_none());
        if pending.is_empty() && !waits_for_up {
            self.settle(source);
            return true;
        }
        // The time a task has to come back counts only while the worker is up.
        if !self.around.worker_up() {
            self.follow.since = None;
            self.follow.next = None;
            self.follow.tasks.clear();
            return false;
        }
        let since = *self.follow.since.get_or_insert(now);
        if now.duration_since(since) >= self.place.timings.follow {
            self.settle(source);
            return true;
        }
        if pending.is_empty()
            || self.follow.looking
            || self.follow.next.is_some_and(|next| now < next)
        {
            return false;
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
                    let seen = around.show_task(&id, &cancel).and_then(|answer| {
                        returning::seen(&answer).ok_or("an answer it cannot read".to_string())
                    });
                    (id, seen)
                })
                .collect();
            let waiting = seen.iter().any(|(_, seen)| *seen == Ok(Seen::Todo));
            let slots = if waiting { around.slots(&cancel) } else { 0 };
            let _ = sender.send(Message::Looked { seen, slots });
        }));
        false
    }

    fn looked(&mut self, seen: Looked, slots: usize) {
        self.follow.looking = false;
        let Some(source) = self.follow.source else {
            return;
        };
        if !self.owned || !self.around.worker_up() {
            return;
        }
        let followed = self.followed(source);
        let now = Instant::now();
        let at_limit = self.runs().len() >= slots;
        let patience = Patience {
            task: self.place.timings.wait,
            nudge: self.place.timings.nudge,
        };
        let run_dir = WorkerPaths::new(self.place.paths.root()).run();
        for (id, found) in seen {
            if !followed.contains(&id) {
                continue;
            }
            let found = found.map(|seen| match seen {
                Seen::Running if !idle::has_process(&run_dir, &id) => Seen::Stalled,
                seen => seen,
            });
            self.follow.seen.insert(id.clone(), found.clone());
            let Ok(seen) = found else { continue };
            if seen == Seen::Todo && self.journal.unsent.contains_key(&id) {
                self.follow.settled.insert(id, TaskState::Missing);
                continue;
            }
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
        if !self.open_ids().contains(&id) {
            return;
        }
        self.journal.unsent.insert(id.clone(), refused(&reason));
        self.follow.settled.insert(id, TaskState::Missing);
        self.save();
    }

    fn why_missing(&self, id: &str) -> String {
        if let Some(reason) = self.journal.unsent.get(id) {
            return reason.clone();
        }
        let seen = self.follow.seen.get(id);
        if seen == Some(&Ok(Seen::Stalled)) {
            "the board says it is running, but this Mac has no process for it. Check the task on the board"
                .to_string()
        } else if let Some(Ok(Seen::Failed(words))) = seen {
            format!("its run failed ({words}). Check the task on the board")
        } else if self.journal.nudged.iter().any(|sent| sent == id) {
            "\"continua\" was sent and the task did not start again. Continue the task yourself"
                .to_string()
        } else if let Some(Err(error)) = seen {
            format!(
                "the task could not be read ({}). Check it on the board",
                shortened(error)
            )
        } else {
            "it was not seen running within an hour of the restart. Check the task on the board"
                .to_string()
        }
    }

    fn task_result(&self, id: &str, state: TaskState, given_up: Option<&str>) -> TaskResult {
        let mut extra = Fields::new();
        if self.journal.nudged.iter().any(|sent| sent == id) {
            extra.insert("continua".to_string(), true.into());
        }
        if state == TaskState::Missing {
            let reason = given_up.map_or_else(|| self.why_missing(id), str::to_string);
            extra.insert("reason".to_string(), reason.into());
        }
        TaskResult {
            id: id.to_string(),
            state,
            extra,
        }
    }

    // A task with no verdict yet is given up on: `given_up` says why, when the reason is the desk's.
    fn task_results(&self, ids: &[String], given_up: Option<&str>) -> Vec<TaskResult> {
        ids.iter()
            .map(|id| match self.follow.settled.get(id) {
                Some(state) => self.task_result(id, *state, None),
                None => self.task_result(id, TaskState::Missing, given_up),
            })
            .collect()
    }

    fn settle_result(&mut self, given_up: Option<&str>) {
        let ids = self
            .journal
            .result
            .as_ref()
            .map(|result| noted(&result.extra))
            .unwrap_or_default();
        if ids.is_empty() {
            return;
        }
        let tasks = self.task_results(&ids, given_up);
        if let Some(result) = &mut self.journal.result {
            result.tasks = tasks;
            result.extra.remove(NOTED);
        }
        self.follow = Follow::default();
    }

    fn settle(&mut self, source: Source) {
        match source {
            Source::Job => {
                let tasks = self.task_results(&self.followed(source), None);
                self.end_job(tasks);
            }
            Source::Result => {
                self.settle_result(None);
                self.prune_sent();
                self.save();
            }
            Source::Restart => self.end_restart(),
        }
    }

    fn end_restart(&mut self) {
        let given_up = self.task_results(&self.followed(Source::Restart), None);
        let Some(restart) = &mut self.journal.restart else {
            return;
        };
        restart.tasks.extend(given_up);
        restart.extra.remove(NOTED);
        restart.ended_at = Some(timestamp::now());
        self.place
            .log
            .info(&format!("restart: {}", summary(&restart.tasks)));
        self.follow = Follow::default();
        self.prune_sent();
        self.save();
    }

    fn end_job(&mut self, tasks: Vec<TaskResult>) {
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
        self.journal.web_back = None;
        self.journal.left = None;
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
        self.prune_sent();
        self.save();
    }

    // A task of a record that is being followed, with its verdict when there is one.
    fn followed_view(&self, id: &str) -> Value {
        match self.follow.settled.get(id) {
            Some(state) => task_view(&self.task_result(id, *state, None)),
            None => json!({ "id": id, "state": Value::Null }),
        }
    }

    fn restart_view(&self, restart: &Restart) -> Value {
        let tasks: Vec<Value> = restart
            .tasks
            .iter()
            .map(task_view)
            .chain(
                noted(&restart.extra)
                    .iter()
                    .map(|id| self.followed_view(id)),
            )
            .collect();
        json!({
            "stoppedAt": restart.stopped_at,
            "startedAt": restart.started_at,
            "upAt": restart.up_at,
            "endedAt": restart.ended_at,
            "from": restart.from,
            "to": restart.to,
            "stop": restart.stop.as_ref().map(|stop| json!({
                "reason": stop.reason,
                "detail": stop.detail,
                "since": stop.since,
            })),
            "workerUp": self.worker_up,
            "tasks": tasks,
        })
    }

    fn publish(&self) {
        let next = self.snapshot();
        *self.state.lock().unwrap() = next;
    }

    fn snapshot(&self) -> Value {
        let journal = &self.journal;
        let installed = &self.place.installed;
        let newer = |version: &&String| version_numbers(version) > version_numbers(installed);
        let newer_web = self.newer_web();
        let job = journal.job.as_ref().map(|job| {
            let waiting_for = if before_stopping(job.step) && job.when == When::Idle {
                self.waiting_for.clone()
            } else {
                Vec::new()
            };
            let tasks: Vec<Value> = job.tasks.iter().map(|id| self.followed_view(id)).collect();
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
            let tasks: Vec<Value> = result.tasks.iter().map(task_view).collect();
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
        json!({
            "v": journal.v,
            "installed": installed,
            "installedWeb": self.web.installed(),
            "latest": {
                "server": journal.latest.server.as_ref().filter(newer),
                "web": newer_web.as_ref().map(|web| &web.version),
                "webWithServer": newer_web.as_ref().is_some_and(|web| web.with_server),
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
            "restart": journal.restart.as_ref().map(|restart| self.restart_view(restart)),
            "openTasks": self
                .open_ids()
                .into_iter()
                .filter(|id| !self.follow.settled.contains_key(id))
                .collect::<Vec<_>>(),
            "auto": self.preferences.auto,
            "held": self.preferences.held,
            "heldWeb": self.preferences.held_web,
            "trust": match self.around.trust() {
                Trust::Signature => "signature",
                Trust::Checksum => "checksum",
            },
            "blocked": self.blocked().map(|(code, message, all)| json!({
                "code": code,
                "message": message,
                "stops": if all { "all" } else { "auto" },
            })),
            "canGoBack": self.go_back.as_ref().ok(),
            "canGoBackWeb": self.web_back(),
            "goBackRefused": self.go_back.as_ref().err(),
        })
    }
}
