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
    By, Job, JobResult, Journal, Kind, Step, Swap, TaskState, Verdict, When,
};
use rumo_server_core::updates::releases::Trust;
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
    slots: AtomicUsize,
    reply: Mutex<Result<(), String>>,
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

    fn end_run(&self, task: &str) {
        fs::remove_file(self.run_dir().join(format!("{task}.lane"))).unwrap();
    }

    // This process stands in for the one of the run.
    fn run_has_a_process(&self, task: &str) {
        self.start_run(task);
        let pid = std::process::id().to_string();
        fs::write(self.run_dir().join(format!("{task}.pid")), pid).unwrap();
    }

    fn task_is(&self, task: &str, status: &str) {
        self.tasks
            .lock()
            .unwrap()
            .insert(task.to_string(), status.to_string());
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

    fn stage(&self, version: &str, into: &Path, cancel: &AtomicBool) -> Result<PathBuf, String> {
        self.0.stages.fetch_add(1, Ordering::SeqCst);
        while self.0.staging_blocked.load(Ordering::SeqCst) {
            if cancel.load(Ordering::SeqCst) {
                self.0.call("download cancelled");
                return Err("cancelled".to_string());
            }
            sleep(Duration::from_millis(5));
        }
        self.0.download.lock().unwrap().clone()?;
        Ok(into.join(version).join("Rumo Server.app"))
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
        status
            .map(|status| json!({ "task": { "status": status, "closed": false } }).to_string())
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
            slots: AtomicUsize::new(3),
            reply: Mutex::new(Ok(())),
        });
        Bed { dir, fake, app }
    }

    fn place(&self, installed: &str) -> Place {
        let paths = self.fake.paths.clone();
        let ms = Duration::from_millis;
        Place {
            app: Some(self.app.clone()),
            installed: installed.to_string(),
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
    let cases: [(&str, By, Break); 4] = [
        ("not enough free disk", By::Owner, |bed, _| {
            // Twice the app and the data once, less one byte.
            *bed.fake.free.lock().unwrap() = 2499;
        }),
        ("cannot be written", By::Owner, |bed, place| {
            place.app = Some(bed.dir.path().join("nowhere/Rumo Server.app"));
        }),
        ("temporary place", By::Owner, |bed, place| {
            let app = bed.dir.path().join("AppTranslocation/x/Rumo Server.app");
            fs::create_dir_all(&app).unwrap();
            place.app = Some(app);
        }),
        ("macOS would ask", By::Auto, |bed, _| {
            *bed.fake.keychain.lock().unwrap() = Err("macOS would ask".to_string());
        }),
    ];
    for (why, by, broken) in cases {
        let bed = Bed::new();
        let mut place = bed.place(OLD);
        broken(&bed, &mut place);
        bed.write(&Journal {
            job: Some(job(Step::Queued, When::Now, by, &[])),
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
