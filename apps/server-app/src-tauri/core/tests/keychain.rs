mod common;

use std::collections::BTreeMap;
use std::fs;
use std::io::{BufRead, BufReader};
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant};

use common::Bed;
use common::worker::{Rig, eventually, good_pair};
use rumo_server_core::cli_run::WorkerCli;
use rumo_server_core::credential_flow::{read_pair, write_pair};
use rumo_server_core::credentials::{
    ACCOUNTS, CredentialError, CredentialStore, FIRST_PASSKEY_ADDED, FileStore,
    PENDING_WORKER_TOKEN, SIGNUP_TOKEN, WORKER_DATA_KEY, WORKER_TOKEN,
};
use rumo_server_core::enrol::{Enrolment, Lifecycle};
use rumo_server_core::keychain_helper::{
    Helper, HelperStore, LookFailure, Move, Readiness, WORKER_ACCOUNTS, digest, helper_record,
    installed_helper, is_damaged, move_to_helper, moved_marker, moved_service, open_store,
    readable_unasked,
};
use rumo_server_core::keychain_protocol::{
    ACCOUNTS as HELPER_ACCOUNTS, EXIT_ABSENT, EXIT_OK, EXIT_REFUSED, EXIT_USAGE, EXIT_WOULD_ASK,
    Items, MAX_VALUE_BYTES, SERVICE, frame, run,
};
use rumo_server_core::log_file::{AppLog, LogFile};
use rumo_server_core::overrides::Overrides;
use rumo_server_core::paths::{IDENTIFIER, Root};
use rumo_server_core::quitting::Quitting;
use rumo_server_core::recipe::{self, Recipe};
use rumo_server_core::status::RowState;
use rumo_server_core::worker::Worker;

#[derive(Default)]
struct Faults {
    read: Mutex<Option<&'static str>>,
    write: Mutex<Option<&'static str>>,
}

struct Shared {
    inner: Arc<FileStore>,
    faults: Arc<Faults>,
}

fn refused() -> CredentialError {
    CredentialError::new("User canceled the operation")
}

impl CredentialStore for Shared {
    fn get(&self, service: &str, account: &str) -> Result<Option<String>, CredentialError> {
        if *self.faults.read.lock().unwrap() == Some(account) {
            return Err(refused());
        }
        self.inner.get(service, account)
    }

    fn set(&self, service: &str, account: &str, value: &str) -> Result<(), CredentialError> {
        if *self.faults.write.lock().unwrap() == Some(account) {
            return Err(refused());
        }
        self.inner.set(service, account, value)
    }

    fn delete(&self, service: &str, account: &str) -> Result<(), CredentialError> {
        self.inner.delete(service, account)
    }
}

struct Moving {
    bed: Bed,
    old: Arc<FileStore>,
    new: Arc<FileStore>,
    old_faults: Arc<Faults>,
    new_faults: Arc<Faults>,
    store: HelperStore,
    service: String,
}

impl Moving {
    fn new() -> Moving {
        let bed = Bed::new();
        let root = bed.default_root();
        fs::create_dir_all(root.path()).unwrap();
        let old = Arc::new(FileStore::new(bed.dir.path().join("old.json")));
        let new = Arc::new(FileStore::new(bed.dir.path().join("new.json")));
        let old_faults = Arc::new(Faults::default());
        let new_faults = Arc::new(Faults::default());
        let store = HelperStore::new(
            Box::new(Shared {
                inner: Arc::clone(&old),
                faults: Arc::clone(&old_faults),
            }),
            Box::new(Shared {
                inner: Arc::clone(&new),
                faults: Arc::clone(&new_faults),
            }),
            root.path(),
        );
        Moving {
            service: root.keychain_service(),
            bed,
            old,
            new,
            old_faults,
            new_faults,
            store,
        }
    }

    fn old_value(&self, account: &str) -> Option<String> {
        self.old.get(&self.service, account).unwrap()
    }

    fn new_value(&self, account: &str) -> Option<String> {
        self.new
            .get(&moved_service(&self.service), account)
            .unwrap()
    }

    fn put_old(&self, account: &str, value: &str) {
        self.old.set(&self.service, account, value).unwrap();
    }

    fn put_new(&self, account: &str, value: &str) {
        self.new
            .set(&moved_service(&self.service), account, value)
            .unwrap();
    }

    fn read(&self, account: &str) -> Option<String> {
        self.store.get(&self.service, account).unwrap()
    }

    fn run(&self) -> Result<Move, CredentialError> {
        self.store.move_items(&self.service)
    }
}

#[test]
fn server_app_112_the_move_takes_every_old_item_the_pending_pair_included_and_keeps_the_old_ones() {
    let moving = Moving::new();
    for account in ACCOUNTS {
        moving.put_old(account, &format!("old-{account}"));
    }

    assert_eq!(moving.run().unwrap(), Move::Done(ACCOUNTS.len()));

    for account in ACCOUNTS {
        let expected = Some(format!("old-{account}"));
        assert_eq!(moving.new_value(account), expected);
        assert_eq!(moving.old_value(account), expected);
        assert_eq!(moving.read(account), expected);
    }
    assert_eq!(
        moving.new_value(PENDING_WORKER_TOKEN).as_deref(),
        Some("old-worker-token.pending")
    );
}

