mod common;

use std::any::Any;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::sleep;
use std::time::{Duration, Instant};

use common::worker::eventually;
use rumo_server_core::lock::InstanceLock;
use rumo_server_core::log_file::{AppLog, LogFile};
use rumo_server_core::paths::AppPaths;
use rumo_server_core::updates::apply::{APP_MANAGEMENT, NOTED};
use rumo_server_core::updates::command::describe;
use rumo_server_core::updates::desk::{Desk, Folders, Place, Request, Surroundings, Timings};
use rumo_server_core::updates::document::Fields;
use rumo_server_core::updates::idle::Hold;
use rumo_server_core::updates::journal::{
    By, Job, JobResult, Journal, Kind, Left, Restart, Step, Swap, TaskState, Verdict, WENT_BACK,
    When,
};
use rumo_server_core::updates::releases::{NewerWeb, Trust};
use rumo_server_core::updates::staging::{Manifest, Staged};
use rumo_server_core::worker_stop::{Reason, Stop};
use serde_json::{Value, json};
use tempfile::TempDir;

const OLD: &str = "0.0.5";
const NEW: &str = "0.0.6";
const HOLD: Duration = Duration::from_millis(200);

struct Fake {
    paths: AppPaths,
    calls: Mutex<Vec<String>>,
    busy: AtomicBool,
    keychain: Mutex<Result<(), String>>,
    free: Mutex<u64>,
    newest: Mutex<Result<Option<String>, String>>,
    launch: Mutex<Result<(), String>>,
    staging_blocked: AtomicBool,
    download: Mutex<Result<(), String>>,
    stages: AtomicUsize,
    failures: Mutex<Vec<String>>,
    run_at_suspend: Mutex<Option<String>>,
    tasks: Mutex<HashMap<String, String>>,
    notes: Mutex<HashMap<String, Value>>,
    slots: AtomicUsize,
    reply: Mutex<Result<(), String>>,
    down: AtomicBool,
    stop: Mutex<Option<Stop>>,
    newer_web: Mutex<Option<NewerWeb>>,
    asks: AtomicBool,
}

fn page(folder: &Path, version: &str, contract: &str) {
    fs::create_dir_all(folder.join("assets")).unwrap();
    fs::write(folder.join("index.html"), version).unwrap();
    fs::write(folder.join(format!("assets/{version}.js")), version).unwrap();
    let stamp = json!({ "version": version, "contract": 1, "contractVersion": contract });
    fs::write(folder.join("version.json"), stamp.to_string()).unwrap();
}

impl Fake {
    fn call(&self, name: impl Into<String>) {
        self.calls.lock().unwrap().push(name.into());
    }

    fn calls(&self) -> Vec<String> {
        self.calls.lock().unwrap().clone()
    }

    fn count(&self, name: &str) -> usize {
        self.calls().iter().filter(|call| *call == name).count()
    }

    fn run_dir(&self) -> PathBuf {
        self.paths.root().join("worker/run")
    }

    fn start_run(&self, task: &str) {
        fs::create_dir_all(self.run_dir()).unwrap();
        fs::write(self.run_dir().join(format!("{task}.lane")), "{}").unwrap();
    }

    fn end_process(&self, task: &str) {
        fs::remove_file(self.run_dir().join(format!("{task}.pid"))).unwrap();
        self.end_run(task);
    }

    fn end_run(&self, task: &str) {
        fs::remove_file(self.run_dir().join(format!("{task}.lane"))).unwrap();
    }

    // This process stands in for the one of the run.
    fn run_has_a_process(&self, task: &str) {
        self.start_run(task);
        let pid = std::process::id().to_string();
        fs::write(self.run_dir().join(format!("{task}.pid")), pid).unwrap();
    }

    fn stop_worker(&self) {
        *self.stop.lock().unwrap() = Some(Stop {
            reason: Reason::Keychain,
            refused: false,
            detail: "macOS has not answered".to_string(),
            since: "2026-12-29T10:00:00.000Z".to_string(),
        });
    }

    fn worker_comes_up(&self) {
        *self.stop.lock().unwrap() = None;
        self.down.store(false, Ordering::SeqCst);
    }

    fn task_is(&self, task: &str, status: &str) {
        self.tasks
            .lock()
            .unwrap()
            .insert(task.to_string(), status.to_string());
    }

    fn task_ran(&self, task: &str, notes: &[(&str, &str)]) {
        self.task_is(task, "needs-me");
        let notes: Vec<Value> = [("server", "Moved from todo to running.")]
            .iter()
            .chain(notes)
            .map(|(author, text)| json!({ "author": author, "kind": "event", "text": text }))
            .collect();
        self.notes
            .lock()
            .unwrap()
            .insert(task.to_string(), notes.into());
    }
}

struct Held(Arc<Fake>);

impl Drop for Held {
    fn drop(&mut self) {
        self.0.call("release");
    }
}

struct Around(Arc<Fake>);

impl Surroundings for Around {
    fn hold_actions(&self) -> Option<Box<dyn Any + Send>> {
        (!self.0.busy.load(Ordering::SeqCst))
            .then(|| Box::new(Held(Arc::clone(&self.0))) as Box<dyn Any + Send>)
    }

    fn worker_running(&self) -> bool {
        true
    }

    fn worker_up(&self) -> bool {
        self.0.stop.lock().unwrap().is_none() && !self.0.down.load(Ordering::SeqCst)
    }

    fn worker_stop(&self) -> Option<Stop> {
        self.0.stop.lock().unwrap().clone()
    }

    fn suspend_worker(&self) {
        self.0.call("suspend");
        if let Some(task) = self.0.run_at_suspend.lock().unwrap().take() {
            self.0.start_run(&task);
        }
    }

    fn resume_worker(&self) {
        self.0.call("resume");
    }

    fn keychain_ready(&self) -> Result<(), String> {
        self.0.keychain.lock().unwrap().clone()
    }

    fn free_space(&self, _: &Path) -> Option<u64> {
        Some(*self.0.free.lock().unwrap())
    }

    fn trust(&self) -> Trust {
        Trust::Checksum
    }

    fn newest(&self, _: &str, _: &AtomicBool) -> Result<Option<String>, String> {
        self.0.newest.lock().unwrap().clone()
    }

    fn stage(&self, version: &str, into: &Path, cancel: &AtomicBool) -> Result<Staged, String> {
        self.0.stages.fetch_add(1, Ordering::SeqCst);
        while self.0.staging_blocked.load(Ordering::SeqCst) {
            if cancel.load(Ordering::SeqCst) {
                self.0.call("download cancelled");
                return Err("cancelled".to_string());
            }
            sleep(Duration::from_millis(5));
        }
        self.0.download.lock().unwrap().clone()?;
        Ok(Staged {
            app: into.join(version).join("Rumo Server.app"),
            version: version.to_string(),
            manifest: Manifest {
                needs_keychain: self.0.asks.load(Ordering::SeqCst),
                ..Manifest::default()
            },
        })
    }

    fn newer_web(&self, _: &str, _: &str, _: &AtomicBool) -> Result<Option<NewerWeb>, String> {
        Ok(self.0.newer_web.lock().unwrap().clone())
    }

    fn stage_web(&self, version: &str, into: &Path, cancel: &AtomicBool) -> Result<(), String> {
        while self.0.staging_blocked.load(Ordering::SeqCst) {
            if cancel.load(Ordering::SeqCst) {
                return Err("cancelled".to_string());
            }
            sleep(Duration::from_millis(5));
        }
        self.0.download.lock().unwrap().clone()?;
        page(into, version, version);
        Ok(())
    }

    fn launch_updater(&self) -> Result<(), String> {
        let journal = Journal::load(&self.0.paths.update_journal(), &log(&self.0.paths));
        let job = journal.job.unwrap();
        self.0
            .call(format!("launch {:?} {}", job.step, job.tasks.join(",")));
        self.0.launch.lock().unwrap().clone()
    }

    fn quit(&self) {
        self.0.call("quit");
    }

    fn failed(&self, reason: &str) {
        self.0.failures.lock().unwrap().push(reason.to_string());
    }

    fn show_task(&self, id: &str, _: &AtomicBool) -> Result<String, String> {
        let status = self.0.tasks.lock().unwrap().get(id).cloned();
        let notes = self.0.notes.lock().unwrap().get(id).cloned();
        status
            .map(|status| {
                json!({ "task": { "status": status, "closed": false }, "notes": notes }).to_string()
            })
            .ok_or_else(|| "no answer".to_string())
    }

    fn reply_to_task(&self, id: &str, _: &AtomicBool) -> Result<(), String> {
        self.0.call(format!("continua {id}"));
        self.0.reply.lock().unwrap().clone()
    }

    fn slots(&self, _: &AtomicBool) -> usize {
        self.0.slots.load(Ordering::SeqCst)
    }
}

fn log(paths: &AppPaths) -> AppLog {
    AppLog::new(LogFile::new(paths.app_log()))
}

struct Bed {
    dir: TempDir,
    fake: Arc<Fake>,
    app: PathBuf,
}

impl Bed {
    fn new() -> Bed {
        let dir = tempfile::tempdir().unwrap();
        let paths = AppPaths::new(&dir.path().join("root"));
        let app = dir.path().join("Applications/Rumo Server.app");
        fs::create_dir_all(&app).unwrap();
        fs::write(app.join("binary"), vec![0; 1000]).unwrap();
        fs::create_dir_all(paths.root().join("data")).unwrap();
        fs::write(paths.root().join("data/db"), vec![0; 500]).unwrap();
        let fake = Arc::new(Fake {
            paths,
            calls: Mutex::default(),
            busy: AtomicBool::new(false),
            keychain: Mutex::new(Ok(())),
            free: Mutex::new(u64::MAX),
            newest: Mutex::new(Ok(Some(NEW.to_string()))),
            launch: Mutex::new(Ok(())),
            staging_blocked: AtomicBool::new(false),
            download: Mutex::new(Ok(())),
            stages: AtomicUsize::new(0),
            failures: Mutex::default(),
            run_at_suspend: Mutex::new(None),
            tasks: Mutex::default(),
            notes: Mutex::default(),
            slots: AtomicUsize::new(3),
            reply: Mutex::new(Ok(())),
            down: AtomicBool::new(false),
            stop: Mutex::default(),
            newer_web: Mutex::default(),
            asks: AtomicBool::new(false),
        });
        page(&dir.path().join("bundled"), OLD, NEW);
        Bed { dir, fake, app }
    }

