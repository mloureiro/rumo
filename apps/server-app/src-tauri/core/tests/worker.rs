mod common;

use std::fs;
use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::process::Command;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::thread::sleep;
use std::time::{Duration, Instant};

use common::worker::{Rig, SERVICE, eventually, ms, read};
use rumo_server_core::app::Host;
use rumo_server_core::cli_run::ProcessCli;
use rumo_server_core::cli_wrapper::{REFUSED_COMMANDS, REFUSED_EXIT_CODE, prepare_base};
use rumo_server_core::credential_flow::{run_command, write_pair};
use rumo_server_core::credentials::{CredentialError, CredentialStore};
use rumo_server_core::keychain_helper::LookFailure;
use rumo_server_core::login_item::Build;
use rumo_server_core::overrides::Overrides;
use rumo_server_core::status::{RowState, Status};
use rumo_server_core::worker::{NOT_CONNECTED, Worker};
use rumo_server_core::worker_actions::connect_worker;
use rumo_server_core::worker_paths::{
    INHERITED, WorkerPaths, fallback_tail, path_value, worker_env,
};
use rumo_server_core::worker_setup::WorkerSetup;
use rumo_server_core::worker_stop::{Mark, MarkState, Reason, Stop};

fn status(worker: &Worker) -> Status {
    worker.merge(Status::initial())
}

fn stopped(worker: &Worker) -> Option<Stop> {
    status(worker).worker_stop
}

fn log_lines(rig: &Rig, part: &str) -> usize {
    read(&rig.setup.app_paths.app_log())
        .lines()
        .filter(|line| line.contains(part))
        .count()
}

fn wait_file(rig: &Rig, suffix: &str) -> PathBuf {
    rig.dir.path().join(format!("credentials.json{suffix}"))
}

fn started_with(setup: WorkerSetup) -> Worker {
    let setup = Arc::new(setup);
    Worker::start(
        Arc::clone(&setup),
        Arc::new(ProcessCli::new(setup)),
        Arc::new(|| true),
        Arc::new(|| {}),
    )
}

fn pid_of(rig: &Rig, unit: &str) -> Option<i32> {
    rig.log()
        .iter()
        .find_map(|line| line.strip_prefix(&format!("{unit} start ")))
        .and_then(|pid| pid.parse().ok())
}

fn alive(pid: i32) -> bool {
    unsafe { libc::kill(pid, 0) == 0 }
}

#[test]
fn server_app_043_the_app_runs_the_listener_the_watcher_and_the_dispatch_tick_from_the_recipe() {
    let rig = Rig::new("");
    rig.enrol();
    let worker = rig.worker();

    assert!(eventually(10, || {
        rig.count("listen start") == 1
            && rig.count("watch start") == 1
            && rig.count("dispatch") >= 2
    }));
    assert!(eventually(10, || worker.row().text == "ok"));
    assert!(
        !rig.dir.path().join("home/Library/LaunchAgents").exists(),
        "nothing is installed with launchd"
    );
    drop(worker);
}

#[test]
fn server_app_044_the_worker_directories_are_under_the_root_with_the_cli_linked_in_its_bin() {
    let rig = Rig::new("");
    prepare_base(&rig.setup).unwrap();

    let worker = rig.root.join("worker");
    for name in ["config", "state", "run", "bin"] {
        assert!(worker.join(name).is_dir(), "{name}");
    }
    assert_eq!(
        fs::read_link(worker.join("bin/rumo-cli")).unwrap(),
        rig.setup.cli_source
    );
    assert_eq!(rig.setup.paths, WorkerPaths::new(&rig.root));
}

#[test]
fn server_app_045_the_path_is_the_worker_bin_then_the_configured_entries_then_the_recipe_tail() {
    let paths = WorkerPaths::new(std::path::Path::new("/r"));
    let entries = vec![PathBuf::from("/opt/a"), PathBuf::from("/opt/b")];
    assert_eq!(
        path_value(&paths, &entries, "/usr/bin:/bin"),
        "/r/worker/bin:/opt/a:/opt/b:/usr/bin:/bin"
    );
    assert_eq!(
        fallback_tail(std::path::Path::new("/h")),
        "/h/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
    );
}

#[test]
fn server_app_045_only_the_listed_variables_are_inherited_besides_the_profile_ones() {
    let paths = WorkerPaths::new(std::path::Path::new("/r"));
    let env = worker_env(&paths, &[], "/bin", &|name| Some(format!("v-{name}")));
    let mut names: Vec<&str> = env.iter().map(|(name, _)| name.as_str()).collect();
    names.sort_unstable();
    let mut expected: Vec<&str> = INHERITED.to_vec();
    expected.extend([
        "RUMO_CONFIG_DIR",
        "RUMO_CREDENTIALS_COMMAND",
        "RUMO_PROFILE",
        "RUMO_RUN_DIR",
        "RUMO_STATE_DIR",
        "PATH",
    ]);
    expected.sort_unstable();
    assert_eq!(names, expected);
}

#[test]
fn server_app_045_the_running_processes_get_exactly_that_environment() {
    let rig = Rig::with_entries("", vec![PathBuf::from("/opt/extra")]);
    rig.enrol();
    let worker = rig.worker();
    let env_file = rig.worker_dir().join("listen.env");
    assert!(eventually(10, || env_file.exists() && rig.count("listen start") == 1));
    std::thread::sleep(std::time::Duration::from_millis(100));

    let text = read(&env_file);
    let worker_dir = rig.worker_dir();
    assert!(text.contains("RUMO_PROFILE=server-app"));
    assert!(text.contains(&format!(
        "RUMO_CONFIG_DIR={}",
        worker_dir.join("config").display()
    )));
    assert!(text.contains(&format!(
        "RUMO_STATE_DIR={}",
        worker_dir.join("state").display()
    )));
    assert!(text.contains(&format!(
        "RUMO_RUN_DIR={}",
        worker_dir.join("run").display()
    )));
    assert!(text.contains(&format!(
        "PATH={}:/opt/extra:/usr/bin:/bin",
        worker_dir.join("bin").display()
    )));
    assert!(text.contains("HOME=value-of-HOME"));
    assert!(text.contains("SSH_AUTH_SOCK=value-of-SSH_AUTH_SOCK"));
    assert!(!text.contains("value-of-AWS"));
    drop(worker);
}