#[test]
fn server_app_112_the_first_move_takes_the_old_value_and_after_it_the_new_item_wins() {
    let moving = Moving::new();
    moving.put_old(WORKER_TOKEN, "old");
    moving.put_new(WORKER_TOKEN, "left-by-an-earlier-try");

    assert_eq!(moving.run().unwrap(), Move::Done(1));
    assert_eq!(moving.read(WORKER_TOKEN).as_deref(), Some("old"));

    moving.put_old(WORKER_TOKEN, "renewed-by-the-older-version");
    assert_eq!(moving.run().unwrap(), Move::Before);
    assert_eq!(moving.read(WORKER_TOKEN).as_deref(), Some("old"));
}

#[test]
fn server_app_112_new_items_alone_are_kept_and_an_empty_move_is_done() {
    let moving = Moving::new();
    moving.put_new(WORKER_TOKEN, "new-only");
    assert_eq!(moving.run().unwrap(), Move::Done(0));
    assert_eq!(moving.read(WORKER_TOKEN).as_deref(), Some("new-only"));

    let empty = Moving::new();
    assert_eq!(empty.run().unwrap(), Move::Done(0));
    assert_eq!(empty.read(WORKER_TOKEN), None);
    empty
        .store
        .set(&empty.service, WORKER_TOKEN, "first")
        .unwrap();
    assert_eq!(empty.new_value(WORKER_TOKEN).as_deref(), Some("first"));
    assert_eq!(empty.old_value(WORKER_TOKEN), None);
}

#[test]
fn server_app_113_a_refused_read_or_a_failed_write_leaves_the_old_items_in_use_until_a_later_try() {
    for fail_read in [true, false] {
        let moving = Moving::new();
        moving.put_old(WORKER_TOKEN, "token");
        moving.put_old(WORKER_DATA_KEY, "key");
        let faults = if fail_read {
            &moving.old_faults.read
        } else {
            &moving.new_faults.write
        };
        *faults.lock().unwrap() = Some(WORKER_DATA_KEY);

        assert!(moving.run().is_err());

        assert_eq!(moving.read(WORKER_TOKEN).as_deref(), Some("token"));
        moving
            .store
            .set(&moving.service, WORKER_TOKEN, "renewed")
            .unwrap();
        assert_eq!(moving.old_value(WORKER_TOKEN).as_deref(), Some("renewed"));

        let faults = if fail_read {
            &moving.old_faults.read
        } else {
            &moving.new_faults.write
        };
        *faults.lock().unwrap() = None;
        assert_eq!(moving.run().unwrap(), Move::Done(2));
        assert_eq!(moving.read(WORKER_TOKEN).as_deref(), Some("renewed"));
        assert_eq!(moving.read(WORKER_DATA_KEY).as_deref(), Some("key"));
    }
}

#[test]
fn server_app_114_after_the_move_a_write_goes_to_the_new_items_and_a_delete_to_both() {
    let moving = Moving::new();
    moving.put_old(WORKER_TOKEN, "old");
    moving.run().unwrap();

    moving
        .store
        .set(&moving.service, WORKER_TOKEN, "renewed")
        .unwrap();
    assert_eq!(moving.old_value(WORKER_TOKEN).as_deref(), Some("old"));
    assert_eq!(moving.new_value(WORKER_TOKEN).as_deref(), Some("renewed"));

    moving.store.delete(&moving.service, WORKER_TOKEN).unwrap();
    assert_eq!(moving.old_value(WORKER_TOKEN), None);
    assert_eq!(moving.new_value(WORKER_TOKEN), None);
}

#[test]
fn server_app_114_with_no_helper_and_no_marker_a_delete_removes_the_new_items_itself() {
    let moving = Moving::new();
    let target = moved_service(&moving.service);
    moving.put_old(WORKER_TOKEN, "old");
    moving
        .old
        .set(&target, WORKER_TOKEN, "left-behind")
        .unwrap();

    moving.store.delete(&moving.service, WORKER_TOKEN).unwrap();

    assert_eq!(moving.old_value(WORKER_TOKEN), None);
    assert_eq!(moving.old.get(&target, WORKER_TOKEN).unwrap(), None);
}

#[test]
fn server_app_114_once_the_helper_exists_a_delete_goes_through_it() {
    let moving = Moving::new();
    let root = moving.bed.default_root();
    fs::create_dir_all(installed_helper(root.path()).parent().unwrap()).unwrap();
    fs::write(installed_helper(root.path()), "").unwrap();
    moving.put_new(FIRST_PASSKEY_ADDED, "1");

    moving
        .store
        .delete(&moving.service, FIRST_PASSKEY_ADDED)
        .unwrap();

    assert_eq!(moving.new_value(FIRST_PASSKEY_ADDED), None);
}