    fn place(&self, installed: &str) -> Place {
        let paths = self.fake.paths.clone();
        let ms = Duration::from_millis;
        Place {
            app: Some(self.app.clone()),
            installed: installed.to_string(),
            bundled_web: self.dir.path().join("bundled"),
            folders: Ok(Folders {
                data: paths.root().join("data"),
                backups: paths.root().join("backups"),
            }),
            log: log(&paths),
            timings: Timings {
                first_check: Duration::from_secs(3600),
                check_gap: Duration::ZERO,
                poll: ms(10),
                hold: HOLD,
                look: ms(20),
                wait: ms(200),
                nudge: ms(200),
                follow: Duration::from_secs(10),
                tick: ms(5),
                ..Timings::production()
            },
            paths,
        }
    }

    fn desk_at(&self, installed: &str) -> Desk {
        Desk::start(
            self.place(installed),
            Arc::new(Around(Arc::clone(&self.fake))),
        )
    }

    // For a task that only what the test does may settle.
    fn desk_that_keeps_waiting(&self) -> Desk {
        let mut place = self.place(NEW);
        place.timings.nudge = Duration::from_secs(60);
        place.timings.follow = Duration::from_secs(60);
        Desk::start(place, Arc::new(Around(Arc::clone(&self.fake))))
    }

    fn desk(&self) -> Desk {
        let desk = self.desk_at(OLD);
        desk.ask(Request::Check).unwrap();
        wait_for(&desk, "the check", |state| state["latest"]["server"] == NEW);
        desk
    }

    fn journal(&self) -> Journal {
        Journal::load(&self.fake.paths.update_journal(), &log(&self.fake.paths))
    }

    fn write(&self, journal: &Journal) {
        journal.save(&self.fake.paths.update_journal()).unwrap();
    }
}

fn wait_for(desk: &Desk, what: &str, mut done: impl FnMut(&Value) -> bool) -> Value {
    assert!(
        eventually(10, || done(&desk.state())),
        "timed out waiting for {what}: {}",
        desk.state()
    );
    desk.state()
}

fn step(state: &Value) -> &str {
    state["job"]["step"].as_str().unwrap_or("")
}

fn until_called(bed: &Bed, call: &str) {
    assert!(
        eventually(10, || bed.fake.count(call) > 0),
        "{call} not called: {:?}",
        bed.fake.calls()
    );
}

fn job(step: Step, when: When, by: By, tasks: &[&str]) -> Job {
    Job {
        kind: Kind::Server,
        when,
        by,
        queued_at: "2026-12-29T10:00:00.000Z".to_string(),
        step,
        from: OLD.to_string(),
        to: NEW.to_string(),
        tasks: tasks.iter().map(|task| task.to_string()).collect(),
        swap: Some(Swap::default()),
        extra: Fields::new(),
    }
}

#[test]
fn server_app_150_an_idle_update_waits_for_the_run_and_then_for_the_hold_before_it_stops() {
    let bed = Bed::new();
    bed.fake.start_run("t1");
    let desk = bed.desk();
    desk.ask(Request::Start(When::Idle)).unwrap();
    let state = wait_for(&desk, "the download", |state| step(state) == "waiting");
    assert_eq!(state["job"]["waitingFor"], json!(["t1"]));
    sleep(HOLD * 2);
    assert_eq!(bed.fake.count("suspend"), 0);

    let ended = Instant::now();
    bed.fake.end_run("t1");
    until_called(&bed, "quit");
    assert!(ended.elapsed() >= HOLD);
    assert_eq!(
        bed.fake.calls(),
        ["suspend", "launch Stopping ", "quit"],
        "the actions stay held until the app is gone"
    );
}

#[test]
fn server_app_150_a_run_between_two_others_starts_the_hold_again() {
    let start = Instant::now();
    let at = |seconds| start + Duration::from_secs(seconds);
    let needed = Duration::from_secs(15);
    let mut hold = Hold::default();

    assert!(!hold.observe(true, at(0), needed));
    assert!(!hold.observe(true, at(14), needed));
    assert!(!hold.observe(false, at(15), needed));
    assert!(!hold.observe(true, at(16), needed));
    assert!(!hold.observe(true, at(30), needed));
    assert!(hold.observe(true, at(31), needed));
}

#[test]
fn server_app_150_a_run_that_appears_while_the_worker_suspends_is_not_cut() {
    let bed = Bed::new();
    *bed.fake.run_at_suspend.lock().unwrap() = Some("late".to_string());
    let desk = bed.desk();

    desk.ask(Request::Start(When::Idle)).unwrap();

    until_called(&bed, "resume");
    let state = desk.state();
    assert_eq!(step(&state), "waiting");
    assert_eq!(state["job"]["waitingFor"], json!(["late"]));
    assert_eq!(bed.fake.calls(), ["suspend", "resume", "release"]);

    bed.fake.end_run("late");
    until_called(&bed, "quit");
}

#[test]
fn server_app_151_a_queued_update_is_cancelled_in_each_step_before_the_stop() {
    let bed = Bed::new();
    bed.fake.start_run("t1");
    let desk = bed.desk();

    bed.fake.staging_blocked.store(true, Ordering::SeqCst);
    desk.ask(Request::Start(When::Idle)).unwrap();
    wait_for(&desk, "the download", |state| step(state) == "downloading");
    let state = desk.ask(Request::Cancel).unwrap();
    assert_eq!(state["job"], Value::Null);
    until_called(&bed, "download cancelled");

    bed.fake.staging_blocked.store(false, Ordering::SeqCst);
    desk.ask(Request::Start(When::Idle)).unwrap();
    wait_for(&desk, "the wait", |state| step(state) == "waiting");
    desk.ask(Request::Cancel).unwrap();
    assert_eq!(bed.journal().job, None);
    assert_eq!(desk.state()["result"], Value::Null);
    assert_eq!(desk.ask(Request::Cancel).unwrap_err().code, "no-job");

    bed.fake.end_run("t1");
    sleep(HOLD * 3);
    assert_eq!(bed.fake.count("suspend"), 0);

    desk.ask(Request::Start(When::Now)).unwrap();
    until_called(&bed, "quit");
    assert_eq!(desk.ask(Request::Cancel).unwrap_err().code, "too-late");
    assert_eq!(
        desk.ask(Request::Start(When::Now)).unwrap_err().code,
        "job-running"
    );
}

#[test]
fn server_app_152_a_queue_survives_a_restart_and_takes_the_newest_version_there_is_then() {
    let bed = Bed::new();
    bed.fake.start_run("t1");
    let desk = bed.desk();
    desk.ask(Request::Start(When::Idle)).unwrap();
    let queued = wait_for(&desk, "the wait", |state| step(state) == "waiting");
    desk.stop();
    drop(desk);
    let left = bed
        .dir
        .path()
        .join("Applications/.rumo-server-update/0.0.6.partial");
    fs::create_dir_all(&left).unwrap();
    let downloads = bed.fake.paths.update_downloads();
    fs::create_dir_all(&downloads).unwrap();

    *bed.fake.newest.lock().unwrap() = Ok(Some("0.0.7".to_string()));
    let desk = bed.desk_at(OLD);

    let state = wait_for(&desk, "the new download", |state| {
        step(state) == "waiting" && state["job"]["to"] == "0.0.7"
    });
    assert_eq!(state["job"]["queuedAt"], queued["job"]["queuedAt"]);
    assert_eq!(state["job"]["when"], "idle");
    assert!(!left.exists());
    assert!(!downloads.exists());

    *bed.fake.newest.lock().unwrap() = Ok(Some("0.0.8".to_string()));
    desk.ask(Request::Check).unwrap();
    wait_for(&desk, "the newest", |state| {
        step(state) == "waiting" && state["job"]["to"] == "0.0.8"
    });
}

#[test]
fn server_app_153_two_starts_make_one_job_and_a_queued_one_can_become_now() {
    let bed = Bed::new();
    bed.fake.start_run("t1");
    let desk = Arc::new(bed.desk());

    let starts: Vec<_> = (0..2)
        .map(|_| {
            let desk = Arc::clone(&desk);
            std::thread::spawn(move || desk.ask(Request::Start(When::Idle)))
        })
        .collect();
    let outcomes: Vec<_> = starts
        .into_iter()
        .map(|start| start.join().unwrap())
        .collect();
    let refused: Vec<_> = outcomes
        .iter()
        .filter_map(|one| one.as_ref().err())
        .collect();
    assert_eq!(refused.len(), 1);
    assert_eq!(refused[0].code, "job-running");
    wait_for(&desk, "the wait", |state| step(state) == "waiting");

    let state = desk.ask(Request::Start(When::Now)).unwrap();
    assert_eq!(state["job"]["when"], "now");
    until_called(&bed, "quit");
    assert!(bed.fake.calls().contains(&"launch Stopping t1".to_string()));
    assert_eq!(bed.fake.stages.load(Ordering::SeqCst), 1);
}

#[test]
fn server_app_154_an_action_in_progress_holds_the_stop_back_until_it_ends() {
    let bed = Bed::new();
    bed.fake.busy.store(true, Ordering::SeqCst);
    bed.fake.start_run("t1");
    let desk = bed.desk();
    desk.ask(Request::Start(When::Now)).unwrap();
    wait_for(&desk, "the download", |state| step(state) == "waiting");
    sleep(HOLD);
    assert!(bed.fake.calls().is_empty());

    bed.fake.busy.store(false, Ordering::SeqCst);

    until_called(&bed, "quit");
    let journal = bed.journal().job.unwrap();
    assert_eq!(journal.step, Step::Stopping);
    let swap = journal.swap.unwrap();
    assert!(swap.worker_ran);
    assert_eq!(swap.app, bed.app);
    assert_eq!(swap.data_dir, bed.fake.paths.root().join("data"));
}

