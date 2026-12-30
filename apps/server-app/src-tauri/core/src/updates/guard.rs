use std::io;
use std::path::Path;
use std::process::ExitStatus;
use std::thread::sleep;
use std::time::Duration;

use crate::log_file::AppLog;
use crate::paths::AppPaths;
use crate::updates::apply::{self, Limits};
use crate::updates::bundle;
use crate::updates::journal::{Job, Journal, Kind, Step};
use crate::updates::launch::Launcher;

const RUNS: u32 = 3;
const AGAIN: Duration = Duration::from_secs(1);

pub struct Guard<'a> {
    pub paths: AppPaths,
    pub launcher: &'a dyn Launcher,
    pub limits: Limits,
    pub log: AppLog,
}

impl Guard<'_> {
    pub fn run(&self, mut worker: impl FnMut() -> io::Result<ExitStatus>) {
        // Read before the first run: the job may be gone by the time it is needed.
        let app = self.job().and_then(|job| job.swap).map(|swap| swap.app);
        let mut died = false;
        for run in 1..=RUNS {
            let how = match worker() {
                Ok(status) if status.success() => break,
                Ok(status) => status.to_string(),
                Err(error) => error.to_string(),
            };
            died = true;
            self.log.error(&format!(
                "guard: the updater died, run {run} of {RUNS}: {how}"
            ));
            if run < RUNS {
                sleep(AGAIN);
            }
        }
        // A worker that died may have left the app stopped with no job to say so.
        if died && let Some(app) = app {
            self.see_that_the_server_runs(&app);
        }
    }

    fn see_that_the_server_runs(&self, app: &Path) {
        if apply::is_running(&self.paths) {
            return;
        }
        // Before the swap the app lock may still be with the old app, which is quitting.
        let free = || !self.job().is_some_and(before_swap) || !apply::app_is_up(&self.paths);
        if !apply::wait_until(self.limits.relaunch, self.limits.poll, free) {
            self.log
                .error("guard: the app has not quit, it is left as it is");
            return;
        }
        if apply::is_running(&self.paths) {
            return;
        }
        let going_back = self
            .job()
            .and_then(|job| job.swap)
            .is_some_and(|swap| swap.going_back.is_some());
        // An app started now would hand the job to a new updater and quit, without end.
        if going_back {
            self.log.error(
                "guard: going back is half done, the app is not started because the data may be half restored",
            );
            return;
        }
        let up = || apply::app_is_up(&self.paths);
        if !apply::wait_until(self.limits.start, self.limits.poll, up) {
            apply::launch(&self.paths, self.launcher, self.limits, &self.log, app);
        }
    }

    fn job(&self) -> Option<Job> {
        Journal::load(&self.paths.update_journal(), &self.log)
            .job
            .filter(|job| job.kind == Kind::Server)
    }
}

fn before_swap(job: Job) -> bool {
    job.swap.is_some_and(|swap| {
        swap.going_back.is_none()
            && match job.step {
                Step::Stopping | Step::Copying => true,
                Step::Replacing => bundle::version(&swap.app).as_deref() != Some(job.to.as_str()),
                _ => false,
            }
    })
}