#[test]
fn server_app_112_an_empty_old_item_is_not_moved_and_does_not_stop_the_move() {
    let moving = Moving::new();
    moving.put_old(SIGNUP_TOKEN, "");
    moving.put_old(WORKER_TOKEN, "token");

    assert_eq!(moving.run().unwrap(), Move::Done(1));
    assert_eq!(moving.new_value(SIGNUP_TOKEN), None);
}

struct Unanswered {
    asked: mpsc::Sender<()>,
    answer: Mutex<mpsc::Receiver<()>>,
}

impl CredentialStore for Unanswered {
    fn get(&self, _: &str, _: &str) -> Result<Option<String>, CredentialError> {
        let _ = self.asked.send(());
        let _ = self.answer.lock().unwrap().recv();
        Ok(None)
    }

    fn set(&self, _: &str, _: &str, _: &str) -> Result<(), CredentialError> {
        Ok(())
    }

    fn delete(&self, _: &str, _: &str) -> Result<(), CredentialError> {
        Ok(())
    }
}

#[test]
fn server_app_119_while_the_move_waits_for_its_dialog_other_calls_say_so_instead_of_waiting() {
    let bed = Bed::new();
    let root = bed.default_root();
    fs::create_dir_all(root.path()).unwrap();
    let (asked, was_asked) = mpsc::channel();
    let (answer, answered) = mpsc::channel();
    let store = Arc::new(HelperStore::new(
        Box::new(Unanswered {
            asked,
            answer: Mutex::new(answered),
        }),
        Box::new(FileStore::new(bed.dir.path().join("new.json"))),
        root.path(),
    ));
    let mover = Arc::clone(&store);
    let moving = std::thread::spawn(move || mover.move_items("svc"));
    was_asked.recv().unwrap();

    let started = Instant::now();
    for refused in [
        store.set("svc", SIGNUP_TOKEN, "value"),
        store.delete("svc", SIGNUP_TOKEN),
        store.get("svc", SIGNUP_TOKEN).map(|_| ()),
    ] {
        let error = refused.unwrap_err().to_string();
        assert!(error.contains("waiting for an answer"), "{error}");
    }
    assert!(started.elapsed() < Duration::from_secs(10));

    drop(answer);
    moving.join().unwrap().unwrap();
    store.set("svc", SIGNUP_TOKEN, "value").unwrap();
}

#[test]
fn server_app_113_nothing_is_moved_while_the_helper_cannot_be_installed() {
    let moving = Moving::new();
    let root = moving.bed.default_root();
    let helper = Helper::new(
        installed_helper(root.path()),
        moving.bed.dir.path().join("none"),
    );
    let log = AppLog::new(LogFile::new(moving.bed.dir.path().join("app.log")));

    move_to_helper(&helper, &moving.store, &moving.service, &log);

    assert!(!moving.store.moved());
    moving
        .store
        .set(&moving.service, WORKER_TOKEN, "kept")
        .unwrap();
    assert_eq!(moving.old_value(WORKER_TOKEN).as_deref(), Some("kept"));
}

#[test]
fn server_app_113_a_helper_that_cannot_run_leaves_the_old_items_in_use_and_no_marker() {
    let moving = Moving::new();
    let root = moving.bed.default_root();
    let program = installed_helper(root.path());
    fs::create_dir_all(program.parent().unwrap()).unwrap();
    let body = "#!/bin/sh\nkill -9 $$\n";
    fs::write(&program, body).unwrap();
    fs::set_permissions(&program, fs::Permissions::from_mode(0o700)).unwrap();
    fs::write(helper_record(root.path()), digest(body.as_bytes())).unwrap();
    let helper = Helper::new(program, moving.bed.dir.path().join("none"));
    let log_file = moving.bed.dir.path().join("app.log");
    let log = AppLog::new(LogFile::new(log_file.clone()));

    move_to_helper(&helper, &moving.store, &moving.service, &log);

    assert!(!moving.store.moved());
    let text = fs::read_to_string(log_file).unwrap();
    assert!(text.contains("Keychain items not moved"), "{text}");
    assert!(text.contains("stopped by a signal"), "{text}");
}

#[test]
fn server_app_117_only_proof_of_damage_condemns_the_installed_copy() {
    let hash = digest(b"helper");
    let unasked = || panic!("a record makes codesign unnecessary");

    assert!(!is_damaged(b"helper", Some(&hash), unasked));
    assert!(is_damaged(b"changed", Some(&hash), unasked));
    assert!(is_damaged(b"helper", None, || Some(false)));
    assert!(!is_damaged(b"helper", None, || Some(true)));
    assert!(!is_damaged(b"helper", None, || None));
}

#[test]
#[should_panic(expected = "the Keychain service of the installed app")]
fn server_app_122_a_test_build_cannot_open_the_installed_apps_keychain_service() {
    let bed = Bed::new();
    open_store(&Overrides::default(), &bed.default_root(), bed.dir.path());
}