#[test]
fn server_app_155_each_check_before_the_stop_fails_the_job_with_its_reason_and_stops_nothing() {
    type Break = fn(&Bed, &mut Place);
    let cases: [(&str, Break); 3] = [
        ("not enough free disk", |bed, _| {
            // The app once and the data once, less one byte.
            *bed.fake.free.lock().unwrap() = 1499;
        }),
        ("cannot be written", |bed, place| {
            place.app = Some(bed.dir.path().join("nowhere/Rumo Server.app"));
        }),
        ("temporary place", |bed, place| {
            let app = bed.dir.path().join("AppTranslocation/x/Rumo Server.app");
            fs::create_dir_all(&app).unwrap();
            place.app = Some(app);
        }),
    ];
    for (why, broken) in cases {
        let bed = Bed::new();
        let mut place = bed.place(OLD);
        broken(&bed, &mut place);
        bed.write(&Journal {
            job: Some(job(Step::Queued, When::Now, By::Owner, &[])),
            ..Journal::default()
        });

        let desk = Desk::start(place, Arc::new(Around(Arc::clone(&bed.fake))));

        let state = wait_for(&desk, why, |state| state["result"].is_object());
        assert_eq!(state["result"]["outcome"], "failed", "{why}");
        let reason = state["result"]["reason"].as_str().unwrap();
        assert!(reason.contains(why), "{why}: {reason}");
        assert_eq!(state["job"], Value::Null);
        assert_eq!(*bed.fake.failures.lock().unwrap(), [reason]);
        assert!(
            !bed.fake.calls().iter().any(|call| call != "release"),
            "{why}: {:?}",
            bed.fake.calls()
        );
    }
}

#[test]
fn server_app_155_an_update_the_owner_asked_for_does_not_stop_at_the_keychain() {
    let bed = Bed::new();
    *bed.fake.keychain.lock().unwrap() = Err("macOS would ask".to_string());
    let desk = bed.desk();
    assert_eq!(
        desk.state()["blocked"],
        json!({ "code": "keychain", "message": "macOS would ask", "stops": "auto" })
    );

    desk.ask(Request::Start(When::Now)).unwrap();

    until_called(&bed, "quit");
}

#[test]
fn server_app_156_an_updater_that_cannot_start_leaves_the_worker_running() {
    let bed = Bed::new();
    bed.fake.start_run("t1");
    *bed.fake.launch.lock().unwrap() = Err("the updater cannot be started".to_string());
    let desk = bed.desk();

    desk.ask(Request::Start(When::Now)).unwrap();

    let state = wait_for(&desk, "the result", |state| state["result"].is_object());
    assert_eq!(state["result"]["reason"], "the updater cannot be started");
    until_called(&bed, "resume");
    assert_eq!(bed.fake.count("quit"), 0);
    assert!(!bed.journal().result.unwrap().extra.contains_key(NOTED));
    assert_eq!(bed.fake.count("release"), 1);
    *bed.fake.launch.lock().unwrap() = Ok(());
    desk.ask(Request::Start(When::Now)).unwrap();
    until_called(&bed, "quit");
}

#[test]
fn server_app_157_a_noted_task_that_stays_in_todo_gets_continua_once_and_the_result_says_so() {
    let bed = Bed::new();
    for task in ["ran", "asked", "stuck", "slow"] {
        bed.fake.task_is(task, "todo");
    }
    bed.fake.task_is("ran", "running");
    bed.fake.run_has_a_process("ran");
    bed.fake.task_is("asked", "needs-me");
    bed.write(&Journal {
        job: Some(job(
            Step::Returning,
            When::Now,
            By::Owner,
            &["ran", "asked", "stuck", "slow"],
        )),
        ..Journal::default()
    });
    let desk = bed.desk_that_keeps_waiting();
    until_called(&bed, "continua stuck");
    until_called(&bed, "continua slow");
    assert_eq!(bed.journal().nudged.len(), 2);

    desk.stop();
    drop(desk);
    bed.fake.run_has_a_process("slow");
    bed.fake.task_is("slow", "running");
    let desk = bed.desk_at(NEW);

    let state = wait_for(&desk, "the result", |state| state["job"].is_null());
    assert_eq!(state["result"]["outcome"], "updated");
    assert_eq!(state["result"]["from"], OLD);
    assert_eq!(state["result"]["to"], NEW);
    assert_eq!(
        state["result"]["tasks"],
        json!([
            { "id": "ran", "state": "back", "continua": false, "reason": null },
            { "id": "asked", "state": "moved-on", "continua": false, "reason": null },
            { "id": "stuck", "state": "missing", "continua": true, "reason": NO_EFFECT },
            { "id": "slow", "state": "back", "continua": true, "reason": null },
        ])
    );
    let result = bed.journal().result.unwrap();
    assert_eq!(result.tasks[3].extra["continua"], true);
    assert!(!result.tasks[0].extra.contains_key("continua"));
    assert_eq!(bed.fake.count("continua stuck"), 1);
    assert_eq!(bed.fake.count("continua slow"), 1);
}

#[test]
fn server_app_157_a_task_in_line_because_the_machine_is_full_is_never_told_to_continue() {
    let bed = Bed::new();
    bed.fake.slots.store(1, Ordering::SeqCst);
    bed.fake.start_run("other");
    bed.fake.task_is("queued", "todo");
    bed.write(&Journal {
        job: Some(job(Step::Returning, When::Now, By::Owner, &["queued"])),
        ..Journal::default()
    });
    let desk = bed.desk_at(NEW);

    sleep(Duration::from_millis(600));
    assert_eq!(bed.fake.count("continua queued"), 0);
    assert_eq!(step(&desk.state()), "returning");
    assert_eq!(
        desk.ask(Request::Start(When::Now)).unwrap_err().code,
        "job-running"
    );

    bed.fake.run_has_a_process("queued");
    bed.fake.task_is("queued", "running");
    let state = wait_for(&desk, "the result", |state| state["job"].is_null());
    assert_eq!(state["result"]["tasks"][0]["state"], "back");
}

const NO_EFFECT: &str =
    "\"continua\" was sent and the task did not start again. Continue the task yourself";
const NO_PROCESS: &str =
    "the board says it is running, but this Mac has no process for it. Check the task on the board";

fn returning(tasks: &[&str]) -> Journal {
    Journal {
        job: Some(job(Step::Returning, When::Now, By::Owner, tasks)),
        ..Journal::default()
    }
}

fn result_tasks(desk: &Desk) -> Value {
    wait_for(desk, "the result", |state| state["job"].is_null())["result"]["tasks"].clone()
}

#[test]
fn server_app_171_a_task_the_board_says_runs_is_not_back_without_a_process_here() {
    let bed = Bed::new();
    bed.fake.task_is("t1", "running");
    bed.fake.start_run("t1");
    bed.write(&returning(&["t1"]));
    let desk = bed.desk_at(NEW);

    sleep(Duration::from_millis(300));
    assert_eq!(step(&desk.state()), "returning");
    assert_eq!(desk.state()["job"]["tasks"][0]["state"], Value::Null);

    bed.fake.task_is("t1", "needs-me");
    assert_eq!(result_tasks(&desk)[0]["state"], "moved-on");
    assert_eq!(bed.fake.count("continua t1"), 0);
}

#[test]
fn server_app_172_a_refused_continua_says_what_to_do_in_the_status_and_in_the_terminal() {
    let grant = "this machine (mac) may not act as you yet. Grant it in Settings \u{203a} Machines on the board (https://a-rather-long-name.example.com:8443/boards/everything), then run the command again.";
    for (answer, expected) in [
        (
            grant.to_string(),
            "this machine may not act as you yet. Grant it in Settings \u{203a} Machines on the board, then continue the task yourself"
                .to_string(),
        ),
        (
            "x".repeat(240),
            format!(
                "\"continua\" could not be sent ({}). Continue the task yourself",
                "x".repeat(120)
            ),
        ),
    ] {
        let bed = Bed::new();
        bed.fake.task_is("t1", "todo");
        *bed.fake.reply.lock().unwrap() = Err(answer);
        bed.write(&returning(&["t1"]));
        let desk = bed.desk_that_keeps_waiting();

        let tasks = result_tasks(&desk);

        assert!(expected.chars().count() <= 240, "{expected}");
        assert_eq!(
            tasks,
            json!([{ "id": "t1", "state": "missing", "continua": true, "reason": expected }])
        );
        assert_eq!(bed.journal().result.unwrap().tasks[0].extra["reason"], expected);
        let printed = describe(&desk.state());
        assert!(printed.contains(&"tasks: t1 (missing)".to_string()), "{printed:?}");
        assert!(printed.contains(&format!("  t1: {expected}")), "{printed:?}");
    }
}

#[test]
fn server_app_172_a_refused_continua_is_still_told_after_a_restart() {
    let bed = Bed::new();
    bed.fake.task_is("t1", "todo");
    bed.fake.task_is("other", "running");
    *bed.fake.reply.lock().unwrap() = Err("offline".to_string());
    bed.write(&returning(&["t1", "other"]));
    let desk = bed.desk_that_keeps_waiting();
    wait_for(&desk, "the refusal", |state| {
        state["job"]["tasks"][0]["reason"].is_string()
    });
    desk.stop();
    drop(desk);

    bed.fake.task_is("other", "done");
    let desk = bed.desk_at(NEW);

    assert_eq!(
        result_tasks(&desk)[0]["reason"],
        "\"continua\" could not be sent (offline). Continue the task yourself"
    );
}

#[test]
fn server_app_172_a_task_given_up_after_the_time_limit_says_what_was_last_seen() {
    let bed = Bed::new();
    bed.fake.slots.store(1, Ordering::SeqCst);
    bed.fake.run_has_a_process("elsewhere");
    bed.fake.task_is("in-line", "todo");
    bed.fake.task_is("stalled", "running");
    bed.write(&returning(&["in-line", "stalled", "unread"]));
    let mut place = bed.place(NEW);
    // Every task has to be looked at once before this runs out.
    place.timings.follow = Duration::from_secs(5);
    let started = Instant::now();
    let desk = Desk::start(place, Arc::new(Around(Arc::clone(&bed.fake))));

    let tasks = result_tasks(&desk);

    assert!(started.elapsed() >= Duration::from_secs(5));
    assert_eq!(
        tasks,
        json!([
            {
                "id": "in-line",
                "state": "missing",
                "continua": false,
                "reason": "it was not seen running within an hour of the restart. Check the task on the board",
            },
            { "id": "stalled", "state": "missing", "continua": false, "reason": NO_PROCESS },
            {
                "id": "unread",
                "state": "missing",
                "continua": false,
                "reason": "the task could not be read (no answer). Check it on the board",
            },
        ])
    );
}

