use std::fs::{self, DirBuilder, File, OpenOptions};
use std::io::{self, Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use crate::credentials::{ACCOUNTS, CredentialError, CredentialStore, FileStore, KeychainStore};
use crate::keychain_protocol::{EXIT_ABSENT, EXIT_OK, EXIT_WOULD_ASK, SERVICE};
use crate::log_file::AppLog;
use crate::overrides::Overrides;
use crate::paths::IDENTIFIER;

pub const HELPER_NAME: &str = "rumo-keychain";
pub const BUNDLED_HELPER: &str = "keychain/rumo-keychain";
const MOVED_MARKER: &str = "keychain-moved";
const LOCK_FILE: &str = "keychain.lock";

// macOS keeps a permission dialog up until someone answers, which can be the next morning.
pub const ANSWER_LIMIT: Duration = Duration::from_secs(24 * 60 * 60);
pub const CHECK_LIMIT: Duration = Duration::from_secs(30);
const POLL: Duration = Duration::from_millis(20);

pub fn helper_folder(root: &Path) -> PathBuf {
    root.join("libexec")
}

pub fn installed_helper(root: &Path) -> PathBuf {
    helper_folder(root).join(HELPER_NAME)
}

pub fn moved_marker(root: &Path) -> PathBuf {
    helper_folder(root).join(MOVED_MARKER)
}

pub fn moved_service(service: &str) -> String {
    service.replacen(IDENTIFIER, SERVICE, 1)
}

fn failure(message: impl Into<String>) -> CredentialError {
    CredentialError::new(format!("Keychain helper: {}", message.into()))
}

#[cfg(target_os = "macos")]
fn signature_is_intact(file: &Path) -> io::Result<bool> {
    Ok(Command::new("/usr/bin/codesign")
        .args(["--verify", "--strict"])
        .arg(file)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()?
        .success())
}

#[cfg(not(target_os = "macos"))]
fn signature_is_intact(file: &Path) -> io::Result<bool> {
    Ok(file.is_file())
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
        failure(if self.err.is_empty() {
            format!("it ended with code {}", self.code)
        } else {
            self.err.clone()
        })
    }
}

#[derive(Debug, Clone)]
pub struct Helper {
    program: PathBuf,
    source: PathBuf,
    answer_limit: Duration,
}

impl Helper {
    pub fn new(program: PathBuf, source: PathBuf) -> Helper {
        Helper {
            program,
            source,
            answer_limit: ANSWER_LIMIT,
        }
    }

    pub fn with_answer_limit(mut self, limit: Duration) -> Helper {
        self.answer_limit = limit;
        self
    }

    pub fn program(&self) -> &Path {
        &self.program
    }