#[test]
fn server_app_113_the_worker_runs_the_move_before_it_first_reads_the_pair() {
    let rig = Rig::new("");
    let mut setup = (*rig.setup).clone();
    let store = Arc::clone(&rig.store);
    setup.move_credentials = Arc::new(move || {
        write_pair(store.as_ref(), common::worker::SERVICE, false, &good_pair()).unwrap();
    });
    assert_eq!(
        read_pair(rig.store.as_ref(), common::worker::SERVICE, false).unwrap(),
        None
    );
    let setup = Arc::new(setup);
    let worker = Worker::start(
        Arc::clone(&setup),
        Arc::new(rumo_server_core::cli_run::ProcessCli::new(setup)),
        Arc::new(|| false),
        Arc::new(|| {}),
    );

    assert!(eventually(5, || worker.row().state == RowState::Starting));
}

#[test]
fn server_app_120_quitting_does_not_wait_for_a_read_that_is_never_answered() {
    let rig = Rig::new("");
    let mut setup = (*rig.setup).clone();
    let (asked, was_asked) = mpsc::channel();
    let (_keep, answered) = mpsc::channel();
    setup.store = Arc::new(Unanswered {
        asked,
        answer: Mutex::new(answered),
    });
    let setup = Arc::new(setup);
    let mut worker = Worker::start(
        Arc::clone(&setup),
        Arc::new(rumo_server_core::cli_run::ProcessCli::new(setup)),
        Arc::new(|| true),
        Arc::new(|| {}),
    );
    was_asked.recv().unwrap();

    let started = Instant::now();
    worker.shutdown();

    assert!(started.elapsed() < Duration::from_secs(5));
}

#[derive(Default)]
struct Fake {
    values: BTreeMap<(String, String), Vec<u8>>,
    quiet: bool,
    locked: bool,
}

impl Items for Fake {
    fn get(&mut self, service: &str, account: &str) -> Result<Option<Vec<u8>>, i32> {
        if self.locked {
            return Err(if self.quiet { -25293 } else { -128 });
        }
        Ok(self.values.get(&(service.into(), account.into())).cloned())
    }

    fn set(&mut self, service: &str, account: &str, value: &[u8]) -> Result<(), i32> {
        self.values
            .insert((service.into(), account.into()), value.to_vec());
        Ok(())
    }

    fn delete(&mut self, service: &str, account: &str) -> Result<(), i32> {
        self.values.remove(&(service.into(), account.into()));
        Ok(())
    }

    fn refuse_prompts(&mut self) -> Result<(), i32> {
        self.quiet = true;
        Ok(())
    }
}

fn set(items: &mut Fake, service: &str, value: &[u8]) -> i32 {
    ask(items, &["set", service, WORKER_TOKEN], &frame(value)).0
}

fn ask(items: &mut Fake, args: &[&str], input: &[u8]) -> (i32, Vec<u8>) {
    let args: Vec<String> = args.iter().map(|arg| arg.to_string()).collect();
    let mut out = Vec::new();
    let mut err = Vec::new();
    let code = run(&args, &mut &input[..], &mut out, &mut err, items);
    (code, out)
}

#[test]
fn server_app_115_the_helper_answers_only_for_its_own_service_and_the_six_accounts() {
    assert_eq!(SERVICE, format!("{IDENTIFIER}.v2"));
    assert_eq!(HELPER_ACCOUNTS, ACCOUNTS);
    let mut items = Fake::default();
    let rooted = format!("{SERVICE}.root:/tmp/elsewhere");
    for service in [SERVICE, rooted.as_str()] {
        assert_eq!(set(&mut items, service, b"v"), EXIT_OK);
    }
    for command in ["get", "set", "delete", "check"] {
        for (service, account) in [
            (IDENTIFIER, WORKER_TOKEN),
            ("dev.mloureiro.rumo-server.v20", WORKER_TOKEN),
            ("dev.mloureiro.rumo-server.v2.root:", WORKER_TOKEN),
            ("com.apple.account", WORKER_TOKEN),
            (SERVICE, "another-account"),
        ] {
            let (code, out) = ask(&mut items, &[command, service, account], &frame(b"v"));
            assert_eq!(code, EXIT_REFUSED, "{command} {service}");
            assert!(out.is_empty());
        }
    }
    assert_eq!(ask(&mut items, &["list", SERVICE], b"").0, EXIT_USAGE);
    assert_eq!(items.values.len(), 2);
}

#[test]
fn server_app_115_values_pass_unchanged_and_check_says_when_a_read_would_ask() {
    let mut items = Fake::default();
    for value in [&b"token\n"[..], b" two\nlines \r\n", b"7\nx"] {
        assert_eq!(set(&mut items, SERVICE, value), EXIT_OK);
        assert_eq!(
            ask(&mut items, &["get", SERVICE, WORKER_TOKEN], b""),
            (EXIT_OK, value.to_vec())
        );
    }
    let long = vec![b'a'; MAX_VALUE_BYTES + 1];
    assert_eq!(set(&mut items, SERVICE, &long), EXIT_REFUSED);
    for incomplete in [
        &b""[..],
        b"0\n",
        b"5",
        b"5\n",
        b"5\nabc",
        b"2\nabc",
        b"secret",
    ] {
        assert_eq!(
            ask(&mut items, &["set", SERVICE, WORKER_TOKEN], incomplete).0,
            EXIT_REFUSED,
            "{} bytes",
            incomplete.len()
        );
    }
    assert_eq!(
        ask(&mut items, &["get", SERVICE, WORKER_TOKEN], b""),
        (EXIT_OK, b"7\nx".to_vec())
    );
    assert_eq!(
        ask(&mut items, &["get", SERVICE, WORKER_DATA_KEY], b"").0,
        EXIT_ABSENT
    );
    assert_eq!(
        ask(&mut items, &["check", SERVICE, WORKER_TOKEN], b""),
        (EXIT_OK, Vec::new())
    );
    items.locked = true;
    assert_eq!(
        ask(&mut items, &["check", SERVICE, WORKER_TOKEN], b"").0,
        EXIT_WOULD_ASK
    );
}