#[test]
fn server_app_172_a_task_given_up_for_a_newer_update_says_so() {
    let bed = Bed::new();
    bed.fake.task_is("t1", "todo");
    bed.fake.slots.store(0, Ordering::SeqCst);
    bed.write(&Journal {
        result: Some(ended(Verdict::WentBack, json!({ NOTED: ["t1"] }))),
        ..Journal::default()
    });
    bed.fake.staging_blocked.store(true, Ordering::SeqCst);
    let desk = bed.desk();

    desk.ask(Request::Start(When::Now)).unwrap();

    let task = &bed.journal().result.unwrap().tasks[0];
    assert_eq!(task.state, TaskState::Missing);
    assert_eq!(
        task.extra["reason"],
        "another update was started before it was seen running again. Check the task on the board"
    );
}

const ENDED: (&str, &str) = ("server", "Moved from running to needs-me.");
const LOST: (&str, &str) = ("system", "The worker is no longer running.");
const FAILED: &str =
    "its run failed (The worker is no longer running). Check the task on the board";

fn all_over(bed: &Bed) -> [&'static str; 3] {
    bed.fake.task_ran("asked", &[ENDED]);
    bed.fake.task_ran("lost", &[ENDED, LOST]);
    bed.fake.task_ran(
        "moved",
        &[
            (
                "system",
                "rumo: paused because the machine shut down; it resumes later",
            ),
            ("server", "Moved from running to todo."),
            ("server", "Moved from todo to needs-me."),
        ],
    );
    ["asked", "lost", "moved"]
}

fn verdicts() -> Value {
    json!([
        { "id": "asked", "state": "back", "continua": false, "reason": null },
        { "id": "lost", "state": "missing", "continua": false, "reason": FAILED },
        { "id": "moved", "state": "moved-on", "continua": false, "reason": null },
    ])
}

fn told_to_continue(bed: &Bed) -> bool {
    let calls = bed.fake.calls();
    calls.iter().any(|call| call.starts_with("continua"))
}

#[test]
fn server_app_233_runs_over_before_the_first_look_of_a_restart_are_recorded_as_they_ended() {
    let bed = Bed::new();
    bed.write(&open_restart(&all_over(&bed)));
    let desk = bed.desk_at(NEW);

    let state = wait_for(&desk, "the end", |state| {
        state["restart"]["endedAt"].is_string()
    });

    assert_eq!(state["restart"]["tasks"], verdicts());
    let log = fs::read_to_string(bed.fake.paths.app_log()).unwrap();
    let said = format!("restart: back asked; moved on moved; missing lost ({FAILED})");
    assert!(log.contains(&said), "{log}");
    assert!(!told_to_continue(&bed));
}

#[test]
fn server_app_233_runs_over_before_the_first_look_of_an_update_are_recorded_as_they_ended() {
    let bed = Bed::new();
    bed.write(&returning(&all_over(&bed)));
    let desk = bed.desk_at(NEW);

    assert_eq!(result_tasks(&desk), verdicts());
    assert!(!told_to_continue(&bed));
}

#[test]
fn server_app_233_a_task_told_to_continue_that_then_failed_says_that_it_failed() {
    let bed = Bed::new();
    bed.fake.task_ran("lost", &[ENDED, LOST]);
    bed.write(&Journal {
        nudged: vec!["lost".to_string()],
        ..returning(&["lost"])
    });
    let desk = bed.desk_at(NEW);

    assert_eq!(
        result_tasks(&desk),
        json!([{ "id": "lost", "state": "missing", "continua": true, "reason": FAILED }])
    );
}

#[test]
fn server_app_173_a_download_that_fails_ends_the_update_with_its_reason_and_stops_nothing() {
    let bed = Bed::new();
    *bed.fake.download.lock().unwrap() = Err("the download stopped".to_string());
    let desk = bed.desk();

    desk.ask(Request::Start(When::Now)).unwrap();

    let state = wait_for(&desk, "the result", |state| state["result"].is_object());
    assert_eq!(state["result"]["outcome"], "failed");
    assert_eq!(state["result"]["reason"], "the download stopped");
    assert_eq!(state["job"], Value::Null);
    assert!(describe(&state).contains(&format!(
        "last update: {OLD} to {NEW}, failed: the download stopped"
    )));
    assert_eq!(bed.fake.calls(), Vec::<String>::new());
}

#[test]
fn server_app_175_an_updater_that_ended_while_the_new_app_is_starting_is_started_again() {
    let bed = Bed::new();
    bed.write(&Journal {
        job: Some(job(Step::Starting, When::Now, By::Owner, &[])),
        ..Journal::default()
    });
    fs::create_dir_all(bed.fake.paths.updater_lock().parent().unwrap()).unwrap();
    let running = InstanceLock::acquire(&bed.fake.paths.updater_lock()).unwrap();
    let desk = bed.desk_at(NEW);

    sleep(Duration::from_millis(200));
    assert_eq!(bed.fake.count("launch Starting "), 0);
    drop(running);

    until_called(&bed, "launch Starting ");
    sleep(Duration::from_millis(100));
    assert_eq!(bed.fake.count("launch Starting "), 1);
    assert_eq!(step(&desk.state()), "starting");
}

#[test]
fn server_app_175_an_updater_that_cannot_be_started_again_ends_the_update_with_its_reason() {
    let bed = Bed::new();
    bed.write(&Journal {
        job: Some(job(Step::Starting, When::Now, By::Owner, &[])),
        ..Journal::default()
    });
    *bed.fake.launch.lock().unwrap() = Err("the updater cannot be started".to_string());
    let desk = bed.desk_at(NEW);

    let state = wait_for(&desk, "the result", |state| state["result"].is_object());

    assert_eq!(state["result"]["outcome"], "failed");
    assert_eq!(state["result"]["reason"], "the updater cannot be started");
}

#[test]
fn server_app_177_a_damaged_preferences_file_is_not_read_again_at_every_tick() {
    let bed = Bed::new();
    let file = bed.fake.paths.update_preferences();
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    fs::write(&file, "{").unwrap();
    let desk = bed.desk_at(OLD);

    sleep(Duration::from_millis(200));
    desk.ask(Request::Status).unwrap();

    let log = fs::read_to_string(bed.fake.paths.app_log()).unwrap();
    assert_eq!(log.matches("is damaged").count(), 1, "{log}");
}

#[test]
fn server_app_158_while_the_updater_owns_the_journal_the_app_leaves_it_alone() {
    let bed = Bed::new();
    bed.write(&Journal {
        job: Some(job(Step::Starting, When::Now, By::Owner, &[])),
        ..Journal::default()
    });
    let file = bed.fake.paths.update_journal();
    let before = fs::read(&file).unwrap();
    let desk = bed.desk_at(NEW);

    assert_eq!(step(&desk.state()), "starting");
    for request in [Request::Cancel, Request::Start(When::Now), Request::Back] {
        assert!(desk.ask(request).is_err(), "{request:?}");
    }
    desk.ask(Request::Check).unwrap();
    sleep(Duration::from_millis(100));
    assert_eq!(fs::read(&file).unwrap(), before);

    let mut journal = bed.journal();
    journal.job.as_mut().unwrap().step = Step::Returning;
    bed.write(&journal);
    let state = wait_for(&desk, "the result", |state| state["result"].is_object());
    assert_eq!(state["result"]["outcome"], "updated");
}

#[test]
fn server_app_203_a_quit_while_the_updater_owns_the_journal_writes_nothing() {
    let bed = Bed::new();
    bed.write(&Journal {
        job: Some(job(Step::Starting, When::Now, By::Owner, &[])),
        ..Journal::default()
    });
    let file = bed.fake.paths.update_journal();
    let before = fs::read(&file).unwrap();
    let desk = bed.desk_at(NEW);
    bed.fake.start_run("t1");

    desk.stop();
    drop(desk);

    assert_eq!(fs::read(&file).unwrap(), before);
}

fn ended(outcome: Verdict, extra: Value) -> JobResult {
    JobResult {
        kind: Kind::Server,
        outcome,
        reason: Some("version 0.0.6 did not bring up the API".to_string()),
        from: OLD.to_string(),
        to: NEW.to_string(),
        started_at: "2026-12-29T10:00:00.000Z".to_string(),
        ended_at: rumo_server_core::timestamp::now(),
        tasks: Vec::new(),
        extra: extra.as_object().unwrap().clone(),
    }
}

#[test]
fn server_app_160_after_going_back_the_noted_tasks_are_looked_for_and_the_failure_is_shown() {
    let bed = Bed::new();
    bed.fake.task_is("t1", "running");
    bed.fake.run_has_a_process("t1");
    bed.write(&Journal {
        result: Some(ended(Verdict::WentBack, json!({ NOTED: ["t1"] }))),
        ..Journal::default()
    });

    let desk = bed.desk_at(OLD);

    let state = wait_for(&desk, "the tasks", |state| {
        state["result"]["tasks"] != json!([])
    });
    assert_eq!(
        state["result"]["tasks"],
        json!([{ "id": "t1", "state": "back", "continua": false, "reason": null }])
    );
    assert_eq!(state["result"]["outcome"], "went-back");
    assert!(!bed.journal().result.unwrap().extra.contains_key(NOTED));
    assert_eq!(
        *bed.fake.failures.lock().unwrap(),
        ["version 0.0.6 did not bring up the API"]
    );
}

#[test]
fn server_app_161_a_replacement_macos_refused_is_remembered_until_an_update_goes_through() {
    let bed = Bed::new();
    bed.write(&Journal {
        result: Some(ended(Verdict::Failed, json!({ "code": APP_MANAGEMENT }))),
        ..Journal::default()
    });
    let desk = bed.desk_at(OLD);
    assert_eq!(desk.state()["blocked"]["code"], APP_MANAGEMENT);
    assert_eq!(desk.state()["blocked"]["stops"], "auto");
    assert!(bed.journal().app_management);

    desk.stop();
    drop(desk);
    let mut journal = bed.journal();
    journal.result = Some(ended(Verdict::Failed, json!({})));
    bed.write(&journal);
    let desk = bed.desk();
    assert_eq!(desk.state()["blocked"]["code"], APP_MANAGEMENT);
    desk.ask(Request::Start(When::Now)).unwrap();
    until_called(&bed, "quit");

    desk.stop();
    drop(desk);
    let mut journal = bed.journal();
    journal.job.as_mut().unwrap().step = Step::Returning;
    bed.write(&journal);
    let desk = bed.desk_at(NEW);
    wait_for(&desk, "the result", |state| state["job"].is_null());
    assert_eq!(desk.state()["blocked"], Value::Null);
}

