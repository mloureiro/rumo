use std::fs;
use std::io::{Read, Write};
use std::os::unix::net::UnixListener;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use rumo_server_core::board_report::{BoardReporter, Seen, WorkerReport};
use rumo_server_core::control::{ApiState, ControlClient, Timeouts};
use rumo_server_core::log_file::{AppLog, LogFile};
use rumo_server_core::worker_stop::{Reason, Stop};

type Handler = Box<dyn Fn(&str) -> Option<(u16, String)> + Send + 'static>;

struct Fake {
    _dir: tempfile::TempDir,
    socket: PathBuf,
    requests: Arc<Mutex<Vec<String>>>,
    bodies: Arc<Mutex<Vec<String>>>,
}

fn serve(handler: Handler) -> Fake {
    let dir = tempfile::tempdir().unwrap();
    let socket = dir.path().join("api.sock");
    let listener = UnixListener::bind(&socket).unwrap();
    let requests = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&requests);
    let bodies = Arc::new(Mutex::new(Vec::new()));
    let posted = Arc::clone(&bodies);
    thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { return };
            let request = whole_request(&mut stream);
            let body = request.split_once("\r\n\r\n").map_or("", |(_, body)| body);
            posted.lock().unwrap().push(body.to_string());
            let first = request.lines().next().unwrap_or("").to_string();
            seen.lock().unwrap().push(first.clone());
            match handler(&first) {
                Some((status, body)) => {
                    let _ = write!(
                        stream,
                        "HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                        body.len()
                    );
                }
                None => thread::sleep(Duration::from_secs(5)),
            }
        }
    });
    Fake {
        _dir: dir,
        socket,
        requests,
        bodies,
    }
}

fn whole_request(stream: &mut impl Read) -> String {
    let mut raw = Vec::new();
    let mut chunk = [0u8; 4096];
    loop {
        let count = stream.read(&mut chunk).unwrap_or(0);
        raw.extend_from_slice(&chunk[..count]);
        let text = String::from_utf8_lossy(&raw).into_owned();
        let complete = text.split_once("\r\n\r\n").is_some_and(|(head, body)| {
            head.lines()
                .find_map(|line| line.strip_prefix("Content-Length: "))
                .and_then(|length| length.parse::<usize>().ok())
                .is_some_and(|length| body.len() >= length)
        });
        if count == 0 || complete {
            return text;
        }
    }
}

fn fast(socket: PathBuf) -> ControlClient {
    ControlClient::with_timeouts(
        socket,
        Timeouts {
            command: Duration::from_millis(300),
            hold: Duration::from_millis(300),
        },
    )
}