    // The copy that exists is the one the Keychain items trust, so only damage replaces it.
    pub fn install(&self) -> Result<Installed, CredentialError> {
        let present = fs::symlink_metadata(&self.program).ok();
        let folder = self
            .program
            .parent()
            .ok_or_else(|| failure("it has no folder"))?;
        let describe = |error: io::Error| failure(format!("it could not be installed: {error}"));
        if present.as_ref().is_some_and(|meta| meta.is_file())
            && signature_is_intact(&self.program).map_err(describe)?
        {
            fs::set_permissions(folder, fs::Permissions::from_mode(0o700)).map_err(describe)?;
            fs::set_permissions(&self.program, fs::Permissions::from_mode(0o700))
                .map_err(describe)?;
            return Ok(Installed::Kept);
        }
        DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(folder)
            .map_err(describe)?;
        fs::set_permissions(folder, fs::Permissions::from_mode(0o700)).map_err(describe)?;
        let partial = folder.join(format!("{HELPER_NAME}.{}.partial", std::process::id()));
        let written = fs::copy(&self.source, &partial)
            .and_then(|_| fs::set_permissions(&partial, fs::Permissions::from_mode(0o700)))
            .and_then(|()| File::open(&partial)?.sync_all())
            .and_then(|()| signature_is_intact(&partial))
            .map_err(describe)
            .and_then(|intact| {
                if intact {
                    fs::rename(&partial, &self.program).map_err(describe)
                } else {
                    Err(failure("the copy inside the app is damaged"))
                }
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
        command: &str,
        service: &str,
        account: &str,
        input: Option<&[u8]>,
        limit: Duration,
    ) -> Result<Answer, CredentialError> {
        if !self.program.exists() {
            self.install()?;
        }
        let mut child = Command::new(&self.program)
            .args([command, service, account])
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
            if started.elapsed() >= limit {
                let _ = child.kill();
                let _ = child.wait();
                return Err(failure(
                    "macOS got no answer about access to the Keychain; restart the worker to be asked again",
                ));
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

    pub fn check(&self, service: &str, account: &str) -> Result<Readiness, CredentialError> {
        let answer = self.ask("check", service, account, None, CHECK_LIMIT)?;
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
        let answer = self.ask("get", service, account, None, self.answer_limit)?;
        match answer.code {
            EXIT_OK => String::from_utf8(answer.out)
                .map(Some)
                .map_err(|_| failure("the item is not text")),
            EXIT_ABSENT => Ok(None),
            _ => Err(answer.refusal()),
        }
    }

    fn set(&self, service: &str, account: &str, value: &str) -> Result<(), CredentialError> {
        let answer = self.ask(
            "set",
            service,
            account,
            Some(value.as_bytes()),
            self.answer_limit,
        )?;
        match answer.code {
            EXIT_OK => Ok(()),
            _ => Err(answer.refusal()),
        }
    }

    fn delete(&self, service: &str, account: &str) -> Result<(), CredentialError> {
        let answer = self.ask("delete", service, account, None, self.answer_limit)?;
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

    fn lock(&self) -> Result<File, CredentialError> {
        let folder = helper_folder(&self.root);
        DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(&folder)?;
        let guard = OpenOptions::new()
            .create(true)
            .append(true)
            .open(folder.join(LOCK_FILE))?;
        if unsafe { libc::flock(guard.as_raw_fd(), libc::LOCK_EX) } != 0 {
            return Err(io::Error::last_os_error().into());
        }
        Ok(guard)
    }

    pub fn move_items(&self, service: &str) -> Result<Move, CredentialError> {
        let _guard = self.lock()?;
        if self.moved() {
            return Ok(Move::Before);
        }
        let mut found = Vec::new();
        for account in ACCOUNTS {
            if let Some(value) = self.old.get(service, account)? {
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
        if self.moved() {
            self.new.get(&moved_service(service), account)
        } else {
            self.old.get(service, account)
        }
    }

    fn set(&self, service: &str, account: &str, value: &str) -> Result<(), CredentialError> {
        let _guard = self.lock()?;
        if self.moved() {
            self.new.set(&moved_service(service), account, value)
        } else {
            self.old.set(service, account, value)
        }
    }

    // A deleted secret must not stay behind in the items an older version reads.
    fn delete(&self, service: &str, account: &str) -> Result<(), CredentialError> {
        let _guard = self.root.is_dir().then(|| self.lock()).transpose()?;
        let old = self.old.delete(service, account);
        let new = if self.moved() || installed_helper(&self.root).is_file() {
            self.new.delete(&moved_service(service), account)
        } else {
            Ok(())
        };
        new.and(old)
    }
}

pub struct Opened {
    pub store: Arc<dyn CredentialStore>,
    keychain: Option<(Helper, Arc<HelperStore>)>,
}

impl Opened {
    pub fn install_helper(&self, log: &AppLog) {
        let Some((helper, _)) = &self.keychain else {
            return;
        };
        match helper.install() {
            Ok(Installed::Kept) => {}
            Ok(Installed::Copied) => log.info("Keychain helper installed"),
            Ok(Installed::Replaced) => log.error(
                "the Keychain helper was damaged and was replaced: macOS may ask once for each item",
            ),
            Err(error) => log.error(&error.to_string()),
        }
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
    if let Err(error) = helper.install() {
        log.error(&format!("Keychain items not moved, {kept}: {error}"));
        return;
    }
    match store.move_items(service) {
        Ok(Move::Before) => {}
        Ok(Move::Done(count)) => log.info(&format!("{count} Keychain item(s) moved to the helper")),
        Err(error) => log.error(&format!("Keychain items not moved, {kept}: {error}")),
    }
}

pub fn open_store(overrides: &Overrides, root: &Path, resources: &Path) -> Opened {
    if let Some(file) = &overrides.credential_store_file {
        return Opened {
            store: Arc::new(FileStore::new(file.clone())),
            keychain: None,
        };
    }
    let helper = Helper::new(installed_helper(root), resources.join(BUNDLED_HELPER));
    let store = Arc::new(HelperStore::new(
        Box::new(KeychainStore),
        Box::new(helper.clone()),
        root,
    ));
    Opened {
        store: store.clone(),
        keychain: Some((helper, store)),
    }
}
