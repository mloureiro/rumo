use std::io;
use std::path::PathBuf;
use std::process::{Command, Stdio};

pub trait Launchctl: Send + Sync {
    fn bootout(&self, label: &str) -> io::Result<()>;
    fn loaded_program(&self, label: &str) -> Option<PathBuf>;
    fn kickstart(&self, label: &str) -> io::Result<()>;
}

pub struct SystemLaunchctl;

fn target(label: &str) -> String {
    let uid = unsafe { libc::getuid() };
    format!("gui/{uid}/{label}")
}

fn launchctl(args: &[&str]) -> Command {
    let mut command = Command::new("/bin/launchctl");
    command
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null());
    command
}

pub fn program_of(printed: &str) -> Option<PathBuf> {
    printed
        .lines()
        .find_map(|line| line.trim().strip_prefix("program = "))
        .map(PathBuf::from)
}

impl Launchctl for SystemLaunchctl {
    fn bootout(&self, label: &str) -> io::Result<()> {
        launchctl(&["bootout", &target(label)])
            .stdout(Stdio::null())
            .status()
            .map(|_| ())
    }

    fn loaded_program(&self, label: &str) -> Option<PathBuf> {
        let output = launchctl(&["print", &target(label)]).output().ok()?;
        if !output.status.success() {
            return None;
        }
        program_of(&String::from_utf8_lossy(&output.stdout))
    }

    fn kickstart(&self, label: &str) -> io::Result<()> {
        let status = launchctl(&["kickstart", &target(label)])
            .stdout(Stdio::null())
            .status()?;
        if status.success() {
            Ok(())
        } else {
            Err(io::Error::other(format!("launchctl kickstart: {status}")))
        }
    }
}