#[test]
fn server_app_046_before_enrolment_the_row_says_not_connected_and_nothing_runs() {
    let rig = Rig::new("");
    let worker = rig.worker();

    std::thread::sleep(std::time::Duration::from_millis(800));
    let row = worker.row();
    assert_eq!(row.text, NOT_CONNECTED);
    assert_eq!(row.state, RowState::Off);
    assert!(rig.log().is_empty());
    drop(worker);
}

#[test]
fn server_app_046_a_worker_waits_for_the_api_before_it_starts() {
    let rig = Rig::new("");
    rig.enrol();
    let gate = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let seen = std::sync::Arc::clone(&gate);
    let worker = rig.worker_gated(std::sync::Arc::new(move || {
        seen.load(std::sync::atomic::Ordering::SeqCst)
    }));

    std::thread::sleep(std::time::Duration::from_millis(500));
    assert!(rig.log().is_empty());
    assert_eq!(worker.row().text, "Starting");
    gate.store(true, std::sync::atomic::Ordering::SeqCst);
    assert!(eventually(10, || rig.count("listen start") == 1));
    drop(worker);
}

#[test]
fn server_app_007_the_worker_names_and_folders_never_collide_with_another_install() {
    let first = Rig::new("");
    let second = Rig::new("");
    assert_ne!(first.setup.paths.config(), second.setup.paths.config());
    assert!(first.setup.paths.config().starts_with(&first.root));
    assert!(first.setup.paths.state().starts_with(&first.root));
    assert!(first.setup.paths.run().starts_with(&first.root));
    let env = first.setup.env("/bin");
    let profile = env
        .iter()
        .find(|(name, _)| name == "RUMO_PROFILE")
        .map(|(_, value)| value.as_str());
    assert_eq!(profile, Some("server-app"));
    assert_ne!(profile, Some("default"));
}

#[test]
fn server_app_056_the_row_shows_the_last_tick_and_withholds_secrets() {
    let rig = Rig::new("TICK_STATUS=refused\nTICK_MESSAGE='token abm_Secret99 is wrong machine'");
    rig.enrol();
    let worker = rig.worker();
    assert!(eventually(10, || worker.row().text.starts_with("refused")));
    let row = worker.row();
    assert_eq!(row.state, RowState::Failed);
    assert_eq!(
        row.text,
        "refused \u{2014} token [redacted] is wrong machine"
    );
    drop(worker);

    let rig = Rig::new("TICK_STATUS=error\nTICK_MESSAGE='the board is unreachable'");
    rig.enrol();
    let worker = rig.worker();
    assert!(eventually(10, || worker.row().text.starts_with("error")));
    assert_eq!(worker.row().text, "error \u{2014} the board is unreachable");
    drop(worker);

    let rig = Rig::new("");
    rig.enrol();
    let worker = rig.worker();
    assert!(eventually(10, || worker.row().text == "ok"));
    assert_eq!(worker.row().state, RowState::Running);
    drop(worker);
}

#[test]
fn server_app_056_a_tick_that_found_the_lock_held_keeps_the_previous_row() {
    let rig = Rig::new("TICK_EXIT=75");
    rig.enrol();
    let worker = rig.worker();
    assert!(eventually(10, || rig.count("dispatch") >= 2));
    assert_eq!(worker.row().text, "Starting");
    drop(worker);
}

#[test]
fn server_app_057_a_different_server_url_reruns_the_cli_init_at_start() {
    let rig = Rig::new("");
    rig.enrol();
    fs::create_dir_all(rig.worker_dir().join("config")).unwrap();
    fs::write(
        rig.worker_dir().join("config/server.json"),
        r#"{"url":"http://127.0.0.1:1111"}"#,
    )
    .unwrap();
    let worker = rig.worker();

    assert!(eventually(10, || rig.count("init ") == 1));
    assert_eq!(
        rig.log()
            .iter()
            .find(|line| line.starts_with("init "))
            .unwrap(),
        "init http://127.0.0.1:4799"
    );
    assert!(eventually(10, || rig.count("listen start") == 1));
    drop(worker);
}

#[test]
fn server_app_057_the_same_server_url_does_not_rerun_init() {
    let rig = Rig::new("");
    rig.enrol();
    fs::create_dir_all(rig.worker_dir().join("config")).unwrap();
    fs::write(
        rig.worker_dir().join("config/server.json"),
        r#"{"url":"http://127.0.0.1:4799"}"#,
    )
    .unwrap();
    let worker = rig.worker();

    assert!(eventually(10, || rig.count("listen start") == 1));
    assert_eq!(rig.count("init "), 0);
    drop(worker);
}

#[test]
fn server_app_057_a_failed_init_leaves_the_worker_stopped_with_the_reason() {
    let rig = Rig::new("ACCEPT_TOKEN=abm_other");
    rig.enrol();
    let worker = rig.worker();

    assert!(eventually(10, || stopped(&worker).is_some()));
    let stop = stopped(&worker).unwrap();
    assert_eq!(stop.reason, Reason::Setup);
    assert!(stop.detail.contains("401"), "{}", stop.detail);
    assert_eq!(rig.count("listen start"), 0);
    drop(worker);
}