#[test]
fn server_app_162_a_going_back_by_hand_writes_its_result_here() {
    let bed = Bed::new();
    let mut back = job(Step::Returning, When::Now, By::Owner, &[]);
    back.from = NEW.to_string();
    back.to = OLD.to_string();
    back.swap = Some(Swap {
        back: true,
        ..Swap::default()
    });
    bed.write(&Journal {
        job: Some(back),
        ..Journal::default()
    });

    let desk = bed.desk_at(OLD);

    let state = wait_for(&desk, "the result", |state| state["job"].is_null());
    assert_eq!(state["result"]["outcome"], "updated");
    assert_eq!(state["result"]["back"], true);
    assert_eq!(state["result"]["to"], OLD);
    assert_eq!(desk.ask(Request::Back).unwrap_err().code, "cannot-go-back");
}

#[test]
fn server_app_163_nothing_newer_and_a_failed_check_are_told_apart() {
    let bed = Bed::new();
    let desk = bed.desk();
    let good = desk.state()["lastCheck"]["at"].clone();

    *bed.fake.newest.lock().unwrap() = Err("offline".to_string());
    desk.ask(Request::Check).unwrap();
    let state = wait_for(&desk, "the failed check", |state| {
        state["lastCheck"]["ok"] == false
    });
    assert_eq!(state["lastCheck"]["reason"], "offline");
    assert_eq!(state["lastCheck"]["goodAt"], good);
    assert_eq!(state["latest"]["server"], NEW);

    *bed.fake.newest.lock().unwrap() = Ok(None);
    desk.ask(Request::Check).unwrap();
    wait_for(&desk, "the empty check", |state| {
        state["lastCheck"]["ok"] == true
    });
    assert_eq!(
        desk.ask(Request::Start(When::Idle)).unwrap_err().code,
        "nothing-newer"
    );
}

fn restart(bed: &Bed) -> Restart {
    bed.journal().restart.expect("a restart record")
}

fn pending(restart: &Restart) -> Vec<String> {
    serde_json::from_value(restart.extra[NOTED].clone()).unwrap()
}

fn ended_restart(bed: &Bed) -> Restart {
    assert!(
        eventually(10, || bed
            .journal()
            .restart
            .is_some_and(|restart| restart.ended_at.is_some())),
        "the restart did not end: {:?}",
        bed.journal().restart
    );
    restart(bed)
}

fn open_restart(tasks: &[&str]) -> Journal {
    Journal {
        restart: Some(Restart {
            stopped_at: Some("2026-12-29T10:00:00.000Z".to_string()),
            from: NEW.to_string(),
            to: NEW.to_string(),
            extra: json!({ NOTED: tasks }).as_object().unwrap().clone(),
            ..Restart::default()
        }),
        ..Journal::default()
    }
}

#[test]
fn server_app_192_a_quit_notes_the_runs_and_the_next_start_keeps_the_note() {
    let bed = Bed::new();
    let desk = bed.desk_at(OLD);
    bed.fake.start_run("t1");
    bed.fake.start_run("t2");
    desk.stop();
    drop(desk);

    let noted = restart(&bed);
    assert!(noted.stopped_at.is_some());
    assert_eq!(noted.started_at, None);
    assert_eq!(pending(&noted), ["t1", "t2"]);
    assert_eq!(bed.journal().result, None);

    // The shutdown paused the runs, and the worker cannot start.
    bed.fake.end_run("t1");
    bed.fake.end_run("t2");
    bed.fake.stop_worker();
    let desk = bed.desk_at(NEW);

    let started = restart(&bed);
    assert_eq!(started.stopped_at, noted.stopped_at);
    assert!(started.started_at.is_some());
    assert_eq!((started.from.as_str(), started.to.as_str()), (OLD, NEW));
    assert_eq!(desk.state()["openTasks"], json!(["t1", "t2"]));
}

#[test]
fn server_app_192_runs_left_by_an_app_that_did_not_stop_cleanly_are_noted_at_start() {
    let bed = Bed::new();
    bed.fake.stop_worker();
    bed.fake.start_run("t1");

    let _desk = bed.desk_at(NEW);

    let noted = restart(&bed);
    assert_eq!(noted.stopped_at, None);
    assert!(noted.started_at.is_some());
    assert_eq!(pending(&noted), ["t1"]);
}

#[test]
fn server_app_192_a_second_stop_keeps_the_open_tasks_and_adds_the_new_ones() {
    let bed = Bed::new();
    bed.fake.task_is("back", "running");
    bed.fake.run_has_a_process("back");
    bed.fake.task_is("waits", "todo");
    bed.fake.slots.store(0, Ordering::SeqCst);
    bed.write(&open_restart(&["back", "waits"]));
    let desk = bed.desk_that_keeps_waiting();
    wait_for(&desk, "the first task", |state| {
        state["restart"]["tasks"][0]["state"] == "back"
    });
    bed.fake.end_process("back");
    bed.fake.start_run("new");

    desk.stop();
    drop(desk);

    let noted = restart(&bed);
    assert_eq!(pending(&noted), ["waits", "new"]);
    assert_eq!(noted.tasks.len(), 1);
    assert_eq!(noted.tasks[0].state, TaskState::Back);
    assert_eq!((noted.started_at, noted.up_at), (None, None));
}

#[test]
fn server_app_192_a_mac_with_no_worker_writes_nothing() {
    let bed = Bed::new();
    bed.fake.down.store(true, Ordering::SeqCst);
    let desk = bed.desk_at(OLD);
    desk.stop();
    drop(desk);

    assert_eq!(bed.journal().restart, None);
}

#[test]
fn server_app_192_a_restart_with_no_task_ends_once_the_worker_is_up() {
    let bed = Bed::new();
    bed.fake.stop_worker();
    bed.write(&open_restart(&[]));
    let _desk = bed.desk_at(NEW);

    sleep(Duration::from_millis(200));
    assert_eq!(restart(&bed).ended_at, None);
    bed.fake.worker_comes_up();

    let ended = ended_restart(&bed);
    assert!(ended.up_at.is_some());
    assert!(ended.tasks.is_empty());
}

#[test]
fn server_app_193_with_the_worker_not_up_nothing_is_looked_for_until_it_is() {
    let bed = Bed::new();
    bed.fake.stop_worker();
    bed.fake.task_is("t1", "todo");
    bed.write(&open_restart(&["t1"]));
    let mut place = bed.place(NEW);
    place.timings.follow = Duration::from_millis(400);
    let desk = Desk::start(place, Arc::new(Around(Arc::clone(&bed.fake))));

    // Past `wait`, `nudge` and `follow`.
    sleep(Duration::from_millis(900));
    let waiting = restart(&bed);
    assert_eq!(waiting.ended_at, None);
    assert_eq!(waiting.stop.unwrap().reason, "keychain");
    assert_eq!(bed.fake.count("continua t1"), 0);
    assert_eq!(desk.state()["restart"]["tasks"][0]["state"], Value::Null);
    bed.fake.task_is("t1", "running");
    bed.fake.run_has_a_process("t1");
    bed.fake.worker_comes_up();

    let ended = ended_restart(&bed);
    assert_eq!(ended.tasks[0].state, TaskState::Back);
    assert!(ended.up_at.is_some());
    assert_eq!(ended.stop.unwrap().reason, "keychain");
    let log = fs::read_to_string(bed.fake.paths.app_log()).unwrap();
    assert!(log.contains("restart: back t1"), "{log}");
    wait_for(&desk, "the end", |state| {
        state["restart"]["endedAt"].is_string()
    });
    assert_eq!(desk.state()["result"], Value::Null);
}

#[test]
fn server_app_197_update_status_prints_the_last_restart_and_what_it_waits_for() {
    let bed = Bed::new();
    bed.fake.stop_worker();
    bed.write(&open_restart(&["t1"]));
    let desk = bed.desk_at(NEW);

    let waiting = wait_for(&desk, "the stop", |state| {
        state["restart"]["stop"].is_object()
    });
    let printed = describe(&waiting);
    for line in [
        "tasks: t1 (not seen yet)",
        "waiting for the worker, stopped (keychain)",
    ] {
        assert!(printed.contains(&line.to_string()), "{printed:?}");
    }

    bed.fake.task_is("t1", "running");
    bed.fake.run_has_a_process("t1");
    bed.fake.worker_comes_up();

    let ended = wait_for(&desk, "the end", |state| {
        state["restart"]["endedAt"].is_string()
    });
    let printed = describe(&ended);
    assert!(
        printed.contains(&"tasks: t1 (back)".to_string()),
        "{printed:?}"
    );
    assert!(!printed.iter().any(|line| line.starts_with("waiting")));
}

#[test]
fn server_app_194_an_update_whose_worker_is_stopped_ends_and_its_tasks_wait_in_the_restart() {
    let bed = Bed::new();
    bed.fake.stop_worker();
    bed.fake.task_is("t1", "todo");
    bed.write(&returning(&["t1"]));
    let desk = bed.desk_at(NEW);

    let state = wait_for(&desk, "the result", |state| state["job"].is_null());
    assert_eq!(state["result"]["outcome"], "updated");
    assert_eq!(state["result"]["tasks"], json!([]));
    let moved = restart(&bed);
    assert_eq!(pending(&moved), ["t1"]);
    assert_eq!((moved.from.as_str(), moved.to.as_str()), (OLD, NEW));
    assert_eq!(state["openTasks"], json!(["t1"]));

    *bed.fake.newest.lock().unwrap() = Ok(Some("0.0.7".to_string()));
    desk.ask(Request::Check).unwrap();
    wait_for(&desk, "the check", |state| {
        state["latest"]["server"] == "0.0.7"
    });
    desk.ask(Request::Start(When::Now)).unwrap();
    until_called(&bed, "quit");
    assert_eq!(pending(&restart(&bed)), ["t1"]);
}

