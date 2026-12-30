use std::fs;
use std::io;
use std::path::PathBuf;
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::log_file::AppLog;
use crate::paths::AppPaths;
use crate::status::{RowState, Status};
use crate::updates::document;
use crate::updates::journal::{Journal, Kind, Step};

const POLL: Duration = Duration::from_millis(250);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Report {
    pub version: String,
    pub pid: u32,
    pub api: bool,
    pub worker: bool,
    // The reason of a worker that is published as stopped.
    #[serde(default)]
    pub stopped: Option<String>,
}

impl Report {
    pub fn of(version: &str, status: &Status) -> Report {
        Report {
            version: version.to_string(),
            pid: std::process::id(),
            api: status.api.state == RowState::Running,
            worker: status.worker.state == RowState::Running,
            stopped: status
                .worker_stop
                .as_ref()
                .map(|stop| stop.reason.name().to_string()),
        }
    }

    pub fn read(paths: &AppPaths) -> Option<Report> {
        let bytes = fs::read(paths.update_started()).ok()?;
        serde_json::from_slice(&bytes).ok()
    }

    pub fn write(&self, paths: &AppPaths) -> io::Result<()> {
        document::write(&paths.update_started(), self)
    }
}

// True while an updater waits to hear from the app that is starting.
pub fn is_awaited(paths: &AppPaths, log: &AppLog) -> bool {
    Journal::load(&paths.update_journal(), log)
        .job
        .is_some_and(|job| {
            job.kind == Kind::Server && matches!(job.step, Step::Replacing | Step::Starting)
        })
}

// `status` answers `None` once the app is stopping.
pub fn report(
    paths: PathBuf,
    version: String,
    log: AppLog,
    status: impl Fn() -> Option<Status> + Send + 'static,
) {
    let paths = AppPaths::new(&paths);
    if !is_awaited(&paths, &log) {
        return;
    }
    thread::spawn(move || {
        let mut written = None;
        while is_awaited(&paths, &log) {
            let Some(status) = status() else { return };
            let next = Report::of(&version, &status);
            if written.as_ref() != Some(&next) {
                match next.write(&paths) {
                    Ok(()) => written = Some(next),
                    Err(error) => log.error(&format!("the start report was not written: {error}")),
                }
            }
            thread::sleep(POLL);
        }
    });
}