#[test]
fn server_app_058_quit_terminates_the_processes_then_pauses_the_cards_then_kills_stragglers() {
    let rig = Rig::new("IGNORE_TERM_WATCH=1");
    rig.enrol();
    let mut worker = rig.worker();
    assert!(eventually(10, || {
        rig.count("listen start") == 1 && rig.count("watch start") == 1
    }));
    let watch = pid_of(&rig, "watch").unwrap();

    worker.shutdown();

    let log = rig.log();
    let term = log.iter().position(|line| line == "listen term").unwrap();
    let ignored = log
        .iter()
        .position(|line| line == "watch ignored term")
        .unwrap();
    let pause = log
        .iter()
        .position(|line| line.starts_with("shutdown --grace"))
        .unwrap();
    assert!(term < pause && ignored < pause, "{log:?}");
    assert!(!alive(watch), "the straggler was killed");
    assert!(!alive(pid_of(&rig, "listen").unwrap()));
}

#[test]
fn server_app_058_a_failing_pause_does_not_stop_the_quit() {
    let rig = Rig::new("SHUTDOWN_FAIL=1");
    rig.enrol();
    let mut worker = rig.worker();
    assert!(eventually(10, || rig.count("listen start") == 1));
    worker.shutdown();
    assert!(!alive(pid_of(&rig, "listen").unwrap()));
}

#[test]
fn server_app_018_restart_restarts_the_processes_without_pausing_cards() {
    let rig = Rig::new("");
    rig.enrol();
    let worker = rig.worker();
    assert!(eventually(10, || rig.count("listen start") == 1
        && rig.count("watch start") == 1));

    worker.restart();

    assert!(eventually(10, || rig.count("listen start") == 2
        && rig.count("watch start") == 2));
    assert_eq!(rig.count("shutdown"), 0);
    drop(worker);
}

fn run_wrapper(rig: &Rig, args: &[&str]) -> std::process::Output {
    Command::new("/bin/sh")
        .arg(rig.worker_dir().join("bin/rumo"))
        .args(args)
        .env_clear()
        .output()
        .unwrap()
}

fn with_wrapper(rig: &Rig) {
    rig.enrol();
    let worker = rig.worker();
    assert!(eventually(10, || rig
        .worker_dir()
        .join("bin/rumo")
        .exists()
        && rig.count("listen start") == 1));
    drop(worker);
}

#[test]
fn server_app_059_the_wrapper_refuses_the_managed_commands_with_exit_two() {
    let rig = Rig::new("");
    with_wrapper(&rig);

    for command in REFUSED_COMMANDS {
        let output = run_wrapper(&rig, &[command]);
        assert_eq!(output.status.code(), Some(REFUSED_EXIT_CODE), "{command}");
        assert!(String::from_utf8_lossy(&output.stderr).contains(command));
    }
    for args in [
        &["--profile", "other", "init"][..],
        &["--profile=other", "setup", "--enable"][..],
        &["--dry-run", "self-update"][..],
    ] {
        assert_eq!(run_wrapper(&rig, args).status.code(), Some(2), "{args:?}");
    }
}

#[test]
fn server_app_059_the_wrapper_gives_the_cli_the_worker_environment() {
    let rig = Rig::new("");
    with_wrapper(&rig);

    let output = run_wrapper(&rig, &["echo-env"]);
    assert_eq!(output.status.code(), Some(0));
    let text = String::from_utf8_lossy(&output.stdout).into_owned();
    assert!(text.contains("profile=server-app"), "{text}");
    assert!(text.contains(&format!(
        "config={}",
        rig.worker_dir().join("config").display()
    )));
    assert!(text.contains(&rig.worker_dir().join("bin").display().to_string()));
}

#[test]
fn server_app_059_a_root_with_quotes_and_spaces_still_refuses_and_runs() {
    let rig = Rig::new("");
    let hostile = rig.dir.path().join("it's a \"root\" $(touch pwned)");
    let mut setup = (*rig.setup).clone();
    setup.root = hostile.clone();
    setup.paths = WorkerPaths::new(&hostile);
    setup.run_dir = hostile.join("run");
    prepare_base(&setup).unwrap();
    let env = setup.env("/usr/bin:/bin");
    rumo_server_core::cli_wrapper::install_wrapper(&setup, &env).unwrap();

    let wrapper = setup.paths.wrapper();
    let refused = Command::new("/bin/sh")
        .arg(&wrapper)
        .arg("init")
        .env_clear()
        .output()
        .unwrap();
    assert_eq!(refused.status.code(), Some(2));
    let allowed = Command::new("/bin/sh")
        .arg(&wrapper)
        .arg("echo-env")
        .env_clear()
        .output()
        .unwrap();
    assert_eq!(allowed.status.code(), Some(0));
    assert!(!rig.dir.path().join("pwned").exists());
    assert!(!PathBuf::from("pwned").exists());
}

#[test]
fn server_app_053_no_file_or_argument_of_the_worker_holds_the_secrets() {
    let rig = Rig::new("");
    rig.enrol();
    let worker = rig.worker();
    assert!(eventually(10, || rig.count("listen start") == 1));
    drop(worker);

    fn walk(dir: &std::path::Path, found: &mut Vec<PathBuf>) {
        for entry in fs::read_dir(dir).unwrap().flatten() {
            let path = entry.path();
            if path.is_dir() {
                walk(&path, found);
            } else if !path.is_symlink() {
                found.push(path);
            }
        }
    }
    let mut files = Vec::new();
    walk(&rig.root, &mut files);
    assert!(!files.is_empty());
    for file in files {
        let text = read(&file);
        assert!(!text.contains("abm_good"), "{}", file.display());
        assert!(!text.contains("abk1_good"), "{}", file.display());
    }
    assert!(
        rig.log().iter().all(|line| !line.contains("abm_")),
        "the CLI was given no secret on its command line"
    );
    let script = read(&rig.setup.paths.credentials_script(false));
    assert!(script.contains("--worker-credentials"));
    assert!(!script.contains("--pending"));
    assert!(read(&rig.setup.paths.credentials_script(true)).contains("--pending"));
    let mode = fs::metadata(rig.setup.paths.credentials_script(false))
        .unwrap()
        .permissions()
        .mode();
    assert_eq!(mode & 0o777, 0o755);
}

