use std::fmt;
use std::fs::{self, DirBuilder, File, OpenOptions};
use std::io::{self, Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use sha2::{Digest, Sha256};

use crate::credentials::{
    ACCOUNTS, CredentialError, CredentialStore, FileStore, KeychainStore, WORKER_DATA_KEY,
    WORKER_TOKEN, is_refusal_status,
};
use crate::keychain_protocol::{
    EXIT_ABSENT, EXIT_OK, EXIT_WOULD_ASK, SERVICE, VERSION, frame, refuse_the_real_service,
};
use crate::log_file::AppLog;
use crate::overrides::Overrides;
use crate::paths::{IDENTIFIER, Root};
use crate::quitting::Quitting;

pub const HELPER_NAME: &str = "rumo-keychain";
pub const BUNDLED_HELPER: &str = "keychain/rumo-keychain";
const RECORD_FILE: &str = "rumo-keychain.sha256";
const MOVED_MARKER: &str = "keychain-moved";
const LOCK_FILE: &str = "keychain.lock";
pub const WAITING: &str = "macOS is waiting for an answer about the Keychain";
const STOPPED: &str = "stopped because the app is quitting";

// macOS keeps a permission dialog up until someone answers, which can be the next morning.
pub const ANSWER_LIMIT: Duration = Duration::from_secs(24 * 60 * 60);
pub const CHECK_LIMIT: Duration = Duration::from_secs(30);
const LOCK_LIMIT: Duration = Duration::from_secs(2);
const POLL: Duration = Duration::from_millis(20);

pub fn helper_folder(root: &Path) -> PathBuf {
    root.join("libexec")
}

pub fn installed_helper(root: &Path) -> PathBuf {
    helper_folder(root).join(HELPER_NAME)
}

pub fn helper_record(root: &Path) -> PathBuf {
    helper_folder(root).join(RECORD_FILE)
}

pub fn moved_marker(root: &Path) -> PathBuf {
    helper_folder(root).join(MOVED_MARKER)
}

pub fn moved_service(service: &str) -> String {
    service.replacen(IDENTIFIER, SERVICE, 1)
}

pub fn digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn failure(message: impl Into<String>) -> CredentialError {
    CredentialError::new(format!("Keychain helper: {}", message.into()))
}

// `None` when codesign gave no verdict, which is no proof of damage.
#[cfg(target_os = "macos")]
fn signature_verdict(file: &Path) -> Option<bool> {
    let status = Command::new("/usr/bin/codesign")
        .arg("--verify")
        .arg(file)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .ok()?;
    match status.code() {
        Some(0) => Some(true),
        Some(1) => Some(false),
        _ => None,
    }
}

#[cfg(not(target_os = "macos"))]
fn signature_verdict(file: &Path) -> Option<bool> {
    Some(file.is_file())
}

// The owner approves a quarantined app, not the programs it copies out of itself.
#[cfg(target_os = "macos")]
fn clear_quarantine(file: &Path) {
    use std::os::unix::ffi::OsStrExt;

    if let Ok(path) = std::ffi::CString::new(file.as_os_str().as_bytes()) {
        unsafe {
            libc::removexattr(
                path.as_ptr(),
                c"com.apple.quarantine".as_ptr(),
                libc::XATTR_NOFOLLOW,
            )
        };
    }
}

#[cfg(not(target_os = "macos"))]
fn clear_quarantine(_: &Path) {}

// Only the bytes go into the new file: copying a file would take its extended attributes along.
fn write_program(file: &Path, bytes: &[u8]) -> io::Result<()> {
    let _ = fs::remove_file(file);
    let mut written = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o700)
        .open(file)?;
    written.write_all(bytes)?;
    written.set_permissions(fs::Permissions::from_mode(0o700))?;
    written.sync_all()?;
    clear_quarantine(file);
    Ok(())
}

