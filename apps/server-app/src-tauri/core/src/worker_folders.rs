use std::ffi::OsString;
use std::path::Path;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::cli_run::{Output, SHORT, reason_of, run_program};
use crate::cli_wrapper;
use crate::menu::Confirmation;
use crate::worker_paths::fallback_tail;
use crate::worker_setup::WorkerSetup;

const IN_USE_EXIT: i32 = 4;
const NOT_ABSOLUTE: &str = "the folder path must be absolute";
const NOT_LISTED: &str = "that folder is not in the list";
const NO_ANSWER: &str = "no answer";
pub const IN_USE_REFUSAL: &str = "in-use";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Folder {
    pub id: String,
    pub path: String,
    pub repo: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct FolderList {
    pub configured: bool,
    pub directories: Vec<Folder>,
}

pub fn parse_list(stdout: &str) -> Result<FolderList, String> {
    serde_json::from_str(stdout.trim())
        .map_err(|error| format!("the folder list is not valid: {error}"))
}

pub fn is_listed(folders: &[Folder], path: &str) -> bool {
    folders
        .iter()
        .any(|folder| Path::new(&folder.path) == Path::new(path))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AddPlan {
    Cancelled,
    AlreadyListed,
    Run,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RemovePlan {
    Confirm,
    NotListed,
}

pub fn plan_add(picked: Option<&str>, listed: Option<&[Folder]>) -> AddPlan {
    match picked {
        None => AddPlan::Cancelled,
        Some(path) if listed.is_some_and(|folders| is_listed(folders, path)) => {
            AddPlan::AlreadyListed
        }
        Some(_) => AddPlan::Run,
    }
}

pub fn plan_remove(path: &str, listed: Option<&[Folder]>) -> RemovePlan {
    if listed.is_some_and(|folders| is_listed(folders, path)) {
        RemovePlan::Confirm
    } else {
        RemovePlan::NotListed
    }
}

pub fn remove_confirmation(path: &str) -> Confirmation {
    Confirmation {
        message: "Remove this folder?",
        detail: format!(
            "{path}\n\nThe worker stops taking tasks there. The folder and its files stay on this Mac."
        ),
        confirm: "Remove",
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RemoveError {
    InUse(String),
    Failed(String),
}

pub struct WorkerFolders {
    setup: Arc<WorkerSetup>,
}

impl WorkerFolders {
    pub fn new(setup: Arc<WorkerSetup>) -> WorkerFolders {
        WorkerFolders { setup }
    }

    fn run(&self, args: &[&str], path: Option<&str>) -> Result<Output, String> {
        cli_wrapper::prepare_base(&self.setup)?;
        let mut argv: Vec<OsString> = args.iter().map(OsString::from).collect();
        if let Some(path) = path {
            argv.push("--".into());
            argv.push(path.into());
        }
        let env = self.setup.env(&fallback_tail(&self.setup.home));
        run_program(&self.setup.paths.cli_link(), &argv, &env, SHORT)
    }

    pub fn list(&self) -> Result<FolderList, String> {
        let output = self.run(&["dirs", "list", "--json"], None)?;
        if output.code == 0 {
            parse_list(&output.stdout)
        } else {
            Err(reason_of(&output))
        }
    }

    pub fn add(&self, path: &str) -> Result<(), String> {
        if !Path::new(path).is_absolute() {
            return Err(NOT_ABSOLUTE.to_string());
        }
        let output = self.run(&["dirs", "add"], Some(path))?;
        if output.code == 0 {
            Ok(())
        } else {
            Err(reason_of(&output))
        }
    }

    pub fn remove(&self, path: &str) -> Result<(), RemoveError> {
        if !Path::new(path).is_absolute() {
            return Err(RemoveError::Failed(NOT_ABSOLUTE.to_string()));
        }
        let output = self
            .run(&["dirs", "rm"], Some(path))
            .map_err(RemoveError::Failed)?;
        match output.code {
            0 => Ok(()),
            IN_USE_EXIT => Err(RemoveError::InUse(reason_of(&output))),
            _ => Err(RemoveError::Failed(reason_of(&output))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum FolderOutcomeKind {
    Added,
    AlreadyListed,
    Cancelled,
    Removed,
    InUse,
    AddFailed,
    RemoveFailed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FolderOutcome {
    pub kind: FolderOutcomeKind,
    pub path: String,
    pub reason: Option<String>,
}

impl FolderOutcome {
    pub fn new(kind: FolderOutcomeKind, path: &str) -> FolderOutcome {
        FolderOutcome {
            kind,
            path: path.to_string(),
            reason: None,
        }
    }

    fn failed(kind: FolderOutcomeKind, path: &str, reason: String) -> FolderOutcome {
        FolderOutcome {
            reason: Some(reason),
            ..FolderOutcome::new(kind, path)
        }
    }

    pub fn not_listed(path: &str) -> FolderOutcome {
        FolderOutcome::failed(
            FolderOutcomeKind::RemoveFailed,
            path,
            NOT_LISTED.to_string(),
        )
    }

    pub fn of_add(path: &str, reply: &Value) -> FolderOutcome {
        if reply["ok"] == true {
            FolderOutcome::new(FolderOutcomeKind::Added, path)
        } else {
            FolderOutcome::failed(FolderOutcomeKind::AddFailed, path, reason_in(reply))
        }
    }

    pub fn of_remove(path: &str, reply: &Value) -> FolderOutcome {
        if reply["ok"] == true {
            FolderOutcome::new(FolderOutcomeKind::Removed, path)
        } else if reply["refusal"] == IN_USE_REFUSAL {
            FolderOutcome::new(FolderOutcomeKind::InUse, path)
        } else {
            FolderOutcome::failed(FolderOutcomeKind::RemoveFailed, path, reason_in(reply))
        }
    }
}

fn reason_in(reply: &Value) -> String {
    reply["message"].as_str().unwrap_or(NO_ANSWER).to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FoldersView {
    pub connected: bool,
    pub folders: Option<Vec<Folder>>,
    pub read_failure: Option<String>,
    pub outcome: Option<FolderOutcome>,
}

impl FoldersView {
    pub fn of(
        connected: bool,
        listed: Result<FolderList, String>,
        outcome: Option<FolderOutcome>,
    ) -> FoldersView {
        let (folders, read_failure) = match listed {
            Ok(list) => (Some(list.directories), None),
            Err(reason) => (None, Some(reason)),
        };
        FoldersView {
            connected,
            folders,
            read_failure,
            outcome,
        }
    }
}