#[test]
fn server_app_115_the_built_helper_states_its_version_and_refuses_before_it_reads_anything() {
    let program = env!("CARGO_BIN_EXE_rumo-keychain");
    let version = Command::new(program).arg("version").output().unwrap();
    assert_eq!(version.stdout, b"1\n");
    let refused = Command::new(program)
        .args(["get", "com.example.not-rumo", WORKER_TOKEN])
        .output()
        .unwrap();
    assert_eq!(refused.status.code(), Some(EXIT_REFUSED));
    assert!(refused.stdout.is_empty());
}

fn gone(pid: i32) -> bool {
    eventually(5, || unsafe { libc::kill(pid, 0) } != 0)
}

// `set` reads its value before it touches the Keychain, so a helper left waiting for it asks nothing.
fn helper_under_a_shell(script: &str) -> (std::process::Child, i32) {
    let mut shell = Command::new("/bin/sh")
        .args(["-c", script, "sh", env!("CARGO_BIN_EXE_rumo-keychain")])
        .arg(format!("{SERVICE}.root:/nonexistent/test-root"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut line = String::new();
    BufReader::new(shell.stdout.as_mut().unwrap())
        .read_line(&mut line)
        .unwrap();
    (shell, line.trim().parse().unwrap())
}

#[test]
fn server_app_121_the_helper_ends_when_its_caller_is_killed() {
    let (mut shell, helper) =
        helper_under_a_shell(r#"exec 3<&0; "$1" set "$2" worker-token <&3 & echo $!; wait"#);
    std::thread::sleep(Duration::from_millis(500));
    assert_eq!(unsafe { libc::kill(helper, 0) }, 0, "it must be waiting");
    let _input = shell.stdin.take();

    shell.kill().unwrap();
    shell.wait().unwrap();

    assert!(gone(helper));
}

// Linux may hand an orphan to a subreaper, which the helper cannot tell from its caller.
#[cfg(target_os = "macos")]
#[test]
fn server_app_121_the_helper_ends_at_once_when_its_caller_is_already_gone() {
    let (mut shell, helper) = helper_under_a_shell(
        r#"exec 3<&0; (sleep 1; exec "$1" set "$2" worker-token <&3) >/dev/null & echo $!"#,
    );
    let _input = shell.stdin.take();
    shell.wait().unwrap();

    assert!(gone(helper));
}

const SLOW_STUB: &str = r#"#!/bin/sh
dir=$(dirname "$0")
printf '%s\n' "$*" >> "$dir/argv.log"
sleep DELAY
case "$1" in
  get) [ -f "$dir/$2.$3" ] || exit 3; cat "$dir/$2.$3" ;;
  set) read -r length
       if [ "$3" = worker-data-key ] && [ -f "$dir/refuse-once" ]; then rm "$dir/refuse-once"; exit 5; fi
       cat > "$dir/$2.$3" ;;
  delete) rm -f "$dir/$2.$3" ;;
esac
"#;

const DELAYS: [&str; 5] = ["0.03", "0.06", "0.09", "0.12", "0.15"];

struct CheckedCli(Option<Arc<Quitting>>);

impl WorkerCli for CheckedCli {
    fn recipe(&self) -> Result<Recipe, String> {
        recipe::parse(
            r#"{"schema":1,"platform":"darwin","path":"/bin","passedVariables":[],"units":[
{"name":"dispatch","kind":"tick","program":"/b","args":[],"everySeconds":120,"limitSeconds":110,"graceSeconds":10,"lockHeldExitCode":75},
{"name":"listen","kind":"service","program":"/b","args":[],"restartDelaySeconds":10},
{"name":"watch","kind":"service","program":"/b","args":[],"restartDelaySeconds":5}]}"#,
        )
    }

    fn check_pending(&self, _: &Recipe) -> Result<String, String> {
        if let Some(quitting) = &self.0 {
            quitting.request();
        }
        Ok("new-machine".to_string())
    }

    fn init(&self, _: &Recipe) -> Result<String, String> {
        Ok(String::new())
    }

    fn pause_cards(&self, _: &Recipe, _: u64) -> Result<(), String> {
        Ok(())
    }

    fn doctor(&self, _: &Recipe) -> Result<String, String> {
        Ok(String::new())
    }
}

struct NoWorker;

impl Lifecycle for NoWorker {
    fn stop(&self) -> Result<(), String> {
        Ok(())
    }

    fn start(&self) -> Result<(), String> {
        Ok(())
    }
}