// The signature is asked only when no hash was recorded, and its silence condemns nothing.
pub fn is_damaged(
    bytes: &[u8],
    recorded: Option<&str>,
    signature: impl FnOnce() -> Option<bool>,
) -> bool {
    match recorded {
        Some(hash) => hash != digest(bytes),
        None => signature() == Some(false),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Installed {
    Kept,
    Copied,
    Replaced,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Readiness {
    Readable,
    Absent,
    WouldAsk,
}

struct Answer {
    code: i32,
    out: Vec<u8>,
    err: String,
}

impl Answer {
    fn refusal(&self) -> CredentialError {
        let error = failure(if self.err.is_empty() {
            format!("it ended with code {}", self.code)
        } else {
            self.err.clone()
        });
        let status = self.err.strip_prefix("Keychain status ");
        match status.and_then(|status| status.parse().ok()) {
            Some(status) if is_refusal_status(status) => error.as_refused(),
            _ => error,
        }
    }
}

#[derive(Debug, Clone)]
pub struct Helper {
    program: PathBuf,
    source: PathBuf,
    answer_limit: Duration,
    quitting: Arc<Quitting>,
}

impl Helper {
    pub fn new(program: PathBuf, source: PathBuf) -> Helper {
        Helper {
            program,
            source,
            answer_limit: ANSWER_LIMIT,
            quitting: Arc::default(),
        }
    }

    pub fn with_answer_limit(mut self, limit: Duration) -> Helper {
        self.answer_limit = limit;
        self
    }

    pub fn stopped_by(mut self, quitting: Arc<Quitting>) -> Helper {
        self.quitting = quitting;
        self
    }

    pub fn program(&self) -> &Path {
        &self.program
    }

    fn record(&self) -> PathBuf {
        self.program.with_file_name(RECORD_FILE)
    }

    fn recorded(&self) -> Option<String> {
        let text = fs::read_to_string(self.record()).ok()?;
        let hash = text.trim();
        (hash.len() == 64 && hash.bytes().all(|byte| byte.is_ascii_hexdigit()))
            .then(|| hash.to_string())
    }

    fn write_record(&self, hash: &str) -> io::Result<()> {
        let partial = self.record().with_extension("partial");
        fs::write(&partial, format!("{hash}\n"))?;
        fs::rename(partial, self.record())
    }

    fn copy_is_damaged(&self) -> bool {
        let Ok(bytes) = fs::read(&self.program) else {
            return false;
        };
        let recorded = self.recorded();
        is_damaged(&bytes, recorded.as_deref(), || {
            let verdict = signature_verdict(&self.program);
            if verdict == Some(true) {
                let _ = self.write_record(&digest(&bytes));
            }
            verdict
        })
    }

    // The copy that exists is the one the Keychain items trust, so only proven damage replaces it.
    pub fn install(&self) -> Result<Installed, CredentialError> {
        let present = fs::symlink_metadata(&self.program).ok();
        let folder = self
            .program
            .parent()
            .ok_or_else(|| failure("it has no folder"))?;
        let describe = |error: io::Error| failure(format!("it could not be installed: {error}"));
        if present.as_ref().is_some_and(|meta| meta.is_file()) && !self.copy_is_damaged() {
            let _ = fs::set_permissions(folder, fs::Permissions::from_mode(0o700));
            let _ = fs::set_permissions(&self.program, fs::Permissions::from_mode(0o700));
            clear_quarantine(&self.program);
            return Ok(Installed::Kept);
        }
        let bytes = fs::read(&self.source).map_err(describe)?;
        DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(folder)
            .map_err(describe)?;
        fs::set_permissions(folder, fs::Permissions::from_mode(0o700)).map_err(describe)?;
        let partial = folder.join(format!("{HELPER_NAME}.{}.partial", std::process::id()));
        let written = write_program(&partial, &bytes)
            .map_err(describe)
            .and_then(|()| match signature_verdict(&partial) {
                Some(true) => Ok(()),
                Some(false) => Err(failure("the copy inside the app is damaged")),
                None => Err(failure("the copy inside the app could not be verified")),
            })
            .and_then(|()| {
                let _ = fs::remove_file(self.record());
                fs::rename(&partial, &self.program)
                    .and_then(|()| self.write_record(&digest(&bytes)))
                    .map_err(describe)
            });
        if written.is_err() {
            let _ = fs::remove_file(&partial);
        }
        written.map(|()| match present {
            Some(_) => Installed::Replaced,
            None => Installed::Copied,
        })
    }

    fn ask(
        &self,
        args: &[&str],
        input: Option<&[u8]>,
        limit: Duration,
    ) -> Result<Answer, CredentialError> {
        if !self.program.exists() {
            self.install()?;
        }
        if self.quitting.out_of_time() {
            return Err(failure(STOPPED));
        }
        let mut child = Command::new(&self.program)
            .args(args)
            .stdin(match input {
                Some(_) => Stdio::piped(),
                None => Stdio::null(),
            })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| failure(format!("it could not start: {error}")))?;
        if let (Some(mut pipe), Some(value)) = (child.stdin.take(), input) {
            // A helper that refuses the request exits without reading, and its code says why.
            let _ = pipe.write_all(value);
        }
        let started = Instant::now();
        let status = loop {
            if let Some(status) = child.try_wait()? {
                break status;
            }
            let stop = if self.quitting.out_of_time() {
                Some(failure(STOPPED))
            } else if started.elapsed() >= limit {
                Some(
                    failure(
                        "macOS got no answer about access to the Keychain; quit and reopen Rumo Server",
                    )
                    .as_refused(),
                )
            } else {
                None
            };
            if let Some(error) = stop {
                let _ = child.kill();
                let _ = child.wait();
                return Err(error);
            }
            thread::sleep(POLL);
        };
        let mut out = Vec::new();
        let mut err = String::new();
        if let Some(mut pipe) = child.stdout.take() {
            pipe.read_to_end(&mut out)?;
        }
        if let Some(mut pipe) = child.stderr.take() {
            pipe.read_to_string(&mut err)?;
        }
        let code = status
            .code()
            .ok_or_else(|| failure("it was stopped by a signal"))?;
        Ok(Answer {
            code,
            out,
            err: err.trim().to_string(),
        })
    }

    pub fn can_run(&self) -> Result<(), CredentialError> {
        let answer = self.ask(&["version"], None, CHECK_LIMIT)?;
        if answer.code == EXIT_OK && answer.out == format!("{VERSION}\n").into_bytes() {
            Ok(())
        } else {
            Err(answer.refusal())
        }
    }

    pub fn check(&self, service: &str, account: &str) -> Result<Readiness, CredentialError> {
        let answer = self.ask(&["check", service, account], None, CHECK_LIMIT)?;
        match answer.code {
            EXIT_OK => Ok(Readiness::Readable),
            EXIT_ABSENT => Ok(Readiness::Absent),
            EXIT_WOULD_ASK => Ok(Readiness::WouldAsk),
            _ => Err(answer.refusal()),
        }
    }
}

impl CredentialStore for Helper {
    fn get(&self, service: &str, account: &str) -> Result<Option<String>, CredentialError> {
        let answer = self.ask(&["get", service, account], None, self.answer_limit)?;
        match answer.code {
            EXIT_OK => String::from_utf8(answer.out)
                .map(Some)
                .map_err(|_| failure("the item is not text")),
            EXIT_ABSENT => Ok(None),
            _ => Err(answer.refusal()),
        }
    }

    fn set(&self, service: &str, account: &str, value: &str) -> Result<(), CredentialError> {
        let input = frame(value.as_bytes());
        let answer = self.ask(&["set", service, account], Some(&input), self.answer_limit)?;
        match answer.code {
            EXIT_OK => Ok(()),
            _ => Err(answer.refusal()),
        }
    }

    fn delete(&self, service: &str, account: &str) -> Result<(), CredentialError> {
        let answer = self.ask(&["delete", service, account], None, self.answer_limit)?;
        match answer.code {
            EXIT_OK => Ok(()),
            _ => Err(answer.refusal()),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Move {
    Before,
    Done(usize),
}

pub struct HelperStore {
    old: Box<dyn CredentialStore>,
    new: Box<dyn CredentialStore>,
    root: PathBuf,
}

impl HelperStore {
    pub fn new(
        old: Box<dyn CredentialStore>,
        new: Box<dyn CredentialStore>,
        root: &Path,
    ) -> HelperStore {
        HelperStore {
            old,
            new,
            root: root.to_path_buf(),
        }
    }

    pub fn moved(&self) -> bool {
        moved_marker(&self.root).is_file()
    }

    fn lock_file(&self) -> io::Result<File> {
        let folder = helper_folder(&self.root);
        DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(&folder)?;
        OpenOptions::new()
            .create(true)
            .append(true)
            .open(folder.join(LOCK_FILE))
    }

    // The move holds the lock while a dialog is up, so nobody else may wait for it for long.
    fn lock_briefly(&self) -> Result<Option<File>, CredentialError> {
        if !self.root.is_dir() {
            return Ok(None);
        }
        let Ok(guard) = self.lock_file() else {
            return Ok(None);
        };
        let started = Instant::now();
        while unsafe { libc::flock(guard.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
            if started.elapsed() >= LOCK_LIMIT {
                return Err(CredentialError::new(WAITING).as_refused());
            }
            thread::sleep(POLL);
        }
        Ok(Some(guard))
    }

    pub fn move_items(&self, service: &str) -> Result<Move, CredentialError> {
        let guard = self.lock_file()?;
        if unsafe { libc::flock(guard.as_raw_fd(), libc::LOCK_EX) } != 0 {
            return Err(io::Error::last_os_error().into());
        }
        if self.moved() {
            return Ok(Move::Before);
        }
        let mut found = Vec::new();
        for account in ACCOUNTS {
            if let Some(value) = self.old.get(service, account)?
                && !value.is_empty()
            {
                found.push((account, value));
            }
        }
        let target = moved_service(service);
        for (account, value) in &found {
            self.new.set(&target, account, value)?;
            if self.new.get(&target, account)?.as_ref() != Some(value) {
                return Err(failure(format!("{account} does not read back")));
            }
        }
        let marker = moved_marker(&self.root);
        let partial = marker.with_extension("partial");
        fs::write(&partial, "1\n")?;
        fs::rename(&partial, &marker)?;
        Ok(Move::Done(found.len()))
    }
}

impl CredentialStore for HelperStore {
    fn get(&self, service: &str, account: &str) -> Result<Option<String>, CredentialError> {
        let _guard = if self.moved() {
            None
        } else {
            self.lock_briefly()?
        };
        if self.moved() {
            self.new.get(&moved_service(service), account)
        } else {
            self.old.get(service, account)
        }
    }

    fn set(&self, service: &str, account: &str, value: &str) -> Result<(), CredentialError> {
        let _guard = self.lock_briefly()?;
        if self.moved() {
            self.new.set(&moved_service(service), account, value)
        } else {
            self.old.set(service, account, value)
        }
    }

    // A deleted secret must not stay behind in the items an older version reads.
    fn delete(&self, service: &str, account: &str) -> Result<(), CredentialError> {
        let _guard = self.lock_briefly()?;
        let old = self.old.delete(service, account);
        let target = moved_service(service);
        // With no helper to ask, the app removes the new items itself, which asks nothing.
        let new = if self.moved() || installed_helper(&self.root).is_file() {
            self.new.delete(&target, account)
        } else {
            self.old.delete(&target, account)
        };
        new.and(old)
    }
}

pub struct Opened {
    pub store: Arc<dyn CredentialStore>,
    pub quitting: Arc<Quitting>,
    keychain: Option<(Helper, Arc<HelperStore>)>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LookFailure {
    WouldAsk,
    NoAnswer(String),
}

impl fmt::Display for LookFailure {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            LookFailure::WouldAsk => f.write_str("macOS would ask before the Keychain can be read"),
            LookFailure::NoAnswer(error) => f.write_str(error),
        }
    }
}

pub const WORKER_ACCOUNTS: [&str; 2] = [WORKER_TOKEN, WORKER_DATA_KEY];

pub type Unasked = Arc<dyn Fn() -> Result<(), LookFailure> + Send + Sync>;

// Fails where a read would put a dialog on the screen. Before the move the items can be read only by
// the ad-hoc build that stored them, so macOS asks the next one.
pub fn readable_unasked(
    helper: &Helper,
    store: &HelperStore,
    service: &str,
    accounts: &[&str],
) -> Result<(), LookFailure> {
    if !store.moved() {
        return Err(LookFailure::WouldAsk);
    }
    let target = moved_service(service);
    for account in accounts {
        match helper.check(&target, account) {
            Ok(Readiness::Readable | Readiness::Absent) => {}
            Ok(Readiness::WouldAsk) => return Err(LookFailure::WouldAsk),
            Err(error) => return Err(LookFailure::NoAnswer(error.to_string())),
        }
    }
    Ok(())
}

impl Opened {
    pub fn unasked(&self, service: String, accounts: &'static [&'static str]) -> Unasked {
        let keychain = self.keychain.clone();
        Arc::new(move || match &keychain {
            Some((helper, store)) => readable_unasked(helper, store, &service, accounts),
            None => Ok(()),
        })
    }

    pub fn can_look(&self) -> Arc<dyn Fn() -> bool + Send + Sync> {
        let keychain = self.keychain.clone();
        Arc::new(move || keychain.as_ref().is_none_or(|(_, store)| store.moved()))
    }

    pub fn mover(&self, service: String, log: AppLog) -> Arc<dyn Fn() + Send + Sync> {
        let keychain = self.keychain.clone();
        Arc::new(move || {
            if let Some((helper, store)) = &keychain {
                move_to_helper(helper, store, &service, &log);
            }
        })
    }
}

pub fn move_to_helper(helper: &Helper, store: &HelperStore, service: &str, log: &AppLog) {
    let kept = "the earlier Keychain items stay in use";
    match helper.install() {
        Ok(Installed::Kept) => {}
        Ok(Installed::Copied) => log.info("Keychain helper installed"),
        Ok(Installed::Replaced) => log.error(
            "the Keychain helper was damaged and was replaced: macOS may ask once for each item",
        ),
        Err(error) => {
            log.error(&error.to_string());
            return;
        }
    }
    if store.moved() {
        return;
    }
    if let Err(error) = helper.can_run() {
        log.error(&format!("Keychain items not moved, {kept}: {error}"));
        return;
    }
    match store.move_items(service) {
        Ok(Move::Before) => {}
        Ok(Move::Done(count)) => log.info(&format!("{count} Keychain item(s) moved to the helper")),
        Err(error) => log.error(&format!("Keychain items not moved, {kept}: {error}")),
    }
}

pub fn open_store(overrides: &Overrides, root: &Root, resources: &Path) -> Opened {
    let quitting = Arc::new(Quitting::default());
    if let Some(file) = &overrides.credential_store_file {
        return Opened {
            store: Arc::new(FileStore::new(file.clone())),
            quitting,
            keychain: None,
        };
    }
    refuse_the_real_service(&root.keychain_service());
    let helper = Helper::new(
        installed_helper(root.path()),
        resources.join(BUNDLED_HELPER),
    )
    .stopped_by(Arc::clone(&quitting));
    let store = Arc::new(HelperStore::new(
        Box::new(KeychainStore),
        Box::new(helper.clone()),
        root.path(),
    ));
    Opened {
        store: store.clone(),
        quitting,
        keychain: Some((helper, store)),
    }
}
