use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::redact::redact;
use crate::timestamp;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Reason {
    Keychain,
    Credentials,
    Crash,
    Setup,
}

impl Reason {
    pub fn name(self) -> &'static str {
        match self {
            Reason::Keychain => "keychain",
            Reason::Credentials => "credentials",
            Reason::Crash => "crash",
            Reason::Setup => "setup",
        }
    }

    pub fn row_text(self) -> &'static str {
        match self {
            Reason::Keychain => "Stopped \u{2014} waiting for Keychain access",
            Reason::Credentials => "Stopped \u{2014} the credentials command failed",
            Reason::Crash => "Stopped \u{2014} it exits when it starts",
            Reason::Setup => "Stopped \u{2014} it could not be set up",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Stop {
    pub reason: Reason,
    // macOS refused, or would ask: no dialog is on the screen to answer.
    pub refused: bool,
    pub detail: String,
    pub since: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum MarkState {
    Asking,
    Ok,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Mark {
    pub state: MarkState,
    pub at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    // Absent from a mark an earlier version wrote.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub refused: bool,
}

impl Mark {
    pub fn read(path: &Path) -> Option<Mark> {
        serde_json::from_str(&fs::read_to_string(path).ok()?).ok()
    }

    pub fn blames_keychain(&self) -> bool {
        self.state == MarkState::Asking || self.refused
    }

    pub fn write(
        path: &Path,
        state: MarkState,
        error: Option<&str>,
        refused: bool,
    ) -> io::Result<()> {
        let mark = Mark {
            state,
            at: timestamp::now(),
            error: error.map(redact),
            refused,
        };
        if let Some(folder) = path.parent() {
            fs::create_dir_all(folder)?;
        }
        // Several processes of the worker write at once, so each has its own partial file.
        let partial = path.with_extension(format!("{}.partial", std::process::id()));
        OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .mode(0o600)
            .open(&partial)?
            .write_all(serde_json::to_string(&mark)?.as_bytes())?;
        fs::rename(partial, path)
    }
}

#[derive(Debug, Clone, Copy)]
pub enum Known<'a> {
    Reading,
    Refused(&'a str),
    Unreadable(&'a str),
    Setup(&'a str),
    Process {
        exited: Option<&'a str>,
        mark: Option<&'a Mark>,
    },
}

pub fn stop(known: Known, since: &str) -> Stop {
    let (reason, refused, detail) = match known {
        Known::Reading => (
            Reason::Keychain,
            false,
            "macOS has not answered the read of the Keychain".to_string(),
        ),
        Known::Refused(error) => (Reason::Keychain, true, error.to_string()),
        Known::Unreadable(error) => (Reason::Credentials, false, error.to_string()),
        Known::Setup(error) => (Reason::Setup, false, error.to_string()),
        Known::Process { exited, mark } => match mark {
            // The CLI ends a credentials command that got no answer, and its dialog with it.
            Some(mark) if mark.state == MarkState::Asking => (
                Reason::Keychain,
                exited.is_some(),
                "the credentials command got no answer".to_string(),
            ),
            Some(mark) if mark.state == MarkState::Failed => (
                if mark.refused {
                    Reason::Keychain
                } else {
                    Reason::Credentials
                },
                mark.refused,
                mark.error
                    .clone()
                    .unwrap_or_else(|| "the credentials command failed".to_string()),
            ),
            _ => (
                Reason::Crash,
                false,
                match exited {
                    Some(name) => format!("{name} exited"),
                    None => "the worker did not come up".to_string(),
                },
            ),
        },
    };
    Stop {
        reason,
        refused,
        detail,
        since: since.to_string(),
    }
}