struct Slow {
    dir: tempfile::TempDir,
    quitting: Arc<Quitting>,
    helper: Helper,
    log: AppLog,
}

impl Slow {
    fn new(delay: &str) -> Slow {
        let dir = tempfile::tempdir().unwrap();
        let program = stub(dir.path(), &SLOW_STUB.replace("DELAY", delay));
        let quitting = Arc::new(Quitting::default());
        let helper =
            Helper::new(program, dir.path().join("none")).stopped_by(Arc::clone(&quitting));
        let log = AppLog::new(LogFile::new(dir.path().join("app.log")));
        for (account, stored) in [(WORKER_TOKEN, "abm_old"), (WORKER_DATA_KEY, "abk1_old")] {
            fs::write(dir.path().join(format!("svc.{account}")), stored).unwrap();
        }
        fs::write(dir.path().join("config.yml"), "machine: old-machine\n").unwrap();
        Slow {
            dir,
            quitting,
            helper,
            log,
        }
    }

    fn enrolment<T>(&self, cli: CheckedCli, act: impl FnOnce(&Enrolment) -> T) -> T {
        act(&Enrolment {
            store: &self.helper,
            service: "svc",
            cli: &cli,
            lifecycle: &NoWorker,
            profile_config: &self.dir.path().join("config.yml"),
            pause_grace_seconds: 0,
            log: &self.log,
            quitting: &self.quitting,
        })
    }

    fn quit_when_asked_to(&self, call: &'static str) -> std::thread::JoinHandle<()> {
        let calls = self.dir.path().join("argv.log");
        let quitting = Arc::clone(&self.quitting);
        std::thread::spawn(move || {
            assert!(eventually(20, || {
                fs::read_to_string(&calls)
                    .unwrap_or_default()
                    .lines()
                    .any(|line| line == call)
            }));
            quitting.request();
        })
    }

    fn stored(&self) -> (Option<String>, Option<String>, String) {
        let read = |name: &str| fs::read_to_string(self.dir.path().join(name)).ok();
        (
            read("svc.worker-token"),
            read("svc.worker-data-key"),
            read("config.yml").unwrap(),
        )
    }
}

fn pair_of(which: &str) -> (Option<String>, Option<String>, String) {
    (
        Some(format!("abm_{which}")),
        Some(format!("abk1_{which}")),
        format!("machine: {which}-machine\n"),
    )
}

#[test]
fn server_app_123_a_promotion_does_not_start_once_the_app_is_quitting() {
    for delay in DELAYS {
        let slow = Slow::new(delay);
        let cli = CheckedCli(Some(Arc::clone(&slow.quitting)));

        let outcome = slow.enrolment(cli, |enrolment| enrolment.connect("abm_new", "abk1_new"));

        let refusal = outcome.unwrap_err();
        assert!(refusal.reason().contains("quitting"), "{delay}: {refusal}");
        assert_eq!(slow.stored(), pair_of("old"), "{delay}");
    }
}

#[test]
fn server_app_123_a_promotion_under_way_when_quit_arrives_is_finished() {
    for delay in DELAYS {
        let slow = Slow::new(delay);
        let quit = slow.quit_when_asked_to("set svc worker-token");

        let outcome = slow.enrolment(CheckedCli(None), |enrolment| {
            enrolment.connect("abm_new", "abk1_new")
        });

        quit.join().unwrap();
        assert!(outcome.is_ok(), "{delay}: {outcome:?}");
        assert_eq!(slow.stored(), pair_of("new"), "{delay}");
    }
}

#[test]
fn server_app_123_a_failing_promotion_rolls_back_while_the_app_is_quitting() {
    for delay in DELAYS {
        let slow = Slow::new(delay);
        fs::write(slow.dir.path().join("refuse-once"), "").unwrap();
        let quit = slow.quit_when_asked_to("set svc worker-token");

        let outcome = slow.enrolment(CheckedCli(None), |enrolment| {
            enrolment.connect("abm_new", "abk1_new")
        });

        quit.join().unwrap();
        assert!(outcome.is_err(), "{delay}");
        assert_eq!(slow.stored(), pair_of("old"), "{delay}");
    }
}

#[test]
fn server_app_124_a_disconnect_removes_the_whole_pair_or_nothing_when_quit_arrives() {
    let slow = Slow::new("0.6");
    let quit = slow.quit_when_asked_to("delete svc worker-token");
    slow.enrolment(CheckedCli(None), |enrolment| enrolment.disconnect())
        .unwrap();
    quit.join().unwrap();
    assert_eq!(slow.stored().0, None);
    assert_eq!(slow.stored().1, None);

    let slow = Slow::new("0.03");
    slow.quitting.request();
    let refused = slow.enrolment(CheckedCli(None), |enrolment| enrolment.disconnect());
    assert!(refused.is_err());
    assert_eq!(slow.stored(), pair_of("old"));
}

const STUB: &str = r#"#!/bin/sh
dir=$(dirname "$0")
printf '%s\n' "$*" >> "$dir/argv.log"
case "$1" in
  get) [ -f "$dir/$2.$3" ] || exit 3; cat "$dir/$2.$3" ;;
  set) read -r length; cat > "$dir/$2.$3" ;;
  delete) rm -f "$dir/$2.$3" ;;
  check) exit 4 ;;