#[test]
fn server_app_149_a_quit_while_suspended_still_pauses_the_runs_that_go_on() {
    let rig = Rig::new("");
    rig.enrol();
    let mut worker = rig.worker();
    assert!(eventually(10, || rig.count("listen start") == 1));
    worker.suspend();
    assert_eq!(rig.count("shutdown"), 0, "suspending cuts no run");

    worker.shutdown();

    assert_eq!(rig.count("shutdown --grace"), 1, "{:?}", rig.log());
}

#[test]
fn server_app_178_a_read_that_blocks_shows_stopped_after_the_limit_and_starts_once_answered() {
    let rig = Rig::new("");
    rig.enrol();
    fs::write(wait_file(&rig, ".wait"), "").unwrap();
    let started = Instant::now();
    let mut worker = rig.worker();

    sleep(ms(500));
    assert_eq!(worker.row().text, "Starting");
    assert_eq!(stopped(&worker), None);
    let refused = connect_worker(&worker, "abm_good", "abk1_good");
    assert_eq!(
        refused["message"],
        "macOS is waiting for an answer about the Keychain"
    );

    assert!(eventually(10, || stopped(&worker).is_some()));
    assert!(started.elapsed() >= rig.setup.durations.worker_deadline);
    let stop = stopped(&worker).unwrap();
    assert_eq!((stop.reason, stop.refused), (Reason::Keychain, false));
    assert_eq!(worker.row().state, RowState::Failed);
    assert_eq!(
        worker.row().text,
        "Stopped \u{2014} waiting for Keychain access"
    );
    assert!(!status(&worker).worker_up);
    sleep(ms(300));

    fs::remove_file(wait_file(&rig, ".wait")).unwrap();

    assert!(eventually(10, || status(&worker).worker_up));
    assert_eq!(stopped(&worker), None);
    assert!(eventually(10, || rig.count("listen start") >= 1));
    assert_eq!(rig.count("listen start"), 1);
    assert_eq!(log_lines(&rig, "worker stopped (keychain)"), 1);
    assert_eq!(log_lines(&rig, "worker is up again after"), 1);
    worker.shutdown();
}

#[test]
fn server_app_179_quit_does_not_wait_for_a_read_that_is_still_open() {
    let rig = Rig::new("");
    rig.enrol();
    fs::write(wait_file(&rig, ".wait"), "").unwrap();
    let mut worker = rig.worker();
    assert!(eventually(10, || stopped(&worker).is_some()));

    let asked = Instant::now();
    worker.suspend();
    assert_eq!(stopped(&worker), None, "a suspended worker is not stopped");
    worker.shutdown();

    assert!(asked.elapsed() < Duration::from_secs(1));
    fs::remove_file(wait_file(&rig, ".wait")).unwrap();
}

#[test]
fn server_app_180_the_time_does_not_run_while_the_api_is_not_healthy() {
    let mut rig = Rig::new("");
    rig.enrol();
    Arc::make_mut(&mut rig.setup).durations.worker_deadline = Duration::from_secs(5);
    let healthy = Arc::new(AtomicBool::new(false));
    let seen = Arc::clone(&healthy);
    let worker = rig.worker_gated(Arc::new(move || seen.load(Ordering::SeqCst)));

    sleep(rig.setup.durations.worker_deadline + ms(300));
    assert_eq!(stopped(&worker), None);
    healthy.store(true, Ordering::SeqCst);

    let until = Instant::now() + rig.setup.durations.worker_deadline;
    while Instant::now() < until {
        assert_eq!(stopped(&worker), None);
        sleep(ms(20));
    }
    assert!(status(&worker).worker_up);
    drop(worker);
}

#[test]
fn server_app_181_a_mac_with_no_worker_is_never_stopped() {
    let rig = Rig::new("");
    let worker = rig.worker();

    sleep(rig.setup.durations.worker_deadline + ms(300));

    assert_eq!(worker.row().state, RowState::Off);
    assert_eq!(stopped(&worker), None);
    assert_eq!(log_lines(&rig, "worker stopped"), 0);
    drop(worker);
}

struct Refusing {
    inner: Arc<dyn CredentialStore>,
    refused: Arc<AtomicBool>,
    reads: Arc<AtomicUsize>,
}

impl CredentialStore for Refusing {
    fn get(&self, service: &str, account: &str) -> Result<Option<String>, CredentialError> {
        if account == "worker-token" {
            self.reads.fetch_add(1, Ordering::SeqCst);
        }
        if account == "worker-token" && self.refused.load(Ordering::SeqCst) {
            return Err(CredentialError::new("Keychain: User canceled").as_refused());
        }
        self.inner.get(service, account)
    }

    fn set(&self, service: &str, account: &str, value: &str) -> Result<(), CredentialError> {
        self.inner.set(service, account, value)
    }

    fn delete(&self, service: &str, account: &str) -> Result<(), CredentialError> {
        self.inner.delete(service, account)
    }
}

