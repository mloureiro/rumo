use std::io;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use crate::durations::TIMINGS_ENV;
use crate::keychain_protocol::PROMPTS_ENV;
use crate::launchctl::Launchctl;
use crate::login_item::LABEL;
use crate::overrides::{
    CREDENTIAL_STORE_ENV, E2E_ENV, LAUNCH_AGENTS_ENV, OPEN_PROGRAM_ENV, RELEASES_URL_ENV,
    RESOURCES_ENV, UPDATE_TIMINGS_ENV,
};
use crate::paths::{ROOT_ENV, Root};
use crate::updates::bundle::EXECUTABLE_RELATIVE;

const OPEN: &str = "/usr/bin/open";
const PASSED_ON: [&str; 9] = [
    E2E_ENV,
    CREDENTIAL_STORE_ENV,
    LAUNCH_AGENTS_ENV,
    RESOURCES_ENV,
    OPEN_PROGRAM_ENV,
    RELEASES_URL_ENV,
    PROMPTS_ENV,
    TIMINGS_ENV,
    UPDATE_TIMINGS_ENV,
];

pub trait Launcher {
    // The way the app is usually started.
    fn start(&self, bundle: &Path) -> io::Result<()>;
    // The way that works whatever launchd holds.
    fn open(&self, bundle: &Path) -> io::Result<()>;
}

pub struct SystemLauncher<'a> {
    pub root: Root,
    pub launchctl: &'a dyn Launchctl,
    pub open_program: Option<PathBuf>,
    pub env: &'a dyn Fn(&str) -> Option<String>,
}

impl SystemLauncher<'_> {
    // The login item starts the app of the default root only.
    fn has_login_job(&self, bundle: &Path) -> bool {
        self.root.is_default()
            && self
                .launchctl
                .loaded_program(LABEL)
                .is_some_and(|program| program == bundle.join(EXECUTABLE_RELATIVE))
    }
}

impl Launcher for SystemLauncher<'_> {
    fn start(&self, bundle: &Path) -> io::Result<()> {
        if self.has_login_job(bundle) && self.launchctl.kickstart(LABEL).is_ok() {
            return Ok(());
        }
        self.open(bundle)
    }

    fn open(&self, bundle: &Path) -> io::Result<()> {
        let program = self.open_program.clone().unwrap_or_else(|| OPEN.into());
        let mut command = Command::new(program);
        command.arg("-n");
        if !self.root.is_default() {
            command
                .arg("--env")
                .arg(format!("{ROOT_ENV}={}", self.root.path().display()));
        }
        for name in PASSED_ON {
            if let Some(value) = (self.env)(name) {
                command.arg("--env").arg(format!("{name}={value}"));
            }
        }
        let status = command
            .arg(bundle)
            .env_remove(ROOT_ENV)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()?;
        if status.success() {
            Ok(())
        } else {
            Err(io::Error::other(format!("open: {status}")))
        }
    }
}