esac
"#;

fn stub(folder: &std::path::Path, body: &str) -> PathBuf {
    let program = folder.join("stub-helper");
    fs::write(&program, body).unwrap();
    fs::set_permissions(&program, fs::Permissions::from_mode(0o700)).unwrap();
    program
}

#[test]
fn server_app_115_the_app_sends_values_on_stdin_and_never_as_an_argument() {
    let dir = tempfile::tempdir().unwrap();
    let helper = Helper::new(stub(dir.path(), STUB), PathBuf::from("/nowhere"));

    for value in ["secret-value", "secret-value\n"] {
        helper.set("svc", WORKER_TOKEN, value).unwrap();
        assert_eq!(
            helper.get("svc", WORKER_TOKEN).unwrap().as_deref(),
            Some(value)
        );
    }
    assert_eq!(
        helper.check("svc", WORKER_TOKEN).unwrap(),
        Readiness::WouldAsk
    );
    helper.delete("svc", WORKER_TOKEN).unwrap();
    assert_eq!(helper.get("svc", WORKER_TOKEN).unwrap(), None);

    let argv = fs::read_to_string(dir.path().join("argv.log")).unwrap();
    assert!(!argv.contains("secret-value"), "{argv}");
    assert!(argv.contains("set svc worker-token\n"), "{argv}");
}

#[test]
fn server_app_204_a_look_tells_a_read_that_would_ask_from_no_answer() {
    let dir = tempfile::tempdir().unwrap();
    let marker = moved_marker(dir.path());
    fs::create_dir_all(marker.parent().unwrap()).unwrap();
    fs::write(marker, "1\n").unwrap();
    let look = |script: &str| {
        let helper = Helper::new(stub(dir.path(), script), PathBuf::from("/nowhere"));
        let store = HelperStore::new(
            Box::new(FileStore::new(dir.path().join("old.json"))),
            Box::new(helper.clone()),
            dir.path(),
        );
        readable_unasked(&helper, &store, "svc", &WORKER_ACCOUNTS)
    };

    assert_eq!(look("#!/bin/sh\nexit 4\n"), Err(LookFailure::WouldAsk));
    assert!(matches!(
        look("#!/bin/sh\nexit 1\n"),
        Err(LookFailure::NoAnswer(_))
    ));
    assert_eq!(look("#!/bin/sh\nexit 0\n"), Ok(()));
}

#[test]
fn server_app_223_with_the_move_unfinished_the_look_says_macos_would_ask() {
    let dir = tempfile::tempdir().unwrap();
    let helper = Helper::new(
        stub(dir.path(), "#!/bin/sh\nexit 0\n"),
        PathBuf::from("/nowhere"),
    );
    let store = HelperStore::new(
        Box::new(FileStore::new(dir.path().join("old.json"))),
        Box::new(helper.clone()),
        dir.path(),
    );

    let look = readable_unasked(&helper, &store, "svc", &WORKER_ACCOUNTS);

    assert_eq!(look, Err(LookFailure::WouldAsk));
}

#[test]
fn server_app_205_the_workers_look_covers_only_the_pair_and_the_desks_every_item() {
    let dir = tempfile::tempdir().unwrap();
    let root = Root::resolve(Some(dir.path().join("root").as_os_str()), dir.path()).unwrap();
    let helper = installed_helper(root.path());
    fs::create_dir_all(helper.parent().unwrap()).unwrap();
    fs::write(
        &helper,
        "#!/bin/sh\n[ \"$3\" = \"$(cat \"$0.asks\")\" ] && exit 4\nexit 0\n",
    )
    .unwrap();
    fs::set_permissions(&helper, fs::Permissions::from_mode(0o700)).unwrap();
    fs::write(moved_marker(root.path()), "1\n").unwrap();
    let opened = open_store(&Overrides::default(), &root, dir.path());
    let worker = opened.unasked(root.keychain_service(), &WORKER_ACCOUNTS);
    let desk = opened.unasked(root.keychain_service(), &HELPER_ACCOUNTS);

    for account in HELPER_ACCOUNTS {
        fs::write(helper.with_file_name("rumo-keychain.asks"), account).unwrap();
        let read_by_the_worker = [WORKER_TOKEN, WORKER_DATA_KEY].contains(&account);
        let expected = if read_by_the_worker {
            Err(LookFailure::WouldAsk)
        } else {
            Ok(())
        };
        assert_eq!(worker(), expected);
        assert_eq!(desk(), Err(LookFailure::WouldAsk));
    }
}

#[test]
fn server_app_116_a_helper_nobody_answers_is_stopped_after_the_limit() {
    let dir = tempfile::tempdir().unwrap();
    let program = stub(dir.path(), "#!/bin/sh\nexec sleep 30\n");
    let helper = Helper::new(program, PathBuf::from("/nowhere"))
        .with_answer_limit(Duration::from_millis(100));

    let error = helper.get("svc", WORKER_TOKEN).unwrap_err().to_string();

    assert!(error.contains("no answer"), "{error}");
    assert!(error.contains("quit and reopen"), "{error}");
}