#[test]
fn server_app_182_a_refused_read_is_looked_at_without_asking_and_read_once_it_would_not_ask() {
    let rig = Rig::new("");
    rig.enrol();
    let refused = Arc::new(AtomicBool::new(true));
    let reads = Arc::new(AtomicUsize::new(0));
    let looks = Arc::new(AtomicUsize::new(0));
    let mut setup = (*rig.setup).clone();
    setup.store = Arc::new(Refusing {
        inner: rig.store.clone(),
        refused: Arc::clone(&refused),
        reads: Arc::clone(&reads),
    });
    let (would_ask, seen) = (Arc::clone(&refused), Arc::clone(&looks));
    setup.unasked = Arc::new(move || {
        seen.fetch_add(1, Ordering::SeqCst);
        if would_ask.load(Ordering::SeqCst) {
            Err(LookFailure::WouldAsk)
        } else {
            Ok(())
        }
    });
    let worker = started_with(setup);

    assert!(eventually(10, || looks.load(Ordering::SeqCst) >= 3));
    assert_eq!(reads.load(Ordering::SeqCst), 1);
    let stop = stopped(&worker).unwrap();
    assert_eq!((stop.reason, stop.refused), (Reason::Keychain, true));

    refused.store(false, Ordering::SeqCst);

    assert!(eventually(10, || status(&worker).worker_up));
    assert_eq!(stopped(&worker), None);
    assert_eq!(log_lines(&rig, "worker stopped"), 1);
    drop(worker);
}

#[test]
fn server_app_183_before_the_move_a_refused_read_is_asked_again_only_after_the_long_wait() {
    let rig = Rig::new("");
    rig.enrol();
    let reads = Arc::new(AtomicUsize::new(0));
    let mut setup = (*rig.setup).clone();
    setup.store = Arc::new(Refusing {
        inner: rig.store.clone(),
        refused: Arc::new(AtomicBool::new(true)),
        reads: Arc::clone(&reads),
    });
    setup.can_look = Arc::new(|| false);
    setup.unasked = Arc::new(|| panic!("there is nothing to look at"));
    let started = Instant::now();
    let worker = started_with(setup);

    assert!(eventually(10, || reads.load(Ordering::SeqCst) >= 3));

    assert!(started.elapsed() >= rig.setup.durations.worker_ask_again);
    drop(worker);
}

#[test]
fn server_app_184_a_preparation_that_fails_is_tried_again() {
    let rig = Rig::new("");
    rig.enrol();
    let aside = rig.dir.path().join("aside");
    fs::rename(&rig.setup.cli_source, &aside).unwrap();
    let worker = rig.worker();
    assert!(eventually(10, || stopped(&worker).is_some()));
    assert_eq!(stopped(&worker).unwrap().reason, Reason::Setup);

    fs::rename(&aside, &rig.setup.cli_source).unwrap();

    assert!(eventually(10, || status(&worker).worker_up));
    assert_eq!(stopped(&worker), None);
    drop(worker);
}

#[test]
fn server_app_185_a_process_that_exits_is_tried_again_after_the_quick_restarts_until_it_stays() {
    let mut rig = Rig::new("");
    let durations = &mut Arc::make_mut(&mut rig.setup).durations;
    durations.worker_settled = Duration::from_secs(3);
    // Only the spent restarts may declare the stop, however slowly the shells start.
    durations.worker_deadline = Duration::from_secs(60);
    let access = rig.dir.path().join("access");
    let conf = rig.dir.path().join("resources/cli/board.conf");
    let mut board = fs::OpenOptions::new().append(true).open(conf).unwrap();
    writeln!(board, "LISTEN_NEEDS='{}'", access.display()).unwrap();
    rig.enrol();
    let worker = rig.worker();

    assert!(eventually(10, || rig.count("listen start") >= 6));
    let stop = stopped(&worker).unwrap();
    assert_eq!(stop.reason, Reason::Crash);
    assert_eq!(
        worker.row().text,
        "Stopped \u{2014} it exits when it starts"
    );
    assert!(status(&worker).gave_up.worker);

    fs::write(&access, "").unwrap();

    assert!(eventually(10, || status(&worker).worker_up));
    assert_eq!(stopped(&worker), None);
    assert!(!status(&worker).gave_up.worker);
    assert_eq!(log_lines(&rig, "worker stopped"), 1);
    drop(worker);
}

#[test]
fn server_app_186_the_credentials_mark_of_the_failed_process_gives_the_reason() {
    let mut rig = Rig::new(
        r#"LISTEN_NEEDS=/nonexistent
LISTEN_MARK='{"state":"failed","at":"2026-01-01T00:00:00.000Z","error":"no such item"}'"#,
    );
    // A listener that is slow to exit must not count as settled.
    Arc::make_mut(&mut rig.setup).durations.worker_settled = Duration::from_secs(60);
    rig.enrol();
    let worker = rig.worker();

    assert!(eventually(10, || {
        stopped(&worker).is_some_and(|stop| stop.reason == Reason::Credentials)
    }));
    let stop = stopped(&worker).unwrap();

    assert_eq!(stop.detail, "no such item");
    drop(worker);
}

