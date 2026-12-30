mod common;

use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use common::worker::{Rig, eventually};
use rumo_server_core::cli::{Invocation, parse};
use rumo_server_core::log_file::{AppLog, LogFile};
use rumo_server_core::updates::command::{self, UpdateCommand};
use rumo_server_core::updates::desk::{Refusal, Request};
use rumo_server_core::updates::host::{Tools, free_space};
use rumo_server_core::updates::idle;
use rumo_server_core::updates::journal::When;
use rumo_server_core::updates::releases::Releases;
use rumo_server_core::updates::returning::{self, Seen};
use rumo_server_core::updates::socket::{self, MAX_LINE, Rules, Server};
use serde_json::{Value, json};
use tempfile::TempDir;

struct Bed {
    dir: TempDir,
    asked: Arc<Mutex<Vec<Request>>>,
}

impl Bed {
    fn new() -> Bed {
        // The path of a socket has about 100 bytes, which the usual temporary folder nearly fills.
        Bed {
            dir: tempfile::tempdir_in("/tmp").unwrap(),
            asked: Arc::default(),
        }
    }

    fn socket(&self) -> PathBuf {
        self.dir.path().join("run/app.sock")
    }

    fn serve(&self, rules: Rules, refusal: Option<Refusal>) -> Server {
        let asked = Arc::clone(&self.asked);
        let log = AppLog::new(LogFile::new(self.dir.path().join("app.log")));
        Server::start(
            &self.socket(),
            rules,
            log,
            Arc::new(move |request| {
                asked.lock().unwrap().push(request);
                match &refusal {
                    Some(refusal) if request != Request::Status => Err(refusal.clone()),
                    _ => Ok(json!({ "installed": "0.0.5" })),
                }
            }),
        )
        .unwrap()
    }

    fn asked(&self) -> Vec<Request> {
        self.asked.lock().unwrap().clone()
    }

    fn send(&self, bytes: &[u8]) -> Option<Value> {
        let mut stream = UnixStream::connect(self.socket()).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(10)))
            .unwrap();
        let _ = stream.write_all(bytes);
        let mut line = String::new();
        let _ = BufReader::new(stream).read_line(&mut line);
        serde_json::from_str(&line).ok()
    }
}

fn mode(path: &Path) -> u32 {
    fs::metadata(path).unwrap().permissions().mode() & 0o777
}