#[cfg(target_os = "macos")]
mod installed {
    use std::path::Path;

    use rumo_server_core::keychain_helper::Installed;

    use super::*;

    fn signed_copy(folder: &Path, name: &str) -> PathBuf {
        let copy = folder.join(name);
        fs::copy(env!("CARGO_BIN_EXE_rumo-keychain"), &copy).unwrap();
        let signed = Command::new("/usr/bin/codesign")
            .args(["--force", "--sign", "-", "--identifier", name])
            .arg(&copy)
            .output()
            .unwrap();
        assert!(signed.status.success(), "{signed:?}");
        copy
    }

    fn mode(path: &Path) -> u32 {
        fs::metadata(path).unwrap().permissions().mode() & 0o777
    }

    #[test]
    fn server_app_117_the_installed_helper_is_private_signed_and_not_replaced_by_another_build() {
        let dir = tempfile::tempdir().unwrap();
        let program = installed_helper(&dir.path().join("root"));
        let first = signed_copy(dir.path(), "helper-first");
        let second = signed_copy(dir.path(), "helper-second");
        assert_ne!(fs::read(&first).unwrap(), fs::read(&second).unwrap());

        let installed = Helper::new(program.clone(), first.clone()).install();
        assert_eq!(installed.unwrap(), Installed::Copied);
        let kept = Helper::new(program.clone(), second).install();
        assert_eq!(kept.unwrap(), Installed::Kept);

        assert_eq!(fs::read(&program).unwrap(), fs::read(&first).unwrap());
        assert_eq!(mode(&program), 0o700);
        assert_eq!(mode(program.parent().unwrap()), 0o700);
        let version = Command::new(&program).arg("version").output().unwrap();
        assert_eq!(version.stdout, b"1\n");
    }

    #[test]
    fn server_app_117_a_damaged_copy_is_replaced_and_a_damaged_source_is_not_installed() {
        let dir = tempfile::tempdir().unwrap();
        let program = installed_helper(&dir.path().join("root"));
        let source = signed_copy(dir.path(), "helper");
        let helper = Helper::new(program.clone(), source.clone());
        helper.install().unwrap();
        let whole = fs::read(&program).unwrap();

        fs::write(&program, &whole[..whole.len() / 2]).unwrap();
        assert_eq!(helper.install().unwrap(), Installed::Replaced);
        assert_eq!(fs::read(&program).unwrap(), whole);

        fs::write(&source, &whole[..whole.len() / 2]).unwrap();
        fs::remove_file(&program).unwrap();
        assert!(helper.install().is_err());
        let left: Vec<_> = fs::read_dir(program.parent().unwrap())
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(left, ["rumo-keychain.sha256"]);
    }

    fn attributes(file: &Path) -> String {
        let listed = Command::new("/usr/bin/xattr").arg(file).output().unwrap();
        String::from_utf8(listed.stdout).unwrap()
    }

    fn mark(file: &Path, name: &str, value: &str) {
        let marked = Command::new("/usr/bin/xattr")
            .args(["-wx", name, value])
            .arg(file)
            .status()
            .unwrap();
        assert!(marked.success());
    }

    const FINDER_INFO: &str = "0000000000000000 4000000000000000 0000000000000000 0000000000000000";
    const QUARANTINE: &str = "30303831 3b30303030 3030303b 536166617269 3b";

    #[test]
    fn server_app_117_a_copy_with_no_record_that_verifies_is_kept_whatever_its_attributes() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("root");
        let program = installed_helper(&root);
        let source = signed_copy(dir.path(), "helper");
        Helper::new(program.clone(), source).install().unwrap();
        let record = helper_record(&root);
        let written = fs::read_to_string(&record).unwrap();
        fs::remove_file(&record).unwrap();
        mark(&program, "com.apple.FinderInfo", FINDER_INFO);
        let other = signed_copy(dir.path(), "another-build");

        let kept = Helper::new(program.clone(), other).install().unwrap();

        assert_eq!(kept, Installed::Kept);
        assert_eq!(fs::read_to_string(&record).unwrap(), written);
    }

    #[test]
    fn server_app_117_the_quarantine_flag_reaches_neither_a_new_copy_nor_stays_on_a_kept_one() {
        let dir = tempfile::tempdir().unwrap();
        let program = installed_helper(&dir.path().join("root"));
        let source = signed_copy(dir.path(), "helper");
        mark(&source, "com.apple.quarantine", QUARANTINE);
        assert!(attributes(&source).contains("com.apple.quarantine"));
        let helper = Helper::new(program.clone(), source);

        assert_eq!(helper.install().unwrap(), Installed::Copied);
        assert!(!attributes(&program).contains("com.apple.quarantine"));

        mark(&program, "com.apple.quarantine", QUARANTINE);
        assert_eq!(helper.install().unwrap(), Installed::Kept);
        assert!(!attributes(&program).contains("com.apple.quarantine"));
        helper.can_run().unwrap();
    }
}