#[test]
fn server_app_187_the_credentials_command_marks_its_read_without_the_values() {
    let rig = Rig::new("");
    let root = rig.dir.path().join("app-root");
    let host = Host {
        home: rig.dir.path().join("home"),
        login_name: "ines".to_string(),
        root_env: Some(root.clone().into_os_string()),
        overrides: Overrides {
            credential_store_file: Some(rig.dir.path().join("credentials.json")),
            ..Overrides::default()
        },
        build: Build::Debug,
        executable: PathBuf::from("/x/board"),
    };
    let service = host.root().unwrap().keychain_service();
    write_pair(
        rig.store.as_ref(),
        &service,
        false,
        &common::worker::good_pair(),
    )
    .unwrap();
    let mark = root.join("run/worker-credentials.json");
    assert_ne!(service, SERVICE);

    fs::write(wait_file(&rig, ".wait"), "").unwrap();
    std::thread::scope(|scope| {
        let read = scope.spawn(|| run_command(&host, false, &mut Vec::new()));
        assert!(eventually(10, || {
            Mark::read(&mark).is_some_and(|mark| mark.state == MarkState::Asking)
        }));
        fs::remove_file(wait_file(&rig, ".wait")).unwrap();
        assert_eq!(read.join().unwrap(), 0);
    });
    assert_eq!(Mark::read(&mark).unwrap().state, MarkState::Ok);
    assert!(!fs::read_to_string(&mark).unwrap().contains("abm_"));

    fs::write(wait_file(&rig, ".refuse"), "").unwrap();
    assert_eq!(run_command(&host, false, &mut Vec::new()), 1);
    let failed = Mark::read(&mark).unwrap();
    assert_eq!(failed.state, MarkState::Failed);
    assert!(failed.refused);
    assert!(failed.error.unwrap().contains("refuses to be read"));

    fs::remove_file(wait_file(&rig, ".refuse")).unwrap();
    fs::remove_file(wait_file(&rig, "")).unwrap();
    assert_eq!(run_command(&host, false, &mut Vec::new()), 1);
    assert!(!Mark::read(&mark).unwrap().refused, "nothing stored");

    fs::remove_file(&mark).unwrap();
    assert_eq!(run_command(&host, true, &mut Vec::new()), 1);
    assert_eq!(Mark::read(&mark), None, "a pending read writes no mark");
}

fn append_conf(rig: &Rig, line: &str) {
    let conf = rig.dir.path().join("resources/cli/board.conf");
    let mut board = fs::OpenOptions::new().append(true).open(conf).unwrap();
    writeln!(board, "{line}").unwrap();
}

fn asks_while(setup: &mut WorkerSetup, would_ask: &Arc<AtomicBool>) {
    let would_ask = Arc::clone(would_ask);
    setup.unasked = Arc::new(move || {
        if would_ask.load(Ordering::SeqCst) {
            Err(LookFailure::WouldAsk)
        } else {
            Ok(())
        }
    });
}

#[test]
fn server_app_199_a_pair_that_reads_while_a_look_refuses_starts_no_process() {
    let rig = Rig::new("");
    rig.enrol();
    let would_ask = Arc::new(AtomicBool::new(true));
    let mut setup = (*rig.setup).clone();
    asks_while(&mut setup, &would_ask);
    let worker = started_with(setup);

    assert!(eventually(10, || {
        stopped(&worker).is_some_and(|stop| stop.reason == Reason::Keychain && stop.refused)
    }));
    let stop = stopped(&worker).unwrap();
    assert_eq!((stop.reason, stop.refused), (Reason::Keychain, true));
    sleep(rig.setup.durations.worker_retry * 2);
    assert_eq!(rig.log(), Vec::<String>::new());

    would_ask.store(false, Ordering::SeqCst);

    assert!(eventually(10, || status(&worker).worker_up));
    assert_eq!(stopped(&worker), None);
    drop(worker);
}

#[test]
fn server_app_199_a_running_worker_starts_nothing_more_once_a_look_refuses() {
    let rig = Rig::new("");
    rig.enrol();
    let would_ask = Arc::new(AtomicBool::new(false));
    let mut setup = (*rig.setup).clone();
    asks_while(&mut setup, &would_ask);
    let mut worker = started_with(setup);
    assert!(eventually(10, || status(&worker).worker_up
        && rig.count("listen start") == 1));

    would_ask.store(true, Ordering::SeqCst);

    assert!(eventually(10, || {
        stopped(&worker).is_some_and(|stop| stop.reason == Reason::Keychain && stop.refused)
    }));
    assert_eq!(stopped(&worker).unwrap().reason, Reason::Keychain);
    assert!(!alive(pid_of(&rig, "listen").unwrap()));
    let started = rig.log().len();
    sleep(rig.setup.durations.worker_retry * 3);
    assert_eq!(rig.log().len(), started, "{:?}", rig.log());
    assert_eq!(rig.count("shutdown"), 0, "the runs go on");

    worker.shutdown();
    assert_eq!(rig.count("shutdown --grace"), 1, "{:?}", rig.log());
}