#[test]
fn server_app_159_the_socket_is_the_users_alone_and_takes_only_the_listed_requests() {
    let bed = Bed::new();
    let server = bed.serve(Rules::for_this_user(), None);
    assert_eq!(mode(&bed.socket()), 0o600);
    assert_eq!(mode(&bed.dir.path().join("run")), 0o700);

    for (line, request) in [
        (r#"{"command":"status"}"#, Request::Status),
        (r#"{"command":"check"}"#, Request::Check),
        (
            r#"{"command":"start","when":"idle"}"#,
            Request::Start(When::Idle),
        ),
        (
            r#"{"command":"start","when":"now"}"#,
            Request::Start(When::Now),
        ),
        (r#"{"command":"cancel"}"#, Request::Cancel),
        (r#"{"command":"back"}"#, Request::Back),
        (r#"{"command":"auto","on":true}"#, Request::Auto(true)),
        (r#"{"command":"auto","on":false}"#, Request::Auto(false)),
    ] {
        let answer = bed.send(format!("{line}\n").as_bytes()).unwrap();
        assert_eq!(answer["ok"], true, "{line}");
        assert_eq!(bed.asked().last(), Some(&request), "{line}");
    }

    let before = bed.asked().len();
    for line in [
        "nonsense",
        r#"{"command":"start"}"#,
        r#"{"command":"start","when":"later"}"#,
        r#"{"command":"start","when":"now","version":"9.9.9"}"#,
        r#"{"command":"auto"}"#,
        r#"{"command":"auto","on":"yes"}"#,
        r#"{"command":"status","on":true}"#,
    ] {
        let answer = bed.send(format!("{line}\n").as_bytes()).unwrap();
        assert_eq!(answer["error"]["code"], "invalid", "{line}");
    }
    assert_eq!(bed.asked().len(), before);

    drop(server);
    assert!(!bed.socket().exists());
}

#[test]
fn server_app_159_a_refusal_carries_its_code_and_the_state_as_it_is() {
    let bed = Bed::new();
    let _server = bed.serve(
        Rules::for_this_user(),
        Some(Refusal {
            code: "nothing-newer",
            message: "there is no newer version to install".to_string(),
        }),
    );

    let answer = socket::ask(&bed.socket(), "start", Some("now")).unwrap();

    assert_eq!(
        answer,
        json!({
            "ok": false,
            "error": {
                "code": "nothing-newer",
                "message": "there is no newer version to install",
            },
            "state": { "installed": "0.0.5" },
        })
    );
}

#[test]
fn server_app_159_another_user_a_long_line_and_a_silent_or_gone_client_get_nothing_done() {
    let bed = Bed::new();
    let server = bed.serve(
        Rules {
            owner: unsafe { libc::getuid() } + 1,
            ..Rules::for_this_user()
        },
        None,
    );
    assert_eq!(bed.send(b"{\"command\":\"cancel\"}\n"), None);
    assert!(bed.asked().is_empty());
    drop(server);

    let server = bed.serve(Rules::for_this_user(), None);
    let answer = bed.send(&vec![b'a'; MAX_LINE + 1]).unwrap();
    assert_eq!(answer["error"]["code"], "too-long");
    let gone = UnixStream::connect(bed.socket()).unwrap();
    drop(gone);
    assert_eq!(bed.send(b"{\"command\":\"status\"}\n").unwrap()["ok"], true);
    drop(server);
    bed.asked.lock().unwrap().clear();

    let limit = Duration::from_millis(300);
    let _server = bed.serve(
        Rules {
            client_limit: limit,
            ..Rules::for_this_user()
        },
        None,
    );
    let started = Instant::now();
    assert_eq!(bed.send(b"{\"command\":"), None);
    assert!(started.elapsed() >= limit);
    assert!(bed.asked().is_empty());
}

fn run_command(socket: &Path, command: UpdateCommand) -> (i32, String, String) {
    let (mut out, mut err) = (Vec::new(), Vec::new());
    let code = command::run(socket, command, &mut out, &mut err);
    (
        code,
        String::from_utf8(out).unwrap(),
        String::from_utf8(err).unwrap(),
    )
}

#[test]
fn server_app_164_the_terminal_commands_check_before_they_start_and_say_why_they_fail() {
    for (args, command) in [
        ("status", UpdateCommand::Status),
        ("check", UpdateCommand::Check),
        ("now", UpdateCommand::Now),
        ("when-idle", UpdateCommand::WhenIdle),
        ("cancel", UpdateCommand::Cancel),
        ("back", UpdateCommand::Back),
        ("auto on", UpdateCommand::Auto(true)),
        ("auto off", UpdateCommand::Auto(false)),
    ] {
        assert_eq!(
            parse(
                std::iter::once("update")
                    .chain(args.split(' '))
                    .map(Into::into)
            ),
            Invocation::Update(command)
        );
    }
    assert_eq!(parse(["update".into()]), Invocation::Usage);
    assert_eq!(parse(["update".into(), "auto".into()]), Invocation::Usage);

    let bed = Bed::new();
    let (code, _, err) = run_command(&bed.socket(), UpdateCommand::Status);
    assert_eq!(code, 1);
    assert!(err.contains("is it running?"), "{err}");

    let server = bed.serve(Rules::for_this_user(), None);
    let (code, out, _) = run_command(&bed.socket(), UpdateCommand::WhenIdle);
    assert_eq!(code, 0);
    assert!(out.starts_with("installed: 0.0.5\n"), "{out}");
    assert_eq!(
        bed.asked(),
        [Request::Status, Request::Check, Request::Start(When::Idle)]
    );
    let (code, _, _) = run_command(&bed.socket(), UpdateCommand::Auto(true));
    assert_eq!((code, bed.asked().last()), (0, Some(&Request::Auto(true))));
    drop(server);

    let _server = bed.serve(
        Rules::for_this_user(),
        Some(Refusal {
            code: "too-late",
            message: "the update is being installed".to_string(),
        }),
    );
    let (code, out, err) = run_command(&bed.socket(), UpdateCommand::Cancel);
    assert_eq!((code, out.as_str()), (1, ""));
    assert_eq!(err, "the update is being installed\n");
}

#[test]
fn server_app_165_a_run_is_counted_while_it_has_a_lane_record_or_a_live_process() {
    let dir = tempfile::tempdir().unwrap();
    assert!(idle::runs(&dir.path().join("none")).is_empty());
    let file = |name: &str, text: &str| fs::write(dir.path().join(name), text).unwrap();
    file("starting.lane", "{}");
    file("working.lane", "{}");
    file("working.pid", &std::process::id().to_string());
    file("orphan.pid", &format!("{}\n", std::process::id()));
    // No process has so high an id.
    file("gone.pid", "999999999");
    file("broken.pid", "-1");
    file("dispatch.last", "{}");
    file("dispatch.next", "{}");

    assert_eq!(idle::runs(dir.path()), ["orphan", "starting", "working"]);
}

#[test]
fn server_app_167_a_task_and_the_machines_places_are_read_from_what_the_cli_prints() {
    let task = |status: &str, closed: bool| {
        returning::seen(&json!({ "task": { "status": status, "closed": closed } }).to_string())
    };
    assert_eq!(task("running", false), Some(Seen::Running));
    assert_eq!(task("todo", false), Some(Seen::Todo));
    assert_eq!(task("todo", true), Some(Seen::MovedOn));
    for moved in ["backlog", "waiting", "needs-me", "done"] {
        assert_eq!(task(moved, false), Some(Seen::MovedOn), "{moved}");
    }
    assert_eq!(returning::seen("boom"), None);

    let lanes = json!({ "lanes": { "general": { "slots": 2 }, "review": {} } });
    assert_eq!(returning::slots(&lanes.to_string()), 3);
    assert_eq!(returning::slots(r#"{"lanes":{"general":{"slots":5}}}"#), 5);
    assert_eq!(returning::slots(""), 3);
    assert_eq!(returning::slots("{}"), 3);
}

fn note(author: &str, text: &str) -> Value {
    let kind = if author == "user" { "comment" } else { "event" };
    json!({ "author": author, "kind": kind, "text": text })
}

fn started() -> Value {
    note("server", "Moved from todo to running.")
}

fn ran_to(status: &str) -> Value {
    note("server", &format!("Moved from running to {status}."))
}

fn seen_of(status: &str, closed: bool, notes: &[Value]) -> Option<Seen> {
    let answer = json!({ "task": { "status": status, "closed": closed }, "notes": notes });
    returning::seen(&answer.to_string())
}

#[test]
fn server_app_233_the_notes_of_the_last_run_say_whether_it_ended_failed_or_was_changed() {
    let lost = note(
        "system",
        "The worker is no longer running.\n\nThe full log is on mac.",
    );
    let failed = Seen::Failed("The worker is no longer running".to_string());
    let paused = note(
        "system",
        "rumo: paused because the machine shut down; it resumes later",
    );
    let lane = note(
        "system",
        "Paused on mac: its general lane needed the slot for its own work.",
    );
    let woken = note("system", "rumo: wait over: the timer ended");
    let stopped = note("system", "Stopped by you.");
    let owner = note("user", "Why did this stop?");
    let requeued = note("server", "Moved from todo to needs-me.");
    let taken_back = note(
        "server",
        "Taken back from mac: no sign of life for 20 minutes.",
    );
    let pause = [started(), paused.clone(), ran_to("todo")];
    let again = |last: &[Value]| [&pause[..], last].concat();

    let cases = [
        (
            "answered",
            "needs-me",
            again(&[started(), ran_to("needs-me")]),
            Seen::Ended,
        ),
        (
            "done",
            "done",
            again(&[started(), ran_to("done")]),
            Seen::Ended,
        ),
        (
            "waiting",
            "waiting",
            again(&[started(), ran_to("waiting")]),
            Seen::Ended,
        ),
        (
            "paused, moved by the owner",
            "needs-me",
            again(std::slice::from_ref(&requeued)),
            Seen::MovedOn,
        ),
        (
            "paused for a lane",
            "needs-me",
            vec![started(), lane, ran_to("todo"), requeued],
            Seen::MovedOn,
        ),
        (
            "woken",
            "needs-me",
            vec![started(), woken, ran_to("needs-me")],
            Seen::Ended,
        ),
        (
            "taken back",
            "needs-me",
            again(&[started(), taken_back]),
            Seen::MovedOn,
        ),
        (
            "stopped by the owner",
            "needs-me",
            vec![started(), ran_to("needs-me"), stopped],
            Seen::MovedOn,
        ),
        (
            "failure after the move",
            "needs-me",
            vec![started(), ran_to("needs-me"), lost.clone()],
            failed.clone(),
        ),
        (
            "failure before the move",
            "needs-me",
            vec![started(), lost.clone(), ran_to("needs-me")],
            failed.clone(),
        ),
        (
            "failure, then a comment",
            "needs-me",
            vec![started(), lost.clone(), owner],
            failed.clone(),
        ),
        (
            "failure with no start",
            "needs-me",
            vec![lost.clone()],
            failed,
        ),
        (
            "failure of an earlier run",
            "needs-me",
            vec![started(), lost.clone(), started(), ran_to("needs-me")],
            Seen::Ended,
        ),
        (
            "failed, then closed by hand",
            "done",
            vec![started(), ran_to("needs-me"), lost.clone()],
            Seen::MovedOn,
        ),
        (
            "failed, then put back",
            "backlog",
            vec![started(), ran_to("needs-me"), lost.clone()],
            Seen::MovedOn,
        ),
        ("no notes", "needs-me", Vec::new(), Seen::MovedOn),
    ];
    for (case, status, notes, expected) in cases {
        assert_eq!(seen_of(status, false, &notes), Some(expected), "{case}");
    }
    assert_eq!(
        seen_of("needs-me", true, &[started(), lost]),
        Some(Seen::MovedOn)
    );
}

#[test]
fn server_app_233_a_failure_is_quoted_in_the_clis_own_words_only() {
    let long = "x".repeat(200);
    for (text, words) in [
        (
            "The worker is no longer running.",
            "The worker is no longer running",
        ),
        (
            "The agent stopped with an error on mac: token=hunter2 was refused.\n\nThe full log is on mac.",
            "The agent stopped with an error on mac",
        ),
        (
            "The worker could not start: /Users/someone/secret is missing",
            "The worker could not start",
        ),
        (
            "Stopped: the agent made no tool call for 30 minutes.",
            "Stopped: the agent made no tool call for 30 minutes",
        ),
        (
            "The `claude` login on mac.local has expired or is missing. Run `claude auth login` on mac.local, then Retry.",
            "The `claude` login on mac.local has expired or is missing",
        ),
        (long.as_str(), &long[..120]),
    ] {
        assert_eq!(
            seen_of("needs-me", false, &[started(), note("system", text)]),
            Some(Seen::Failed(words.to_string())),
            "{text}"
        );
    }
}

const STUB_CLI: &str = r#"#!/bin/sh
printf '%s\n' "$*" >> "$(dirname "$0")/argv"
case "$1" in
  show) echo '{"task":{"status":"todo","closed":false}}' ;;
  config) echo '{"lanes":{"general":{"slots":7}}}' ;;
  reply) echo 'this machine may not act as you yet' >&2; exit 1 ;;
esac
"#;

#[test]
fn server_app_168_the_app_asks_the_bundled_cli_as_the_worker_and_passes_its_refusal_on() {
    let stub = tempfile::NamedTempFile::new().unwrap();
    fs::write(stub.path(), STUB_CLI).unwrap();
    let rig = Rig::with_cli(stub.path().to_str().unwrap(), "", Vec::new());
    let setup = (*rig.setup).clone();
    let cli = setup.cli_source.clone();
    let tools = Tools {
        releases: Releases::new(rig.dir.path(), Vec::new(), None),
        downloads: rig.dir.path().join("downloads"),
        keychain: Arc::new(|| Ok(())),
        worker: setup,
    };
    let cancel = AtomicBool::new(false);

    let seen = returning::seen(&tools.show_task("-t1", &cancel).unwrap());
    assert_eq!(seen, Some(Seen::Todo));
    assert_eq!(tools.slots(&cancel), 7);
    let refused = tools.reply_to_task("t1", &cancel).unwrap_err();
    assert!(refused.contains("may not act as you yet"), "{refused}");

    let argv = fs::read_to_string(cli.parent().unwrap().join("argv")).unwrap();
    assert_eq!(
        argv,
        "show --json -- -t1\nconfig show --json\nreply --resume -- t1 continua\n"
    );
    assert!(eventually(1, || free_space(rig.dir.path()) > Some(0)));
}