#[test]
fn server_app_035_the_control_client_speaks_the_apis_hold_resume_status_and_pair_code() {
    let fake = serve(Box::new(|line| match line {
        "POST /hold HTTP/1.1" | "POST /resume HTTP/1.1" => Some((200, r#"{"ok":true}"#.into())),
        "POST /status HTTP/1.1" => Some((200, r#"{"ok":true,"state":"held"}"#.into())),
        "POST /pair-code HTTP/1.1" => Some((200, r#"{"code":"ABCD-1234"}"#.into())),
        _ => Some((404, r#"{"error":"unknown command"}"#.into())),
    }));
    let client = fast(fake.socket.clone());

    client.hold().unwrap();
    assert_eq!(client.status().unwrap(), ApiState::Held);
    client.resume().unwrap();
    assert_eq!(client.pair_code().unwrap(), "ABCD-1234");

    assert_eq!(
        *fake.requests.lock().unwrap(),
        [
            "POST /hold HTTP/1.1",
            "POST /status HTTP/1.1",
            "POST /resume HTTP/1.1",
            "POST /pair-code HTTP/1.1"
        ]
    );
}

#[test]
fn server_app_035_an_error_answer_carries_the_apis_reason() {
    let fake = serve(Box::new(|line| match line {
        "POST /pair-code HTTP/1.1" => Some((409, r#"{"error":"REQUEST_SIGNATURE is off"}"#.into())),
        _ => Some((500, "not json".into())),
    }));
    let client = fast(fake.socket.clone());

    assert_eq!(
        client.pair_code().unwrap_err().to_string(),
        "REQUEST_SIGNATURE is off"
    );
    assert_eq!(
        client.hold().unwrap_err().to_string(),
        "the API answered 500"
    );
}

#[test]
fn server_app_035_a_silent_or_missing_control_channel_times_out_instead_of_hanging() {
    let fake = serve(Box::new(|_| None));
    let client = fast(fake.socket.clone());

    let started = Instant::now();
    let error = client.hold().unwrap_err().to_string();

    assert!(started.elapsed() < Duration::from_secs(3), "{error}");
    assert!(error.contains("did not answer hold"), "{error}");

    let missing = fast(fake.socket.with_file_name("none.sock"));
    assert!(
        missing
            .resume()
            .unwrap_err()
            .to_string()
            .contains("did not answer resume")
    );
}

fn reporter(fake: &Fake) -> (BoardReporter, PathBuf) {
    let log = fake.socket.with_file_name("app.log");
    let reporter = BoardReporter::new(
        fast(fake.socket.clone()),
        AppLog::new(LogFile::new(log.clone())),
    );
    (reporter, log)
}

fn seen(api_healthy: bool, stop: Option<&Stop>) -> Seen {
    Seen {
        api_healthy,
        report: Some(WorkerReport::of("ana", "studio", stop)),
    }
}

fn waiting_for_keychain() -> Stop {
    Stop {
        reason: Reason::Keychain,
        refused: true,
        detail: "a path of this Mac".to_string(),
        since: "2026-12-29T12:48:02.000Z".to_string(),
    }
}

#[test]
fn server_app_208_the_report_carries_the_reason_and_since_and_never_the_detail() {
    let fake = serve(Box::new(|_| Some((200, r#"{"ok":true}"#.into()))));
    let (mut reporter, _) = reporter(&fake);

    reporter.look(Instant::now(), seen(true, Some(&waiting_for_keychain())));

    assert_eq!(*fake.requests.lock().unwrap(), ["POST /worker HTTP/1.1"]);
    let body: serde_json::Value = serde_json::from_str(&fake.bodies.lock().unwrap()[0]).unwrap();
    assert_eq!(
        body,
        serde_json::json!({
            "owner": "ana",
            "machine": "studio",
            "stopped": { "reason": "keychain", "since": "2026-12-29T12:48:02.000Z" },
        })
    );
}

#[test]
fn server_app_209_a_report_is_sent_on_a_change_when_the_api_is_healthy_again_and_every_60_s() {
    let fake = serve(Box::new(|_| Some((200, r#"{"ok":true}"#.into()))));
    let (mut reporter, _) = reporter(&fake);
    let stop = waiting_for_keychain();
    let start = Instant::now();
    let mut sent_after = |seconds: u64, healthy: bool, stop: Option<&Stop>| {
        reporter.look(start + Duration::from_secs(seconds), seen(healthy, stop));
        fake.requests.lock().unwrap().len()
    };

    assert_eq!(sent_after(0, false, None), 0);
    assert_eq!(sent_after(1, true, None), 1);
    assert_eq!(sent_after(2, true, None), 1);
    assert_eq!(sent_after(3, true, Some(&stop)), 2);
    let explained_otherwise = Stop {
        detail: "another".to_string(),
        ..stop.clone()
    };
    assert_eq!(sent_after(62, true, Some(&explained_otherwise)), 2);
    assert_eq!(sent_after(63, true, Some(&stop)), 3);
    assert_eq!(sent_after(64, false, Some(&stop)), 3);
    assert_eq!(sent_after(65, true, Some(&stop)), 4);
}

#[test]
fn server_app_210_an_api_without_the_command_is_logged_once_and_still_told() {
    let fake = serve(Box::new(|_| {
        Some((404, r#"{"error":"unknown command"}"#.into()))
    }));
    let (mut reporter, log) = reporter(&fake);
    let start = Instant::now();

    for minute in 0..3 {
        reporter.look(start + Duration::from_secs(60 * minute), seen(true, None));
    }

    assert_eq!(fake.requests.lock().unwrap().len(), 3);
    let logged = fs::read_to_string(log).unwrap();
    assert_eq!(logged.lines().count(), 1, "{logged}");
    assert!(logged.contains("does not take worker reports"), "{logged}");
}

#[test]
fn server_app_211_a_report_that_failed_is_tried_again_soon_and_logged_once() {
    let fake = serve(Box::new(|_| Some((500, r#"{"error":"not yet"}"#.into()))));
    let (mut reporter, log) = reporter(&fake);
    let start = Instant::now();
    let mut sent_after = |seconds: u64| {
        reporter.look(start + Duration::from_secs(seconds), seen(true, None));
        fake.requests.lock().unwrap().len()
    };

    assert_eq!(sent_after(0), 1);
    assert_eq!(sent_after(4), 1);
    assert_eq!(sent_after(5), 2);
    let logged = fs::read_to_string(log).unwrap();
    assert_eq!(logged.lines().count(), 1, "{logged}");
    assert!(
        logged.contains("worker state not reported: not yet"),
        "{logged}"
    );
}