#[test]
fn server_app_194_a_worker_that_is_not_up_yet_does_not_refuse_a_new_update() {
    let bed = Bed::new();
    bed.fake.down.store(true, Ordering::SeqCst);
    bed.write(&returning(&["t1"]));
    let desk = bed.desk_at(OLD);
    desk.ask(Request::Check).unwrap();
    wait_for(&desk, "the check", |state| state["latest"]["server"] == NEW);
    assert_eq!(step(&desk.state()), "returning");

    desk.ask(Request::Start(When::Idle)).unwrap();

    assert_eq!(pending(&restart(&bed)), ["t1"]);
}

#[test]
fn server_app_195_a_later_restart_sends_continua_again_and_says_why_it_could_not() {
    let bed = Bed::new();
    bed.fake.task_is("t1", "todo");
    bed.write(&open_restart(&["t1"]));
    let desk = bed.desk_at(NEW);
    let first = ended_restart(&bed);
    assert_eq!(first.tasks[0].extra["reason"], NO_EFFECT);
    assert!(bed.journal().nudged.is_empty());
    desk.stop();
    drop(desk);

    *bed.fake.reply.lock().unwrap() = Err("this machine (mac) may not act as you yet.".to_string());
    bed.write(&open_restart(&["t1"]));
    let _desk = bed.desk_that_keeps_waiting();

    let second = ended_restart(&bed);
    assert_eq!(bed.fake.count("continua t1"), 2);
    assert_eq!(second.tasks[0].state, TaskState::Missing);
    assert_eq!(
        second.tasks[0].extra["reason"],
        "this machine may not act as you yet. Grant it in Settings \u{203a} Machines on the board, then continue the task yourself"
    );
    assert!(bed.journal().unsent.is_empty());
}

fn web_bed(with_server: bool) -> Bed {
    let bed = Bed::new();
    *bed.fake.newest.lock().unwrap() = Ok(None);
    *bed.fake.newer_web.lock().unwrap() = Some(NewerWeb {
        version: NEW.to_string(),
        with_server,
    });
    bed
}

fn checked(bed: &Bed) -> Desk {
    let desk = bed.desk_at(OLD);
    desk.ask(Request::Check).unwrap();
    wait_for(&desk, "the check", |state| state["latest"]["web"] == NEW);
    desk
}

fn served(bed: &Bed) -> String {
    fs::read_to_string(bed.fake.paths.root().join("web/current/index.html")).unwrap()
}

fn web_updated(desk: &Desk) -> Value {
    wait_for(desk, "the browser client", |state| {
        state["job"].is_null() && state["result"]["kind"] == "web"
    })
}

#[test]
fn server_app_215_a_newer_browser_client_applies_at_once_and_touches_no_task() {
    for when in [When::Now, When::Idle] {
        let bed = web_bed(false);
        bed.fake.start_run("t1");
        let desk = checked(&bed);
        let state = desk.state();
        assert_eq!(state["installedWeb"], OLD);
        assert_eq!(state["latest"]["server"], Value::Null);
        assert_eq!(state["latest"]["webWithServer"], false);
        assert_eq!(served(&bed), OLD);

        desk.ask(Request::Start(when)).unwrap();

        let state = web_updated(&desk);
        assert_eq!(state["result"]["outcome"], "updated");
        assert_eq!(state["installedWeb"], NEW);
        assert_eq!(state["latest"]["web"], Value::Null);
        assert_eq!(state["canGoBackWeb"], OLD);
        assert_eq!(served(&bed), NEW);
        assert_eq!(bed.fake.calls(), Vec::<String>::new());
        let lines = describe(&state);
        assert!(
            lines.contains(&format!("browser client: {NEW}")),
            "{lines:?}"
        );
        assert!(
            lines.contains(&format!(
                "last update: browser client {OLD} to {NEW}, updated"
            )),
            "{lines:?}"
        );
    }
}

#[test]
fn server_app_215_a_browser_client_that_needs_a_newer_server_is_said_and_not_applied() {
    let bed = web_bed(true);
    let desk = checked(&bed);

    assert_eq!(desk.state()["latest"]["webWithServer"], true);
    let lines = describe(&desk.state());
    assert!(
        lines.contains(&format!(
            "newer browser client: {NEW}, it comes with a server update"
        )),
        "{lines:?}"
    );
    let refusal = desk.ask(Request::Start(When::Now)).unwrap_err();
    assert_eq!(refusal.code, "nothing-newer");
    assert_eq!(served(&bed), OLD);
}

#[test]
fn server_app_215_a_server_update_takes_the_place_of_a_browser_client_one() {
    let bed = web_bed(false);
    bed.fake.start_run("t1");
    let desk = checked(&bed);
    bed.fake.staging_blocked.store(true, Ordering::SeqCst);
    desk.ask(Request::Start(When::Idle)).unwrap();
    wait_for(&desk, "the download", |state| step(state) == "downloading");
    assert_eq!(
        desk.ask(Request::Start(When::Idle)).unwrap_err().code,
        "job-running"
    );

    *bed.fake.newest.lock().unwrap() = Ok(Some(NEW.to_string()));
    desk.ask(Request::Check).unwrap();
    wait_for(&desk, "the server release", |state| {
        state["latest"]["server"] == NEW
    });
    let state = desk.ask(Request::Start(When::Idle)).unwrap();
    assert_eq!(state["job"]["kind"], "server");

    bed.fake.staging_blocked.store(false, Ordering::SeqCst);
    wait_for(&desk, "the server download", |state| {
        step(state) == "waiting"
    });
    assert_eq!(served(&bed), OLD);
}

#[test]
fn server_app_215_a_browser_client_update_is_cancelled_or_fails_with_its_reason() {
    let bed = web_bed(false);
    let desk = checked(&bed);
    bed.fake.staging_blocked.store(true, Ordering::SeqCst);
    desk.ask(Request::Start(When::Now)).unwrap();
    wait_for(&desk, "the download", |state| step(state) == "downloading");
    assert_eq!(desk.ask(Request::Cancel).unwrap()["job"], Value::Null);
    bed.fake.staging_blocked.store(false, Ordering::SeqCst);

    *bed.fake.download.lock().unwrap() = Err("the checksum does not match".to_string());
    desk.ask(Request::Start(When::Now)).unwrap();
    let state = web_updated(&desk);
    assert_eq!(state["result"]["outcome"], "failed");
    assert_eq!(state["result"]["reason"], "the checksum does not match");
    assert_eq!(state["canGoBackWeb"], Value::Null);
    assert_eq!(served(&bed), OLD);
}

#[test]
fn server_app_216_back_returns_the_browser_client_when_it_was_the_last_thing_updated() {
    let bed = web_bed(false);
    let desk = checked(&bed);
    desk.ask(Request::Start(When::Now)).unwrap();
    web_updated(&desk);

    let state = desk.ask(Request::Back).unwrap();

    assert_eq!(state["job"], Value::Null);
    assert_eq!(state["result"]["back"], true);
    assert_eq!(state["result"]["to"], OLD);
    assert_eq!(state["installedWeb"], OLD);
    assert_eq!(state["canGoBackWeb"], Value::Null);
    assert_eq!(served(&bed), OLD);
    let preferences = fs::read(bed.fake.paths.update_preferences()).unwrap();
    let preferences: Value = serde_json::from_slice(&preferences).unwrap();
    assert_eq!(preferences["heldWeb"], json!([NEW]));
    assert_eq!(desk.ask(Request::Back).unwrap_err().code, "cannot-go-back");
    drop(desk);
    assert_eq!(bed.desk_at(OLD).state()["installedWeb"], OLD);
}

#[test]
fn server_app_217_a_queued_browser_client_update_survives_a_restart() {
    let bed = web_bed(false);
    let queued = |step| {
        Some(Job {
            kind: Kind::Web,
            swap: None,
            ..job(step, When::Now, By::Owner, &[])
        })
    };
    bed.write(&Journal {
        job: queued(Step::Downloading),
        ..Journal::default()
    });

    let desk = bed.desk_at(OLD);

    let state = web_updated(&desk);
    assert_eq!(state["result"]["outcome"], "updated");
    assert_eq!(served(&bed), NEW);
    drop(desk);

    // A stop between the swap and the result.
    let mut journal = bed.journal();
    journal.result = None;
    journal.job = queued(Step::Replacing);
    bed.write(&journal);
    let state = bed.desk_at(OLD).state();
    assert_eq!(state["job"], Value::Null);
    assert_eq!(state["result"]["outcome"], "updated");
    assert_eq!(served(&bed), NEW);
}

#[test]
fn server_app_213_a_folder_removed_under_a_running_app_points_back_to_its_own_copy() {
    let bed = web_bed(false);
    let desk = checked(&bed);
    desk.ask(Request::Start(When::Now)).unwrap();
    web_updated(&desk);

    fs::remove_dir_all(bed.fake.paths.root().join("web")).unwrap();

    // The removal can take away a link made again while it was still running.
    let link = bed.fake.paths.root().join("web/current/index.html");
    wait_for(&desk, "the link", |state| {
        state["installedWeb"] == OLD && fs::read_to_string(&link).is_ok_and(|page| page == OLD)
    });
}

#[test]
fn server_app_150_a_run_that_starts_during_the_hold_starts_it_again() {
    let bed = Bed::new();
    let mut place = bed.place(OLD);
    place.timings.hold = Duration::from_secs(1);
    let desk = Desk::start(place, Arc::new(Around(Arc::clone(&bed.fake))));
    desk.ask(Request::Check).unwrap();
    wait_for(&desk, "the check", |state| state["latest"]["server"] == NEW);
    desk.ask(Request::Start(When::Idle)).unwrap();
    wait_for(&desk, "the wait", |state| step(state) == "waiting");

    sleep(Duration::from_millis(500));
    bed.fake.start_run("t1");
    wait_for(&desk, "the run", |state| {
        state["job"]["waitingFor"] == json!(["t1"])
    });
    let ended = Instant::now();
    bed.fake.end_run("t1");

    until_called(&bed, "quit");
    assert!(ended.elapsed() >= Duration::from_secs(1));
}

#[test]
fn server_app_218_the_state_lists_the_tasks_running_at_the_moment_it_is_asked() {
    let bed = Bed::new();
    let desk = bed.desk();
    assert_eq!(desk.ask(Request::Status).unwrap()["running"], json!([]));

    bed.fake.start_run("t1");

    assert_eq!(desk.ask(Request::Status).unwrap()["running"], json!(["t1"]));
}

const NEXT: &str = "0.0.7";

