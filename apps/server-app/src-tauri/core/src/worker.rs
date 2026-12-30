use std::fs;
use std::process::Child;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender, TryRecvError};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle, sleep};
use std::time::{Duration, Instant, SystemTime};

use serde_json::Value;

use crate::cli_run::WorkerCli;
use crate::cli_wrapper;
use crate::credential_flow::read_pair;
use crate::credentials::CredentialError;
use crate::enrol::{self, Lifecycle};
use crate::keychain_helper::LookFailure;
use crate::orphans;
use crate::process_group::{group_of, signal_group};
use crate::recipe::{Command, Recipe};
use crate::redact::redact;
use crate::spec::ChildSpec;
use crate::status::{Row, RowState, Status};
use crate::stop::stop_child;
use crate::supervisor::{self, Node};
use crate::timestamp;
use crate::worker_setup::WorkerSetup;
use crate::worker_stop::{self, Known, Mark, Stop};

pub const NOT_CONNECTED: &str = "Worker not connected";
const MAX_MESSAGE: usize = 200;
const DISPATCH: &str = "worker-dispatch";

pub type Notify = Arc<dyn Fn() + Send + Sync>;
pub type Gate = Arc<dyn Fn() -> bool + Send + Sync>;

// What the last read said about the pair.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PairKnown {
    Unknown,
    Absent,
    Unreadable(String),
    Present,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Published {
    row: Row,
    gave_up: bool,
    up: bool,
    stop: Option<Stop>,
    pair: PairKnown,
    first_read_open: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TickStatus {
    Ok,
    Refused,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct TickView {
    status: TickStatus,
    message: String,
}

struct LiveTick {
    child: Child,
    group: i32,
    started: Instant,
}

struct Dispatch {
    spec: ChildSpec,
    every: Duration,
    deadline: Duration,
    lock_held_exit_code: i32,
    next: Instant,
    live: Option<LiveTick>,
    mark_before: Option<Mark>,
}

struct Active {
    recipe: Recipe,
    listen: Node,
    watch: Node,
    dispatch: Dispatch,
    last_tick: Option<TickView>,
    // A tick has passed since the start, with no process lost before it.
    proven: bool,
    retry_at: Option<Instant>,
}

enum Mode {
    Reading,
    NotConnected,
    Unreadable { next: Instant },
    Suspended,
    Pending,
    Failed { retry_at: Instant },
    Active(Box<Active>),
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Job {
    First,
    Read,
}

type Seen = Result<(), LookFailure>;

struct Reading {
    job: Job,
    since: Instant,
    // Something changed since it started, so its answer may be old.
    stale: bool,
    answer: Receiver<Result<bool, CredentialError>>,
}

enum Evidence {
    Refused(String),
    Unreadable(String),
    Setup(String),
    Exit { name: String, mark: Option<Mark> },
}

impl Evidence {
    fn blames_keychain(&self) -> bool {
        matches!(self, Evidence::Exit { mark: Some(mark), .. } if mark.blames_keychain())
    }

    fn known(&self) -> Known<'_> {
        match self {
            Evidence::Refused(error) => Known::Refused(error),
            Evidence::Unreadable(error) => Known::Unreadable(error),
            Evidence::Setup(error) => Known::Setup(error),
            Evidence::Exit { name, mark } => Known::Process {
                exited: Some(name),
                mark: mark.as_ref(),
            },
        }
    }
}

enum Message {
    Suspend(Sender<()>),
    Resume(Sender<()>),
    Restart(Sender<()>),
    Quit(Sender<()>),
}

pub fn pause_grace_seconds(setup: &WorkerSetup) -> u64 {
    setup.durations.stop_grace.as_secs().max(1) * 2
}

fn tidy(message: &str) -> String {
    let single: String = redact(message)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    single.chars().take(MAX_MESSAGE).collect()
}

fn read_tick(setup: &WorkerSetup) -> Option<TickView> {
    let text = fs::read_to_string(setup.paths.tick_result()).ok()?;
    let value: Value = serde_json::from_str(&text).ok()?;
    let status = match value.get("status")?.as_str()? {
        "ok" => TickStatus::Ok,
        "refused" => TickStatus::Refused,
        "error" => TickStatus::Error,
        _ => return None,
    };
    Some(TickView {
        status,
        message: tidy(value.get("message")?.as_str()?),
    })
}

fn configured_url(setup: &WorkerSetup) -> Option<String> {
    let text = fs::read_to_string(setup.paths.server_file()).ok()?;
    let value: Value = serde_json::from_str(&text).ok()?;
    value.get("url")?.as_str().map(str::to_string)
}

fn child_spec(
    setup: &WorkerSetup,
    name: &str,
    command: &Command,
    env: &[(String, String)],
) -> ChildSpec {
    ChildSpec {
        name: format!("worker-{name}"),
        program: command.program.clone(),
        args: command.args.clone(),
        env: env.to_vec(),
        log: setup
            .app_paths
            .logs_dir()
            .join(format!("worker-{name}.log")),
        health_port: None,
    }
}

impl Dispatch {
    fn due(&self) -> bool {
        self.live.is_none() && Instant::now() >= self.next
    }

    fn advance(&mut self, setup: &WorkerSetup, started: bool) -> Option<TickView> {
        let now = Instant::now();
        if let Some(live) = &mut self.live {
            let finished = live.child.try_wait().ok().flatten();
            if let Some(status) = finished {
                self.live = None;
                orphans::remove_pid_file(&setup.run_dir, DISPATCH);
                return match read_tick(setup) {
                    Some(view) => Some(view),
                    None if status.code() == Some(self.lock_held_exit_code) => None,
                    None => Some(TickView {
                        status: TickStatus::Error,
                        message: format!("the dispatch tick exited with {status}"),
                    }),
                };
            }
            if live.started.elapsed() >= self.deadline {
                stop_child(
                    &mut live.child,
                    live.group,
                    setup.durations.stop_grace,
                    setup.durations.tick,
                );
                self.live = None;
                orphans::remove_pid_file(&setup.run_dir, DISPATCH);
                return Some(TickView {
                    status: TickStatus::Error,
                    message: "the dispatch tick passed its time limit".to_string(),
                });
            }
            return None;
        }
        if started && now >= self.next {
            self.next = now + self.every;
            let _ = fs::remove_file(setup.paths.tick_result());
            self.mark_before = Mark::read(&setup.app_paths.credentials_mark());
            match supervisor::spawn(&self.spec) {
                Ok(child) => {
                    let pid = child.id();
                    let group = group_of(pid).unwrap_or(pid as i32);
                    orphans::write_pid_file(&setup.run_dir, DISPATCH, pid, &self.spec.program);
                    self.live = Some(LiveTick {
                        child,
                        group,
                        started: now,
                    });
                }
                Err(error) => {
                    return Some(TickView {
                        status: TickStatus::Error,
                        message: format!("the dispatch tick could not start: {error}"),
                    });
                }
            }
        }
        None
    }

    fn signal(&self, signal: i32) {
        if let Some(live) = &self.live {
            let _ = signal_group(live.group, signal);
        }
    }

    fn exited(&self) -> bool {
        self.live
            .as_ref()
            .is_none_or(|live| !crate::process_group::group_is_alive(live.group))
    }

    fn stop(&mut self, setup: &WorkerSetup) {
        if let Some(mut live) = self.live.take() {
            stop_child(
                &mut live.child,
                live.group,
                setup.durations.stop_grace,
                setup.durations.tick,
            );
        }
        orphans::remove_pid_file(&setup.run_dir, DISPATCH);
    }
}

fn pause_runs(setup: &WorkerSetup, cli: &dyn WorkerCli, recipe: &Recipe) {
    if let Err(reason) = cli.pause_cards(recipe, pause_grace_seconds(setup)) {
        setup
            .log
            .error(&format!("pausing cards on quit failed: {reason}"));
    }
}

fn read_off_thread(setup: &Arc<WorkerSetup>, job: Job) -> Reading {
    let (send, answer) = mpsc::channel();
    let setup = Arc::clone(setup);
    thread::spawn(move || {
        if job == Job::First {
            (setup.move_credentials)();
            enrol::discard_stale_pending(setup.store.as_ref(), &setup.service, &setup.log);
        }
        let _ = send.send(
            read_pair(setup.store.as_ref(), &setup.service, false).map(|pair| pair.is_some()),
        );
    });
    Reading {
        job,
        since: Instant::now(),
        stale: false,
        answer,
    }
}

fn look_off_thread(setup: &Arc<WorkerSetup>) -> Receiver<Seen> {
    let (send, seen) = mpsc::channel();
    let setup = Arc::clone(setup);
    thread::spawn(move || {
        let _ = send.send((setup.unasked)());
    });
    seen
}

fn duration_text(elapsed: Duration) -> String {
    let seconds = elapsed.as_secs();
    let (hours, minutes) = (seconds / 3600, seconds % 3600 / 60);
    match (hours, minutes) {
        (0, 0) => format!("{seconds} s"),
        (0, _) => format!("{minutes} min"),
        _ => format!("{hours} h {minutes} min"),
    }
}

struct Engine {
    setup: Arc<WorkerSetup>,
    cli: Arc<dyn WorkerCli>,
    gate: Gate,
    notify: Notify,
    shared: Arc<Mutex<Published>>,
    mode: Mode,
    stopping: bool,
    reading: Option<Reading>,
    look: Option<Receiver<Seen>>,
    look_failing: bool,
    // Taken once a turn, so that what is published never says up and stopped at once.
    up: bool,
    pair: PairKnown,
    evidence: Option<Evidence>,
    down_since: Option<Instant>,
    stop: Option<(Stop, Instant)>,
    // Stopping the processes leaves the runs going, so a quit that follows still has to pause them.
    suspended: Option<Recipe>,
}

impl Engine {
    fn read_again(&mut self) {
        self.mode = Mode::Reading;
        if self.pair == PairKnown::Absent {
            self.pair = PairKnown::Unknown;
        }
        match &mut self.reading {
            Some(reading) => reading.stale = true,
            None => self.reading = Some(read_off_thread(&self.setup, Job::Read)),
        }
    }

    fn unreadable(&mut self, evidence: Evidence) {
        self.stop_active(false);
        let wait = if (self.setup.can_look)() {
            self.setup.durations.worker_retry
        } else {
            self.setup.durations.worker_ask_again
        };
        self.mode = Mode::Unreadable {
            next: Instant::now() + wait,
        };
        self.evidence = Some(evidence);
    }

    // `None` while the look is in flight.
    fn look(&mut self) -> Option<Seen> {
        if !(self.setup.can_look)() {
            return Some(Ok(()));
        }
        let Some(look) = &self.look else {
            self.look = Some(look_off_thread(&self.setup));
            return None;
        };
        let seen = match look.try_recv() {
            Ok(seen) => seen,
            Err(TryRecvError::Empty) => return None,
            Err(TryRecvError::Disconnected) => Err(LookFailure::NoAnswer(
                "the look at the Keychain failed".to_string(),
            )),
        };
        self.look = None;
        match &seen {
            Err(LookFailure::NoAnswer(error)) => {
                if !self.look_failing {
                    self.setup.log.error(&format!(
                        "the look at the Keychain got no answer: {}",
                        tidy(error)
                    ));
                }
                self.look_failing = true;
            }
            _ => self.look_failing = false,
        }
        Some(seen)
    }

    // Init and every process of the worker read the Keychain, so a start may raise a dialog.
    // A look that got no answer does not say one would, and holds nothing back.
    fn may_start(&mut self) -> bool {
        match self.look() {
            None => false,
            Some(Err(failure @ LookFailure::WouldAsk)) => {
                self.would_ask(&failure);
                false
            }
            Some(Ok(()) | Err(LookFailure::NoAnswer(_))) => true,
        }
    }

    fn would_ask(&mut self, failure: &LookFailure) {
        self.unreadable(Evidence::Refused(failure.to_string()));
    }

    // Only a look that says nothing would be asked ends the wait after a read or an exit.
    fn look_again(&mut self) {
        match self.look() {
            None => {}
            Some(Ok(())) => self.read_again(),
            Some(Err(failure @ LookFailure::WouldAsk)) => self.would_ask(&failure),
            Some(Err(LookFailure::NoAnswer(_))) => {
                self.mode = Mode::Unreadable {
                    next: Instant::now() + self.setup.durations.worker_retry,
                };
            }
        }
    }

    fn hear(&mut self) {
        let Some(reading) = &self.reading else {
            return;
        };
        let answer = match reading.answer.try_recv() {
            Ok(answer) => answer,
            Err(TryRecvError::Empty) => return,
            Err(TryRecvError::Disconnected) => {
                Err(CredentialError::new("the read of the pair failed"))
            }
        };
        let stale = reading.stale;
        self.reading = None;
        if stale {
            if matches!(self.mode, Mode::Reading) {
                self.read_again();
            }
            return;
        }
        match answer {
            Ok(found) => {
                if matches!(
                    self.evidence,
                    Some(Evidence::Refused(_) | Evidence::Unreadable(_))
                ) {
                    self.evidence = None;
                }
                (self.mode, self.pair) = if found {
                    (Mode::Pending, PairKnown::Present)
                } else {
                    self.suspended = None;
                    (Mode::NotConnected, PairKnown::Absent)
                };
            }
            Err(error) => {
                let text = tidy(&error.to_string());
                self.pair = PairKnown::Unreadable(text.clone());
                self.unreadable(if error.is_refused() {
                    Evidence::Refused(text)
                } else {
                    Evidence::Unreadable(text)
                });
            }
        }
    }

    fn prepare(&self) -> Result<Box<Active>, String> {
        let setup = &self.setup;
        let _ = fs::remove_file(setup.app_paths.credentials_mark());
        cli_wrapper::prepare_base(setup)?;
        let recipe = self.cli.recipe()?;
        let env = setup.env(&recipe.path_tail);
        cli_wrapper::install_wrapper(setup, &env)?;
        let url = setup.api_url.clone()?;
        if configured_url(setup).as_deref() != Some(url.as_str()) {
            setup.log.info("worker server URL differs, running init");
            self.cli.init(&recipe)?;
        }
        let _ = fs::remove_file(setup.paths.tick_result());
        let dispatch = Dispatch {
            spec: child_spec(setup, "dispatch", &recipe.dispatch.command, &env),
            every: recipe.dispatch.every,
            deadline: recipe.dispatch.limit + recipe.dispatch.grace,
            lock_held_exit_code: recipe.dispatch.lock_held_exit_code,
            next: Instant::now(),
            live: None,
            mark_before: None,
        };
        Ok(Box::new(Active {
            listen: supervisor::node(child_spec(setup, "listen", &recipe.listen, &env)),
            watch: supervisor::node(child_spec(setup, "watch", &recipe.watch, &env)),
            dispatch,
            last_tick: None,
            proven: false,
            retry_at: None,
            recipe,
        }))
    }

    fn advance(&mut self) {
        self.hear();
        let now = Instant::now();
        match self.mode {
            Mode::Unreadable { next } if now >= next && self.reading.is_none() => self.look_again(),
            Mode::Failed { retry_at } if now >= retry_at => self.mode = Mode::Pending,
            Mode::Pending if (self.gate)() => self.start_processes(),
            Mode::Pending => self.look = None,
            Mode::Active(_) => self.supervise(),
            _ => {}
        }
    }

    fn start_processes(&mut self) {
        if !self.may_start() {
            return;
        }
        match self.prepare() {
            Ok(active) => {
                self.evidence = None;
                self.suspended = None;
                self.mode = Mode::Active(active);
            }
            Err(message) => self.not_prepared(&message),
        }
    }

    fn not_prepared(&mut self, message: &str) {
        let init = Evidence::Exit {
            name: "init".to_string(),
            mark: Mark::read(&self.setup.app_paths.credentials_mark()),
        };
        if init.blames_keychain() {
            self.unreadable(init);
            return;
        }
        self.evidence = Some(Evidence::Setup(tidy(message)));
        self.mode = Mode::Failed {
            retry_at: Instant::now() + self.setup.durations.worker_retry,
        };
    }

    fn supervise(&mut self) {
        let mark_file = self.setup.app_paths.credentials_mark();
        let Mode::Active(active) = &self.mode else {
            return;
        };
        let due = active.listen.starts_now()
            || active.watch.starts_now()
            || (!active.listen.exited() && !active.watch.exited() && active.dispatch.due());
        // An answer kept for a later start would be old by then.
        if !due {
            self.look = None;
        }
        let cleared = due && self.may_start();
        let Mode::Active(active) = &mut self.mode else {
            return;
        };
        let flags = supervisor::Flags::default();
        if active.listen.gave_up() || active.watch.gave_up() {
            let due = *active
                .retry_at
                .get_or_insert_with(|| Instant::now() + self.setup.durations.worker_retry);
            if Instant::now() >= due {
                active.retry_at = None;
                active.listen.retry();
                active.watch.retry();
            }
        }
        let mut blamed = None;
        for node in [&mut active.listen, &mut active.watch] {
            if node.starts_now() {
                if !cleared {
                    continue;
                }
                let _ = fs::remove_file(&mark_file);
            }
            let before = node.crashes();
            supervisor::advance_node(
                node,
                true,
                &self.setup.durations,
                &self.setup.run_dir,
                &self.setup.log,
                &flags,
            );
            if node.crashes() > before {
                let exit = Evidence::Exit {
                    name: node.spec.name.clone(),
                    mark: Mark::read(&mark_file),
                };
                active.proven = false;
                if exit.blames_keychain() {
                    blamed = Some(exit);
                    break;
                }
                self.evidence = Some(exit);
            }
        }
        if let Some(exit) = blamed {
            self.unreadable(exit);
            return;
        }
        let started = cleared && !active.listen.exited() && !active.watch.exited();
        if let Some(view) = active.dispatch.advance(&self.setup, started) {
            if view.status == TickStatus::Error {
                let mark = Mark::read(&mark_file);
                // No tick removes the shared mark, so only one written since it started is its own.
                let own = mark != active.dispatch.mark_before;
                let exit = Evidence::Exit {
                    name: DISPATCH.to_string(),
                    mark,
                };
                if own && exit.blames_keychain() {
                    self.unreadable(exit);
                    return;
                }
            }
            active.proven = view.status != TickStatus::Error
                && active.listen.crashes() == 0
                && active.watch.crashes() == 0;
            active.last_tick = Some(view);
        }
    }

    fn is_up(&self) -> bool {
        let Mode::Active(active) = &self.mode else {
            return false;
        };
        match (active.listen.lived(), active.watch.lived()) {
            (Some(listen), Some(watch)) => {
                active.proven || listen.min(watch) >= self.setup.durations.worker_settled
            }
            _ => false,
        }
    }

    fn restarts_spent(&self) -> bool {
        let Mode::Active(active) = &self.mode else {
            return false;
        };
        let quick = self.setup.durations.restart_delays.len() as u32;
        active.listen.crashes() > quick || active.watch.crashes() > quick
    }

    fn judge(&mut self) {
        self.up = self.is_up();
        if matches!(self.mode, Mode::Suspended | Mode::NotConnected) {
            self.down_since = None;
            self.stop = None;
            return;
        }
        if self.up {
            self.down_since = None;
            self.evidence = None;
            if let Mode::Active(active) = &mut self.mode {
                active.listen.forget_crashes();
                active.watch.forget_crashes();
            }
            if let Some((_, since)) = self.stop.take() {
                self.setup.log.info(&format!(
                    "worker is up again after {}",
                    duration_text(since.elapsed())
                ));
            }
            return;
        }
        // The API row already alerts, so the time runs only while the API is healthy.
        if !(self.gate)() {
            self.down_since = None;
            return;
        }
        let down = *self.down_since.get_or_insert_with(Instant::now);
        let deadline = self.setup.durations.worker_deadline;
        if self.stop.is_none() && down.elapsed() < deadline && !self.restarts_spent() {
            return;
        }
        // A read that has just started says nothing about a stop already explained.
        let dialog = matches!(self.mode, Mode::Reading)
            && self
                .reading
                .as_ref()
                .is_some_and(|reading| self.stop.is_none() || reading.since.elapsed() >= deadline);
        let mark;
        let known = if dialog {
            Some(Known::Reading)
        } else if let Some(evidence) = &self.evidence {
            Some(evidence.known())
        } else if self.stop.is_none() {
            mark = Mark::read(&self.setup.app_paths.credentials_mark());
            Some(Known::Process {
                exited: None,
                mark: mark.as_ref(),
            })
        } else {
            None
        };
        let Some(known) = known else {
            return;
        };
        let went_down = SystemTime::now().checked_sub(down.elapsed());
        let since = match &self.stop {
            Some((stop, _)) => stop.since.clone(),
            None => timestamp::format(went_down.unwrap_or_else(SystemTime::now)),
        };
        let mut stop = worker_stop::stop(known, &since);
        stop.detail = tidy(&stop.detail);
        match &mut self.stop {
            Some((current, _)) => *current = stop,
            None => {
                self.setup.log.error(&format!(
                    "worker stopped ({}): {}",
                    stop.reason.name(),
                    stop.detail
                ));
                self.stop = Some((stop, down));
            }
        }
    }

    fn stop_active(&mut self, pause: bool) {
        self.look = None;
        self.up = false;
        let Mode::Active(active) = &mut self.mode else {
            return;
        };
        if !pause {
            self.suspended = Some(active.recipe.clone());
        }
        let setup = &self.setup;
        active.listen.signal(libc::SIGTERM);
        active.watch.signal(libc::SIGTERM);
        active.dispatch.signal(libc::SIGTERM);
        let started = Instant::now();
        while !(active.listen.exited() && active.watch.exited() && active.dispatch.exited())
            && started.elapsed() < setup.durations.stop_grace
        {
            sleep(setup.durations.tick.min(Duration::from_millis(20)));
        }
        if pause {
            pause_runs(setup, self.cli.as_ref(), &active.recipe);
        }
        for node in [&mut active.listen, &mut active.watch] {
            supervisor::stop_node(node, &setup.durations, &setup.run_dir, &setup.log);
        }
        active.dispatch.stop(setup);
    }

    fn row(&self) -> Row {
        let retries = self.setup.durations.restart_delays.len() as u32;
        let starting = || Row::new(RowState::Starting, "Starting");
        match (&self.mode, &self.stop) {
            (Mode::Suspended, _) if self.stopping => Row::new(RowState::Stopped, "Stopped"),
            (Mode::Active(_), _) if self.stopping => Row::new(RowState::Stopping, "Stopping"),
            (_, Some((stop, _))) if !self.stopping => {
                Row::new(RowState::Failed, stop.reason.row_text())
            }
            (Mode::NotConnected, _) => Row::new(RowState::Off, NOT_CONNECTED),
            (Mode::Active(active), _) => {
                let restarting = [&active.listen, &active.watch]
                    .into_iter()
                    .find(|node| node.waiting());
                match (restarting, &active.last_tick) {
                    (Some(node), _) => supervisor::row(node, retries, false),
                    (None, Some(view)) => match view.status {
                        TickStatus::Ok => Row::new(RowState::Running, "ok"),
                        TickStatus::Refused => Row::new(
                            RowState::Failed,
                            format!("refused \u{2014} {}", view.message),
                        ),
                        TickStatus::Error => {
                            Row::new(RowState::Failed, format!("error \u{2014} {}", view.message))
                        }
                    },
                    (None, None) => starting(),
                }
            }
            _ => starting(),
        }
    }

    fn snapshot(&self) -> Published {
        let stop = self
            .stop
            .as_ref()
            .filter(|_| !self.stopping)
            .map(|(stop, _)| stop.clone());
        Published {
            row: self.row(),
            gave_up: stop.is_some() && self.restarts_spent(),
            up: !self.stopping && self.up,
            stop,
            pair: self.pair.clone(),
            first_read_open: self
                .reading
                .as_ref()
                .is_some_and(|reading| reading.job == Job::First),
        }
    }

    fn publish(&self) {
        let next = self.snapshot();
        let mut current = self.shared.lock().unwrap();
        if *current != next {
            *current = next;
            drop(current);
            (self.notify)();
        }
    }

    fn run(mut self, inbox: Receiver<Message>) {
        self.publish();
        loop {
            match inbox.recv_timeout(self.setup.durations.tick) {
                Ok(Message::Suspend(reply)) => {
                    self.stop_active(false);
                    if let Some(reading) = &mut self.reading {
                        reading.stale = true;
                    }
                    self.mode = Mode::Suspended;
                    self.judge();
                    self.publish();
                    let _ = reply.send(());
                }
                Ok(Message::Resume(reply)) => {
                    self.stop_active(false);
                    self.read_again();
                    self.publish();
                    let _ = reply.send(());
                }
                Ok(Message::Restart(reply)) => {
                    self.setup.log.info("restart-worker requested");
                    self.stop_active(false);
                    self.read_again();
                    self.publish();
                    let _ = reply.send(());
                }
                Ok(Message::Quit(reply)) => {
                    self.stopping = true;
                    self.publish();
                    let was_active = matches!(self.mode, Mode::Active(_));
                    self.stop_active(true);
                    if let Some(recipe) = self.suspended.take().filter(|_| !was_active) {
                        pause_runs(&self.setup, self.cli.as_ref(), &recipe);
                    }
                    if was_active {
                        self.mode = Mode::Suspended;
                    }
                    self.publish();
                    let _ = reply.send(());
                    break;
                }
                Err(RecvTimeoutError::Disconnected) => {
                    self.stop_active(false);
                    break;
                }
                Err(RecvTimeoutError::Timeout) => {}
            }
            if !self.setup.quitting.requested() {
                self.advance();
                self.judge();
            }
            self.publish();
        }
    }
}

pub struct Worker {
    commands: Sender<Message>,
    shared: Arc<Mutex<Published>>,
    thread: Option<JoinHandle<()>>,
    setup: Arc<WorkerSetup>,
    cli: Arc<dyn WorkerCli>,
}

impl Worker {
    pub fn start(
        setup: Arc<WorkerSetup>,
        cli: Arc<dyn WorkerCli>,
        gate: Gate,
        notify: Notify,
    ) -> Worker {
        let shared = Arc::new(Mutex::new(Published {
            row: Row::new(RowState::Starting, "Starting"),
            gave_up: false,
            up: false,
            stop: None,
            pair: PairKnown::Unknown,
            first_read_open: true,
        }));
        let (commands, inbox) = mpsc::channel();
        setup.quitting.reset();
        let engine_setup = Arc::clone(&setup);
        let engine_cli = Arc::clone(&cli);
        let engine_shared = Arc::clone(&shared);
        let thread = thread::spawn(move || {
            let engine = Engine {
                reading: Some(read_off_thread(&engine_setup, Job::First)),
                setup: engine_setup,
                cli: engine_cli,
                gate,
                notify,
                shared: engine_shared,
                mode: Mode::Reading,
                stopping: false,
                look: None,
                look_failing: false,
                up: false,
                pair: PairKnown::Unknown,
                evidence: None,
                down_since: None,
                stop: None,
                suspended: None,
            };
            engine.run(inbox)
        });
        Worker {
            commands,
            shared,
            thread: Some(thread),
            setup,
            cli,
        }
    }

    pub fn setup(&self) -> &Arc<WorkerSetup> {
        &self.setup
    }

    pub fn cli(&self) -> &Arc<dyn WorkerCli> {
        &self.cli
    }

    pub fn row(&self) -> Row {
        self.shared.lock().unwrap().row.clone()
    }

    pub fn pair(&self) -> PairKnown {
        self.shared.lock().unwrap().pair.clone()
    }

    pub fn first_read_open(&self) -> bool {
        self.shared.lock().unwrap().first_read_open
    }

    pub fn merge(&self, mut status: Status) -> Status {
        let published = self.shared.lock().unwrap().clone();
        status.worker = published.row;
        status.gave_up.worker = published.gave_up;
        status.worker_up = published.up;
        status.worker_stop = published.stop;
        status.pair_unknown = published.pair == PairKnown::Unknown;
        status
    }

    fn ask(&self, message: impl FnOnce(Sender<()>) -> Message) {
        let (reply, answer) = mpsc::channel();
        if self.commands.send(message(reply)).is_ok() {
            let _ = answer.recv();
        }
    }

    pub fn suspend(&self) {
        self.ask(Message::Suspend);
    }

    pub fn resume(&self) {
        self.ask(Message::Resume);
    }

    pub fn restart(&self) {
        self.ask(Message::Restart);
    }

    pub fn shutdown(&mut self) {
        let Some(thread) = self.thread.take() else {
            return;
        };
        self.setup.quitting.request();
        self.ask(Message::Quit);
        let _ = thread.join();
    }

    pub fn lifecycle(&self) -> WorkerLifecycle<'_> {
        WorkerLifecycle { worker: self }
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        self.shutdown();
    }
}

pub struct WorkerLifecycle<'a> {
    worker: &'a Worker,
}

impl Lifecycle for WorkerLifecycle<'_> {
    fn stop(&self) -> Result<(), String> {
        self.worker.suspend();
        Ok(())
    }

    fn start(&self) -> Result<(), String> {
        self.worker.resume();
        Ok(())
    }
}
