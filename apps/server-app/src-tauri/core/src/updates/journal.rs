use std::collections::BTreeMap;
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::log_file::AppLog;
use crate::updates::document::{self, Fields};

pub const FORMAT: u64 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Kind {
    Server,
    Web,
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum When {
    Idle,
    Now,
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum By {
    Owner,
    Auto,
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Step {
    Queued,
    Downloading,
    Waiting,
    Stopping,
    Copying,
    Replacing,
    Starting,
    Returning,
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Verdict {
    Updated,
    WentBack,
    Failed,
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TaskState {
    Back,
    MovedOn,
    Nudged,
    Missing,
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Latest {
    pub server: Option<String>,
    pub web: Option<String>,
    // True when `web` needs more than this server has, so only a server update brings it.
    #[serde(rename = "webWithServer")]
    pub web_with_server: bool,
    #[serde(flatten)]
    pub extra: Fields,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LastCheck {
    pub at: String,
    pub ok: bool,
    #[serde(default)]
    pub reason: Option<String>,
    #[serde(default, rename = "goodAt")]
    pub good_at: Option<String>,
    #[serde(flatten)]
    pub extra: Fields,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Swap {
    pub app: PathBuf,
    pub staged: PathBuf,
    pub data_dir: PathBuf,
    pub backup_dir: PathBuf,
    pub worker_ran: bool,
    pub back: bool,
    pub copy: Option<String>,
    pub schema_before: Option<String>,
    pub going_back: Option<String>,
    pub restored: Option<u64>,
    #[serde(flatten)]
    pub extra: Fields,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub kind: Kind,
    pub when: When,
    pub by: By,
    pub queued_at: String,
    pub step: Step,
    pub from: String,
    pub to: String,
    #[serde(default)]
    pub tasks: Vec<String>,
    #[serde(default)]
    pub swap: Option<Swap>,
    #[serde(flatten)]
    pub extra: Fields,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TaskResult {
    pub id: String,
    pub state: TaskState,
    #[serde(flatten)]
    pub extra: Fields,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobResult {
    pub kind: Kind,
    pub outcome: Verdict,
    #[serde(default)]
    pub reason: Option<String>,
    pub from: String,
    pub to: String,
    pub started_at: String,
    pub ended_at: String,
    #[serde(default)]
    pub tasks: Vec<TaskResult>,
    #[serde(flatten)]
    pub extra: Fields,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct StopSeen {
    pub reason: String,
    pub detail: String,
    pub since: String,
    #[serde(flatten)]
    pub extra: Fields,
}

// The last time the app stopped and started again, however that happened. A task with no verdict yet
// is only an id, under the key `noted`, as in a result.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Restart {
    // `None` when the app did not stop cleanly.
    pub stopped_at: Option<String>,
    pub started_at: Option<String>,
    pub up_at: Option<String>,
    pub ended_at: Option<String>,
    pub from: String,
    pub to: String,
    pub stop: Option<StopSeen>,
    pub tasks: Vec<TaskResult>,
    #[serde(flatten)]
    pub extra: Fields,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Left {
    pub version: String,
    pub code: String,
    #[serde(flatten)]
    pub extra: Fields,
}

// The `code` of a `Left` that holds back every newer server version, not only its own.
pub const WENT_BACK: &str = "went-back";

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Journal {
    pub v: u64,
    pub installed: Option<String>,
    pub latest: Latest,
    pub last_check: Option<LastCheck>,
    pub job: Option<Job>,
    pub result: Option<JobResult>,
    pub restart: Option<Restart>,
    // The version going back returns the browser client to, while it was the last thing updated.
    pub web_back: Option<String>,
    pub app_management: bool,
    pub left: Option<Left>,
    pub nudged: Vec<String>,
    // The tasks "continua" could not be sent to, with what the owner is told.
    pub unsent: BTreeMap<String, String>,
    #[serde(flatten)]
    pub extra: Fields,
}

impl Default for Journal {
    fn default() -> Journal {
        Journal {
            v: FORMAT,
            installed: None,
            latest: Latest::default(),
            last_check: None,
            job: None,
            result: None,
            restart: None,
            web_back: None,
            app_management: false,
            left: None,
            nudged: Vec::new(),
            unsent: BTreeMap::new(),
            extra: Fields::new(),
        }
    }
}

impl Journal {
    pub fn load(file: &Path, log: &AppLog) -> Journal {
        let mut fields = document::read(file, log);
        Journal {
            v: document::take(&mut fields, "v", log).unwrap_or(FORMAT),
            installed: document::take(&mut fields, "installed", log),
            latest: document::take(&mut fields, "latest", log).unwrap_or_default(),
            last_check: document::take(&mut fields, "lastCheck", log),
            job: document::take(&mut fields, "job", log),
            result: document::take(&mut fields, "result", log),
            restart: document::take(&mut fields, "restart", log),
            web_back: document::take(&mut fields, "webBack", log),
            app_management: document::take(&mut fields, "appManagement", log).unwrap_or_default(),
            left: document::take(&mut fields, "left", log),
            nudged: document::take(&mut fields, "nudged", log).unwrap_or_default(),
            unsent: document::take(&mut fields, "unsent", log).unwrap_or_default(),
            extra: fields,
        }
    }

    pub fn save(&self, file: &Path) -> io::Result<()> {
        document::write(file, self)
    }
}