fn updated_once(bed: &Bed) {
    fs::create_dir_all(bed.fake.paths.update_preferences().parent().unwrap()).unwrap();
    bed.write(&Journal {
        installed: Some(OLD.to_string()),
        ..Journal::default()
    });
}

fn auto_on(bed: &Bed) {
    updated_once(bed);
    switch_on(bed);
}

fn switch_on(bed: &Bed) {
    let preferences = bed.fake.paths.update_preferences();
    fs::create_dir_all(preferences.parent().unwrap()).unwrap();
    fs::write(preferences, r#"{"auto":true}"#).unwrap();
}

fn offers(bed: &Bed, version: &str) {
    *bed.fake.newest.lock().unwrap() = Ok(Some(version.to_string()));
}

fn recheck(bed: &Bed, desk: &Desk) -> Value {
    let checked = || bed.journal().last_check.map(|check| check.at);
    let before = checked();
    sleep(Duration::from_millis(5));
    desk.ask(Request::Check).unwrap();
    assert!(
        eventually(10, || checked() != before
            && desk.state()["checking"] == false),
        "no check: {}",
        desk.state()
    );
    desk.state()
}

fn queued_by_itself(desk: &Desk, to: &str) -> Value {
    let state = wait_for(desk, "the job made by itself", |state| {
        state["job"]["to"] == to && step(state) == "waiting"
    });
    assert_eq!(state["job"]["by"], "auto");
    assert_eq!(state["job"]["when"], "idle");
    state
}

fn nothing_happens(bed: &Bed, desk: &Desk) {
    sleep(HOLD * 2);
    assert_eq!(desk.state()["job"], Value::Null, "{}", desk.state());
    assert_eq!(bed.fake.count("suspend"), 0);
    assert_eq!(bed.fake.count("quit"), 0);
}

#[test]
fn server_app_222_the_switch_is_off_until_turned_on_and_then_waits_for_the_tasks() {
    let bed = Bed::new();
    updated_once(&bed);
    bed.fake.start_run("t1");
    let preferences = bed.fake.paths.update_preferences();
    fs::create_dir_all(preferences.parent().unwrap()).unwrap();
    fs::write(&preferences, r#"{"held":[],"heldWeb":[]}"#).unwrap();
    let desk = bed.desk();
    assert_eq!(desk.state()["auto"], false);
    nothing_happens(&bed, &desk);
    assert_eq!(bed.fake.stages.load(Ordering::SeqCst), 0);

    let state = desk.ask(Request::Auto(true)).unwrap();

    assert_eq!(state["auto"], true);
    let state = queued_by_itself(&desk, NEW);
    assert_eq!(state["job"]["waitingFor"], json!(["t1"]));
    assert!(describe(&state).contains(&"updates by itself: on".to_string()));
    sleep(HOLD * 2);
    assert_eq!(bed.fake.count("suspend"), 0);
    bed.fake.end_run("t1");
    until_called(&bed, "quit");
}

#[test]
fn server_app_223_what_would_end_in_a_question_or_fail_keeps_it_from_starting_until_it_is_gone() {
    type Cause = fn(&Bed, bool);
    let causes: [(&str, Cause); 2] = [
        ("keychain", |bed, on| {
            *bed.fake.keychain.lock().unwrap() = match on {
                true => Err("macOS would ask".to_string()),
                false => Ok(()),
            };
        }),
        ("disk", |bed, on| {
            *bed.fake.free.lock().unwrap() = if on { 2499 } else { u64::MAX };
        }),
    ];
    for (code, cause) in causes {
        let bed = Bed::new();
        auto_on(&bed);
        cause(&bed, true);
        let desk = bed.desk();
        let state = desk.state();
        assert_eq!(state["blocked"]["code"], code);
        assert_eq!(state["blocked"]["stops"], "auto", "{code}");
        nothing_happens(&bed, &desk);

        cause(&bed, false);
        let state = recheck(&bed, &desk);

        assert_eq!(state["blocked"], Value::Null, "{code}");
        until_called(&bed, "quit");
    }
}

#[test]
fn server_app_223_a_refusal_by_macos_keeps_it_from_starting() {
    let bed = Bed::new();
    auto_on(&bed);
    bed.write(&Journal {
        app_management: true,
        ..Journal::default()
    });

    let desk = bed.desk();

    assert_eq!(desk.state()["blocked"]["code"], APP_MANAGEMENT);
    nothing_happens(&bed, &desk);
}

#[test]
fn server_app_223_a_release_that_needs_the_keychain_again_waits_for_the_owner() {
    let bed = Bed::new();
    auto_on(&bed);
    bed.fake.asks.store(true, Ordering::SeqCst);
    let desk = bed.desk();

    let state = wait_for(&desk, "the block", |state| {
        state["blocked"]["code"] == "needs-keychain"
    });
    assert_eq!(state["blocked"]["stops"], "auto");
    assert_eq!(state["result"], Value::Null);
    recheck(&bed, &desk);
    nothing_happens(&bed, &desk);
    assert_eq!(bed.fake.stages.load(Ordering::SeqCst), 1);

    desk.ask(Request::Start(When::Now)).unwrap();
    until_called(&bed, "quit");
}

#[test]
fn server_app_224_a_block_that_appears_while_queued_takes_the_job_away_without_a_failure() {
    let bed = Bed::new();
    auto_on(&bed);
    bed.fake.start_run("t1");
    let desk = bed.desk();
    queued_by_itself(&desk, NEW);

    *bed.fake.keychain.lock().unwrap() = Err("macOS would ask".to_string());
    bed.fake.end_run("t1");

    let state = wait_for(&desk, "the block", |state| state["job"].is_null());
    assert_eq!(state["blocked"]["code"], "keychain");
    assert_eq!(state["result"], Value::Null);
    assert!(bed.fake.failures.lock().unwrap().is_empty());
    nothing_happens(&bed, &desk);

    *bed.fake.keychain.lock().unwrap() = Ok(());
    recheck(&bed, &desk);
    until_called(&bed, "quit");
}

#[test]
fn server_app_225_a_version_gone_back_from_or_failed_after_the_stop_is_not_tried_again() {
    let held = Bed::new();
    auto_on(&held);
    fs::write(
        held.fake.paths.update_preferences(),
        json!({ "auto": true, "held": [NEW] }).to_string(),
    )
    .unwrap();

    let failed = Bed::new();
    auto_on(&failed);
    *failed.fake.launch.lock().unwrap() = Err("the updater cannot be started".to_string());

    for (bed, stops) in [(held, 0), (failed, 1)] {
        let desk = bed.desk();
        wait_for(&desk, "nothing under way", |state| state["job"].is_null());
        assert!(eventually(10, || bed.fake.count("suspend") == stops));
        recheck(&bed, &desk);
        sleep(HOLD * 2);
        assert_eq!(desk.state()["job"], Value::Null);
        assert_eq!(bed.fake.count("suspend"), stops);

        *bed.fake.launch.lock().unwrap() = Ok(());
        offers(&bed, NEXT);
        recheck(&bed, &desk);
        until_called(&bed, "quit");
        assert_eq!(bed.journal().job.unwrap().to, NEXT);
    }
}

#[test]
fn server_app_226_a_failed_download_is_tried_again_at_the_next_check_and_not_before() {
    let bed = Bed::new();
    auto_on(&bed);
    *bed.fake.download.lock().unwrap() = Err("the download stopped".to_string());
    let desk = bed.desk();
    wait_for(&desk, "the failure", |state| {
        state["result"]["outcome"] == "failed"
    });
    sleep(HOLD * 2);
    assert_eq!(bed.fake.stages.load(Ordering::SeqCst), 1);

    *bed.fake.download.lock().unwrap() = Ok(());
    recheck(&bed, &desk);

    until_called(&bed, "quit");
    assert_eq!(bed.fake.stages.load(Ordering::SeqCst), 2);
}

#[test]
fn server_app_227_the_switch_off_cancels_its_own_job_and_leaves_the_owners() {
    let bed = Bed::new();
    updated_once(&bed);
    bed.fake.start_run("t1");
    let desk = bed.desk();

    desk.ask(Request::Auto(true)).unwrap();
    queued_by_itself(&desk, NEW);
    let state = desk.ask(Request::Auto(false)).unwrap();
    assert_eq!(state["job"], Value::Null);
    assert_eq!(state["auto"], false);

    desk.ask(Request::Auto(true)).unwrap();
    queued_by_itself(&desk, NEW);
    let state = desk.ask(Request::Start(When::Idle)).unwrap();
    assert_eq!(state["job"]["by"], "owner");
    let state = desk.ask(Request::Auto(false)).unwrap();
    assert_eq!(state["job"]["by"], "owner");
}

#[test]
fn server_app_227_a_newer_version_takes_the_place_of_the_target_and_a_cancel_stays_cancelled() {
    let bed = Bed::new();
    auto_on(&bed);
    bed.fake.start_run("t1");
    let desk = bed.desk();
    let first = queued_by_itself(&desk, NEW);

    offers(&bed, NEXT);
    recheck(&bed, &desk);
    let second = queued_by_itself(&desk, NEXT);
    assert_eq!(second["job"]["queuedAt"], first["job"]["queuedAt"]);

    desk.ask(Request::Cancel).unwrap();
    let state = recheck(&bed, &desk);
    assert_eq!(state["job"], Value::Null);
    assert_eq!(state["blocked"]["code"], "cancelled");

    desk.ask(Request::Auto(false)).unwrap();
    desk.ask(Request::Auto(true)).unwrap();
    queued_by_itself(&desk, NEXT);
}

#[test]
fn server_app_227_a_job_the_switch_made_does_not_come_back_after_it_is_off() {
    let bed = Bed::new();
    bed.write(&Journal {
        job: Some(job(Step::Waiting, When::Idle, By::Auto, &[])),
        ..Journal::default()
    });

    let desk = bed.desk_at(OLD);

    assert_eq!(desk.state()["job"], Value::Null);
}

#[test]
fn server_app_228_by_itself_the_browser_client_goes_first_and_the_server_waits_for_the_tasks() {
    let bed = web_bed(false);
    offers(&bed, NEW);
    auto_on(&bed);
    bed.fake.start_run("t1");
    let desk = bed.desk_at(OLD);
    desk.ask(Request::Check).unwrap();

    let state = queued_by_itself(&desk, NEW);

    assert_eq!(state["installedWeb"], NEW);
    assert_eq!(served(&bed), NEW);
    assert_eq!(state["result"]["kind"], "web");
    assert_eq!(bed.fake.count("suspend"), 0);

    let state = desk.ask(Request::Back).unwrap();
    assert_eq!(state["installedWeb"], OLD);
    assert_eq!(state["heldWeb"], json!([NEW]));
    assert_eq!(state["auto"], true);
    recheck(&bed, &desk);
    queued_by_itself(&desk, NEW);
    assert_eq!(served(&bed), OLD);
}

#[test]
fn server_app_228_a_browser_client_put_in_by_itself_leaves_a_server_failure_to_be_read() {
    let bed = web_bed(false);
    auto_on(&bed);
    bed.write(&Journal {
        result: Some(ended(Verdict::WentBack, json!({}))),
        ..Journal::default()
    });
    let desk = bed.desk_at(OLD);
    desk.ask(Request::Check).unwrap();

    wait_for(&desk, "the browser client", |state| {
        state["installedWeb"] == NEW && state["job"].is_null()
    });

    assert_eq!(desk.state()["result"]["outcome"], "went-back");
    assert_eq!(desk.state()["canGoBackWeb"], OLD);
}

#[test]
fn server_app_232_the_switch_replaces_no_app_until_one_update_by_hand_went_through() {
    let bed = Bed::new();
    switch_on(&bed);
    bed.write(&Journal {
        result: Some(ended(Verdict::Failed, json!({}))),
        ..Journal::default()
    });
    let desk = bed.desk();
    assert_eq!(desk.state()["blocked"]["code"], "first-by-hand");
    assert_eq!(desk.state()["blocked"]["stops"], "auto");
    nothing_happens(&bed, &desk);
    assert_eq!(bed.fake.stages.load(Ordering::SeqCst), 0);

    desk.ask(Request::Start(When::Now)).unwrap();
    until_called(&bed, "quit");

    desk.stop();
    drop(desk);
    let mut journal = bed.journal();
    journal.job.as_mut().unwrap().step = Step::Returning;
    bed.write(&journal);
    bed.fake.start_run("t1");
    let desk = bed.desk_at(NEW);
    wait_for(&desk, "the result", |state| state["job"].is_null());
    assert_eq!(desk.state()["blocked"], Value::Null);
    offers(&bed, NEXT);
    recheck(&bed, &desk);
    queued_by_itself(&desk, NEXT);
}

#[test]
fn server_app_232_a_browser_client_is_put_in_before_the_first_update_by_hand() {
    let bed = web_bed(false);
    offers(&bed, NEW);
    switch_on(&bed);
    let desk = bed.desk_at(OLD);
    desk.ask(Request::Check).unwrap();

    wait_for(&desk, "the browser client", |state| {
        state["installedWeb"] == NEW && state["job"].is_null()
    });

    assert_eq!(desk.state()["blocked"]["code"], "first-by-hand");
    nothing_happens(&bed, &desk);
}

const PAUSE: &str = "version 0.0.6 did not work, so no newer version is installed by itself. Update once by hand, or turn this off and on again";

fn pause_reason() -> Value {
    json!({ "code": "went-back", "message": PAUSE, "stops": "auto" })
}

fn paused_after_new_went_back(bed: &Bed) {
    auto_on(bed);
    fs::write(
        bed.fake.paths.update_preferences(),
        json!({ "auto": true, "held": [NEW] }).to_string(),
    )
    .unwrap();
    let mut journal = bed.journal();
    journal.left = Some(Left {
        version: NEW.to_string(),
        code: WENT_BACK.to_string(),
        extra: Fields::new(),
    });
    bed.write(&journal);
}

fn desk_offered(bed: &Bed, version: &str) -> Desk {
    offers(bed, version);
    let desk = bed.desk_at(OLD);
    recheck(bed, &desk);
    desk
}

#[test]
fn server_app_241_after_a_version_went_back_no_newer_one_is_queued_by_itself_also_after_a_restart()
{
    let bed = Bed::new();
    paused_after_new_went_back(&bed);

    for start in ["first", "restarted"] {
        let desk = desk_offered(&bed, NEXT);

        assert_eq!(desk.state()["blocked"], pause_reason(), "{start}");
        assert!(describe(&desk.state()).contains(&format!("blocked: {PAUSE}")));
        nothing_happens(&bed, &desk);
        assert_eq!(bed.fake.stages.load(Ordering::SeqCst), 0, "{start}");
    }
}

#[test]
fn server_app_242_the_pause_ends_with_an_update_of_the_owner_that_goes_through() {
    let bed = Bed::new();
    paused_after_new_went_back(&bed);
    let desk = desk_offered(&bed, NEXT);
    desk.ask(Request::Start(When::Now)).unwrap();
    until_called(&bed, "quit");

    desk.stop();
    drop(desk);
    let mut journal = bed.journal();
    journal.job.as_mut().unwrap().step = Step::Returning;
    bed.write(&journal);
    bed.fake.start_run("t1");
    let desk = bed.desk_at(NEXT);
    wait_for(&desk, "the result", |state| state["job"].is_null());

    assert_eq!(desk.state()["blocked"], Value::Null);
    offers(&bed, "0.0.8");
    recheck(&bed, &desk);
    queued_by_itself(&desk, "0.0.8");
}

#[test]
fn server_app_242_the_pause_ends_with_the_switch_off_and_on_and_the_held_version_stays_out() {
    let bed = Bed::new();
    paused_after_new_went_back(&bed);
    bed.fake.start_run("t1");
    let desk = desk_offered(&bed, NEW);

    desk.ask(Request::Auto(false)).unwrap();
    desk.ask(Request::Auto(true)).unwrap();

    wait_for(&desk, "no block", |state| state["blocked"].is_null());
    nothing_happens(&bed, &desk);
    offers(&bed, NEXT);
    recheck(&bed, &desk);
    queued_by_itself(&desk, NEXT);
}

#[test]
fn server_app_243_the_pause_stays_through_an_update_of_the_owner_he_cancels_and_a_browser_client() {
    let bed = web_bed(false);
    paused_after_new_went_back(&bed);
    bed.fake.start_run("t1");
    let desk = desk_offered(&bed, NEXT);
    wait_for(&desk, "the browser client", |state| {
        state["installedWeb"] == NEW && state["job"].is_null()
    });
    assert_eq!(desk.state()["blocked"], pause_reason());

    desk.ask(Request::Start(When::Idle)).unwrap();
    let state = wait_for(&desk, "the download", |state| step(state) == "waiting");
    assert_eq!(state["blocked"], pause_reason());
    let state = desk.ask(Request::Cancel).unwrap();

    assert_eq!(state["blocked"], pause_reason());
    assert_eq!(recheck(&bed, &desk)["blocked"], pause_reason());
    nothing_happens(&bed, &desk);
}

fn free(bed: &Bed, bytes: u64) {
    *bed.fake.free.lock().unwrap() = bytes;
}

fn downloading_by_itself(bed: &Bed) -> Desk {
    auto_on(bed);
    bed.fake.staging_blocked.store(true, Ordering::SeqCst);
    let desk = bed.desk();
    wait_for(&desk, "the download", |state| step(state) == "downloading");
    desk
}

#[test]
fn server_app_245_room_for_two_copies_of_the_app_is_asked_before_the_download_and_one_after() {
    let short = Bed::new();
    auto_on(&short);
    free(&short, 2499);
    let desk = short.desk();
    nothing_happens(&short, &desk);
    assert_eq!(short.fake.stages.load(Ordering::SeqCst), 0);

    let bed = Bed::new();
    free(&bed, 2500);
    let desk = downloading_by_itself(&bed);

    free(&bed, 1500);
    bed.fake.staging_blocked.store(false, Ordering::SeqCst);

    until_called(&bed, "quit");
    drop(desk);
}

#[test]
fn server_app_246_an_update_that_waits_is_dropped_only_when_the_disk_lost_the_room_it_still_needs()
{
    let bed = Bed::new();
    auto_on(&bed);
    bed.fake.start_run("t1");
    let desk = bed.desk();
    queued_by_itself(&desk, NEW);
    let staged = bed.app.parent().unwrap().join(".rumo-server-update/kept");
    fs::create_dir_all(&staged).unwrap();

    free(&bed, 1500);
    let state = recheck(&bed, &desk);
    assert_eq!(step(&state), "waiting");
    assert_eq!(state["blocked"], Value::Null);
    assert!(staged.exists());

    free(&bed, 1499);
    let state = recheck(&bed, &desk);
    assert_eq!(state["job"], Value::Null);
    assert_eq!(state["blocked"]["code"], "disk");

    recheck(&bed, &desk);
    nothing_happens(&bed, &desk);
    assert_eq!(bed.fake.stages.load(Ordering::SeqCst), 1);
}

#[test]
fn server_app_247_a_check_during_a_download_does_not_drop_the_update_for_space() {
    let bed = Bed::new();
    let desk = downloading_by_itself(&bed);

    free(&bed, 10);
    let state = recheck(&bed, &desk);

    assert_eq!(step(&state), "downloading");
    assert_eq!(state["blocked"], Value::Null);
    free(&bed, 1500);
    bed.fake.staging_blocked.store(false, Ordering::SeqCst);
    until_called(&bed, "quit");
}

#[test]
fn server_app_247_a_check_that_began_before_the_download_does_not_judge_it() {
    let bed = web_bed(false);
    offers(&bed, NEW);
    auto_on(&bed);
    bed.fake.start_run("t1");
    bed.fake.staging_blocked.store(true, Ordering::SeqCst);
    let desk = bed.desk_at(OLD);
    desk.ask(Request::Check).unwrap();
    wait_for(&desk, "the browser client on its way", |state| {
        state["job"]["kind"] == "web" && state["checking"] == false
    });
    let held = bed.fake.newest.lock().unwrap();
    assert_eq!(desk.ask(Request::Check).unwrap()["checking"], true);
    bed.fake.staging_blocked.store(false, Ordering::SeqCst);
    wait_for(&desk, "the server update", |state| {
        state["job"]["kind"] == "server"
    });

    free(&bed, 10);
    drop(held);

    let state = wait_for(&desk, "the end of the check", |state| {
        state["checking"] == false
    });
    assert_eq!(state["job"]["to"], NEW, "{state}");
    assert_eq!(state["blocked"], Value::Null);
}