#[test]
fn server_app_200_an_exit_marked_asking_ends_the_restarts_until_a_look_allows_a_start() {
    let rig = Rig::new(r#"LISTEN_MARK='{"state":"asking","at":"2026-01-01T00:00:00.000Z"}'"#);
    let access = rig.dir.path().join("access");
    append_conf(&rig, &format!("LISTEN_NEEDS='{}'", access.display()));
    rig.enrol();
    let allowed = Arc::new(AtomicBool::new(false));
    let mut setup = (*rig.setup).clone();
    let stub_log = rig.worker_dir().join("stub.log");
    let seen = Arc::clone(&allowed);
    setup.unasked = Arc::new(move || {
        if !seen.load(Ordering::SeqCst) && read(&stub_log).contains("listen start") {
            Err(LookFailure::WouldAsk)
        } else {
            Ok(())
        }
    });
    let worker = started_with(setup);

    assert!(eventually(10, || {
        stopped(&worker).is_some_and(|stop| stop.reason == Reason::Keychain && stop.refused)
    }));
    assert_eq!(stopped(&worker).unwrap().reason, Reason::Keychain);
    let started = rig.log().len();
    sleep(rig.setup.durations.worker_retry * 3);
    assert_eq!(rig.log().len(), started, "{:?}", rig.log());
    assert_eq!(rig.count("listen start"), 1);

    fs::write(&access, "").unwrap();
    allowed.store(true, Ordering::SeqCst);

    assert!(eventually(10, || status(&worker).worker_up));
    assert_eq!(stopped(&worker), None);
    drop(worker);
}

#[test]
fn server_app_200_a_refused_mark_waits_as_a_refused_read_where_nothing_can_be_looked_at() {
    let rig = Rig::new(
        r#"LISTEN_NEEDS=/nonexistent
LISTEN_MARK='{"state":"failed","at":"2026-01-01T00:00:00.000Z","error":"User canceled","refused":true}'"#,
    );
    rig.enrol();
    let mut setup = (*rig.setup).clone();
    setup.can_look = Arc::new(|| false);
    setup.durations.worker_ask_again = ms(4000);
    let asked = Instant::now();
    let worker = started_with(setup);

    assert!(eventually(10, || {
        stopped(&worker).is_some_and(|stop| stop.reason == Reason::Keychain && stop.refused)
    }));
    let stop = stopped(&worker).unwrap();
    assert_eq!((stop.reason, stop.refused), (Reason::Keychain, true));
    assert_eq!(rig.count("listen start"), 1);
    assert!(eventually(10, || rig.count("listen start") == 2));
    assert!(asked.elapsed() >= ms(4000));
    drop(worker);
}

#[test]
fn server_app_200_an_init_the_keychain_refused_is_not_tried_as_a_failed_preparation() {
    let rig = Rig::new("");
    rig.enrol();
    let calls = rig.dir.path().join("calls");
    fs::write(
        &rig.setup.executable,
        format!(
            "#!/bin/sh\necho call >> '{}'\nmkdir -p '{}'\nprintf '%s' '{}' > '{}'\nexit 1\n",
            calls.display(),
            rig.root.join("run").display(),
            r#"{"state":"failed","at":"2026-01-01T00:00:00.000Z","refused":true}"#,
            rig.setup.app_paths.credentials_mark().display(),
        ),
    )
    .unwrap();
    let mut setup = (*rig.setup).clone();
    setup.can_look = Arc::new(|| false);
    setup.durations.worker_ask_again = Duration::from_secs(60);
    let worker = started_with(setup);

    assert!(eventually(10, || stopped(&worker).is_some()));
    let stop = stopped(&worker).unwrap();
    assert_eq!((stop.reason, stop.refused), (Reason::Keychain, true));
    sleep(rig.setup.durations.worker_retry * 3);
    assert_eq!(read(&calls).lines().count(), 1);
    drop(worker);
}

#[test]
fn server_app_201_an_answer_that_comes_after_a_suspend_starts_nothing() {
    let rig = Rig::new("");
    rig.enrol();
    fs::write(wait_file(&rig, ".wait"), "").unwrap();
    let worker = rig.worker();
    sleep(ms(200));

    worker.suspend();
    fs::remove_file(wait_file(&rig, ".wait")).unwrap();
    sleep(ms(700));

    assert_eq!(rig.log(), Vec::<String>::new());
    worker.resume();
    assert!(eventually(10, || status(&worker).worker_up));
    drop(worker);
}

#[test]
fn server_app_202_a_mark_left_before_a_start_does_not_explain_its_exit() {
    let rig = Rig::new("LISTEN_NEEDS=/nonexistent");
    rig.enrol();
    let mut setup = (*rig.setup).clone();
    setup.durations.restart_delays = vec![ms(1000), ms(100), ms(100)];
    // Only the spent restarts may declare the stop, however slowly the shells run.
    setup.durations.worker_deadline = Duration::from_secs(60);
    setup.durations.worker_settled = Duration::from_secs(60);
    let worker = started_with(setup);
    assert!(eventually(10, || log_lines(&rig, "crash 1 will restart") == 1));

    Mark::write(
        &rig.setup.app_paths.credentials_mark(),
        MarkState::Asking,
        None,
        false,
    )
    .unwrap();

    assert!(eventually(20, || {
        log_lines(&rig, "gave up after 4 crashes") == 1 && stopped(&worker).is_some()
    }));
    assert_eq!(stopped(&worker).unwrap().reason, Reason::Crash);
    assert_eq!(
        log_lines(&rig, "crash 1 will restart"),
        1,
        "the restarts went on"
    );
    drop(worker);
}

const NO_ANSWER: &str = "Keychain helper: it could not start";

fn no_answer() -> Result<(), LookFailure> {
    Err(LookFailure::NoAnswer(NO_ANSWER.to_string()))
}

#[test]
fn server_app_204_a_running_worker_whose_look_gets_no_answer_stays_up_and_ticks() {
    let rig = Rig::new("");
    rig.enrol();
    let failing = Arc::new(AtomicBool::new(false));
    let mut setup = (*rig.setup).clone();
    let seen = Arc::clone(&failing);
    setup.unasked = Arc::new(move || {
        if seen.load(Ordering::SeqCst) {
            no_answer()
        } else {
            Ok(())
        }
    });
    let worker = started_with(setup);
    assert!(eventually(10, || status(&worker).worker_up
        && rig.count("listen start") == 1));

    failing.store(true, Ordering::SeqCst);
    let ticks = rig.count("dispatch");

    assert!(eventually(10, || rig.count("dispatch") >= ticks + 2));
    assert_eq!(stopped(&worker), None);
    assert!(status(&worker).worker_up);
    assert_eq!(rig.count("listen start"), 1);
    assert!(alive(pid_of(&rig, "listen").unwrap()));
    assert_eq!(log_lines(&rig, NO_ANSWER), 1);
    drop(worker);
}

#[test]
fn server_app_204_a_first_start_whose_look_gets_no_answer_comes_up() {
    let rig = Rig::new("");
    rig.enrol();
    let mut setup = (*rig.setup).clone();
    setup.unasked = Arc::new(no_answer);
    let worker = started_with(setup);

    assert!(eventually(10, || status(&worker).worker_up));
    assert_eq!(stopped(&worker), None);
    drop(worker);
}

#[test]
fn server_app_204_after_a_refusal_a_look_that_gets_no_answer_starts_nothing() {
    let rig = Rig::new("");
    rig.enrol();
    let looks = Arc::new(AtomicUsize::new(0));
    let mut setup = (*rig.setup).clone();
    let seen = Arc::clone(&looks);
    setup.unasked = Arc::new(move || match seen.fetch_add(1, Ordering::SeqCst) {
        0 => Err(LookFailure::WouldAsk),
        _ => no_answer(),
    });
    let worker = started_with(setup);

    assert!(eventually(10, || looks.load(Ordering::SeqCst) >= 4
        && stopped(&worker).is_some()));
    let stop = stopped(&worker).unwrap();
    assert_eq!((stop.reason, stop.refused), (Reason::Keychain, true));
    assert_eq!(stop.detail, LookFailure::WouldAsk.to_string());
    assert_eq!(rig.log(), Vec::<String>::new());
    drop(worker);
}

#[test]
fn server_app_204_a_look_in_flight_holds_no_supervision_back() {
    let rig = Rig::new("");
    rig.enrol();
    let hanging = Arc::new(AtomicBool::new(false));
    let held = Arc::new(AtomicBool::new(false));
    let mut setup = (*rig.setup).clone();
    let (hang, holds) = (Arc::clone(&hanging), Arc::clone(&held));
    setup.unasked = Arc::new(move || {
        while hang.load(Ordering::SeqCst) {
            holds.store(true, Ordering::SeqCst);
            sleep(ms(5));
        }
        Ok(())
    });
    let worker = started_with(setup);
    assert!(eventually(10, || status(&worker).worker_up
        && rig.count("listen start") == 1));

    hanging.store(true, Ordering::SeqCst);
    assert!(eventually(10, || held.load(Ordering::SeqCst)));
    let listen = pid_of(&rig, "listen").unwrap();
    assert_eq!(unsafe { libc::kill(listen, libc::SIGKILL) }, 0);

    assert!(eventually(10, || log_lines(&rig, "crash 1 will restart") == 1));
    assert_eq!(rig.count("listen start"), 1);
    hanging.store(false, Ordering::SeqCst);
    assert!(eventually(10, || rig.count("listen start") == 2));
    drop(worker);
}

const REFUSED_TICK: &str = r#"TICK_STATUS=error
TICK_MARK='{"state":"failed","at":"2026-01-01T00:00:00.000Z","error":"User canceled","refused":true}'"#;

fn a_refused_tick_ends_the_ticks(change: impl FnOnce(&mut WorkerSetup)) {
    let rig = Rig::new(REFUSED_TICK);
    rig.enrol();
    let mut setup = (*rig.setup).clone();
    setup.durations.worker_ask_again = Duration::from_secs(60);
    change(&mut setup);
    let worker = started_with(setup);

    assert!(eventually(10, || {
        stopped(&worker).is_some_and(|stop| stop.reason == Reason::Keychain && stop.refused)
    }));
    // Three of the stub's one-second ticks.
    sleep(Duration::from_secs(3));
    assert_eq!(rig.count("dispatch"), 1, "{:?}", rig.log());
    assert!(pid_of(&rig, "listen").is_none_or(|pid| !alive(pid)));
    assert_eq!(rig.count("shutdown"), 0, "the runs go on");
    drop(worker);
}

#[test]
fn server_app_206_a_refused_tick_ends_the_ticks_where_nothing_can_be_looked_at() {
    a_refused_tick_ends_the_ticks(|setup| setup.can_look = Arc::new(|| false));
}

#[test]
fn server_app_206_a_refused_tick_ends_the_ticks_while_looks_get_no_answer() {
    a_refused_tick_ends_the_ticks(|setup| setup.unasked = Arc::new(no_answer));
}

#[test]
fn server_app_206_a_tick_the_api_refused_is_not_taken_for_the_keychain() {
    let rig = Rig::new(&REFUSED_TICK.replace("TICK_STATUS=error", "TICK_STATUS=refused"));
    rig.enrol();
    let worker = rig.worker();

    assert!(eventually(10, || rig.count("dispatch") >= 3));
    assert_eq!(stopped(&worker), None);
    assert_eq!(
        log_lines(&rig, "worker-listen started"),
        1,
        "nothing was restarted"
    );
    drop(worker);
}

#[test]
fn server_app_206_a_mark_left_before_a_tick_does_not_explain_its_error() {
    let rig = Rig::new("TICK_STATUS=error");
    rig.enrol();
    let worker = rig.worker();
    let tick = rig.setup.run_dir.join("worker-dispatch.pid");
    assert!(eventually(10, || rig.count("dispatch") >= 1 && !tick.exists()));
    let ticks = rig.count("dispatch");

    Mark::write(
        &rig.setup.app_paths.credentials_mark(),
        MarkState::Failed,
        Some("User canceled"),
        true,
    )
    .unwrap();

    assert!(eventually(10, || rig.count("dispatch") >= ticks + 2));
    assert_eq!(stopped(&worker), None);
    assert_eq!(
        log_lines(&rig, "worker-listen started"),
        1,
        "nothing was restarted"
    );
    drop(worker);
}

#[test]
fn server_app_206_a_tick_that_starts_leaves_the_mark_of_a_listener_that_has_not_exited() {
    let mut rig = Rig::new(
        r#"LISTEN_NEEDS=/nonexistent
LISTEN_LINGER=1.5
LISTEN_MARK='{"state":"failed","at":"2026-01-01T00:00:00.000Z","error":"no such item"}'"#,
    );
    // Only the spent restarts declare the stop, so the reason is the one an exit read.
    Arc::make_mut(&mut rig.setup).durations.worker_deadline = Duration::from_secs(60);
    Arc::make_mut(&mut rig.setup).durations.worker_settled = Duration::from_secs(60);
    rig.enrol();
    let worker = rig.worker();

    assert!(eventually(30, || stopped(&worker).is_some()));
    assert_eq!(stopped(&worker).unwrap().reason, Reason::Credentials);
    assert!(rig.count("dispatch") > 4, "ticks started while it lingered");
    drop(worker);
}
