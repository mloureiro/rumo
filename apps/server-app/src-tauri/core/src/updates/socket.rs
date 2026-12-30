use std::fs::{self, DirBuilder};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::{Value, json};

use crate::log_file::AppLog;
use crate::updates::desk::{Answer, Refusal, Request};
use crate::updates::journal::When;

pub const MAX_LINE: usize = 4096;
pub const CLIENT_LIMIT: Duration = Duration::from_secs(10);
const MAX_CLIENTS: usize = 8;
const ACCEPT_POLL: Duration = Duration::from_millis(50);

pub type Handler = Arc<dyn Fn(Request) -> Answer + Send + Sync>;

#[derive(Debug, Clone, Copy)]
pub struct Rules {
    pub owner: u32,
    pub client_limit: Duration,
}

impl Rules {
    pub fn for_this_user() -> Rules {
        Rules {
            owner: unsafe { libc::getuid() },
            client_limit: CLIENT_LIMIT,
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Line {
    command: String,
    when: Option<String>,
    on: Option<bool>,
}

// A request names no version, no path and no address.
pub fn request(line: &[u8]) -> Result<Request, Refusal> {
    let invalid = |message: &str| Refusal {
        code: "invalid",
        message: message.to_string(),
    };
    let line: Line = serde_json::from_slice(line).map_err(|_| invalid("not a request"))?;
    match (line.command.as_str(), line.when.as_deref(), line.on) {
        ("status", None, None) => Ok(Request::Status),
        ("check", None, None) => Ok(Request::Check),
        ("start", Some("idle"), None) => Ok(Request::Start(When::Idle)),
        ("start", Some("now"), None) => Ok(Request::Start(When::Now)),
        ("cancel", None, None) => Ok(Request::Cancel),
        ("back", None, None) => Ok(Request::Back),
        ("auto", None, Some(on)) => Ok(Request::Auto(on)),
        _ => Err(invalid("unknown request")),
    }
}

#[cfg(target_os = "linux")]
fn peer_user(stream: &UnixStream) -> io::Result<u32> {
    let mut peer: libc::ucred = unsafe { std::mem::zeroed() };
    let mut length = std::mem::size_of::<libc::ucred>() as libc::socklen_t;
    let found = unsafe {
        libc::getsockopt(
            stream.as_raw_fd(),
            libc::SOL_SOCKET,
            libc::SO_PEERCRED,
            std::ptr::from_mut(&mut peer).cast(),
            &mut length,
        )
    };
    if found == 0 {
        Ok(peer.uid)
    } else {
        Err(io::Error::last_os_error())
    }
}

#[cfg(not(target_os = "linux"))]
fn peer_user(stream: &UnixStream) -> io::Result<u32> {
    let (mut user, mut group) = (0, 0);
    if unsafe { libc::getpeereid(stream.as_raw_fd(), &mut user, &mut group) } == 0 {
        Ok(user)
    } else {
        Err(io::Error::last_os_error())
    }
}

fn read_line(stream: &UnixStream, deadline: Instant) -> Result<Vec<u8>, Option<Refusal>> {
    let mut line = Vec::new();
    let mut chunk = [0u8; 512];
    let mut stream_ref = stream;
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() || stream.set_read_timeout(Some(left)).is_err() {
            return Err(None);
        }
        match stream_ref.read(&mut chunk) {
            Ok(0) => return Err(None),
            Ok(count) => line.extend_from_slice(&chunk[..count]),
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(_) => return Err(None),
        }
        let end = line.iter().position(|byte| *byte == b'\n');
        if end.unwrap_or(line.len()) > MAX_LINE {
            return Err(Some(Refusal {
                code: "too-long",
                message: format!("a request is at most {MAX_LINE} bytes"),
            }));
        }
        if let Some(end) = end {
            line.truncate(end);
            return Ok(line);
        }
    }
}

fn reply(mut stream: &UnixStream, answer: Result<Value, (Refusal, Option<Value>)>) {
    let body = match answer {
        Ok(state) => json!({ "ok": true, "state": state }),
        Err((refusal, state)) => json!({
            "ok": false,
            "error": { "code": refusal.code, "message": refusal.message },
            "state": state,
        }),
    };
    let _ = stream.write_all(format!("{body}\n").as_bytes());
}

fn answer_client(stream: UnixStream, rules: Rules, handler: &Handler) {
    let deadline = Instant::now() + rules.client_limit;
    let _ = stream.set_write_timeout(Some(rules.client_limit));
    let asked = match read_line(&stream, deadline) {
        Ok(line) => request(&line),
        Err(Some(refusal)) => Err(refusal),
        Err(None) => return,
    };
    let answer = match asked {
        Ok(asked) => handler(asked).map_err(|refusal| (refusal, handler(Request::Status).ok())),
        Err(refusal) => Err((refusal, None)),
    };
    reply(&stream, answer);
}

pub struct Server {
    path: PathBuf,
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Server {
    pub fn start(path: &Path, rules: Rules, log: AppLog, handler: Handler) -> io::Result<Server> {
        let folder = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
        DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(folder)?;
        fs::set_permissions(folder, fs::Permissions::from_mode(0o700))?;
        match fs::remove_file(path) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error),
            _ => {}
        }
        let listener = UnixListener::bind(path)?;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
        listener.set_nonblocking(true)?;
        let stop = Arc::new(AtomicBool::new(false));
        let stopped = Arc::clone(&stop);
        let thread = thread::spawn(move || {
            let clients = Arc::new(AtomicUsize::new(0));
            while !stopped.load(Ordering::SeqCst) {
                let stream = match listener.accept() {
                    Ok((stream, _)) => stream,
                    Err(_) => {
                        thread::sleep(ACCEPT_POLL);
                        continue;
                    }
                };
                if !peer_user(&stream).is_ok_and(|user| user == rules.owner) {
                    log.error("a process of another user asked about updates and was refused");
                    continue;
                }
                if stream.set_nonblocking(false).is_err()
                    || clients.load(Ordering::SeqCst) >= MAX_CLIENTS
                {
                    continue;
                }
                clients.fetch_add(1, Ordering::SeqCst);
                let clients = Arc::clone(&clients);
                let handler = Arc::clone(&handler);
                thread::spawn(move || {
                    answer_client(stream, rules, &handler);
                    clients.fetch_sub(1, Ordering::SeqCst);
                });
            }
        });
        Ok(Server {
            path: path.to_path_buf(),
            stop,
            thread: Some(thread),
        })
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
        let _ = fs::remove_file(&self.path);
    }
}

pub fn ask(path: &Path, command: &str, when: Option<&str>) -> io::Result<Value> {
    let mut request = json!({ "command": command });
    if let Some(when) = when {
        request["when"] = json!(when);
    }
    send(path, &request)
}

pub fn send(path: &Path, request: &Value) -> io::Result<Value> {
    let mut stream = UnixStream::connect(path)?;
    stream.set_read_timeout(Some(Duration::from_secs(70)))?;
    stream.set_write_timeout(Some(CLIENT_LIMIT))?;
    stream.write_all(format!("{request}\n").as_bytes())?;
    let mut line = String::new();
    BufReader::new(stream).read_line(&mut line)?;
    serde_json::from_str(&line).map_err(io::Error::other)
}
