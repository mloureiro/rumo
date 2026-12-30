use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::control::{ControlClient, Reported};
use crate::log_file::AppLog;
use crate::worker_stop::{Reason, Stop};

// The API drops a report it has not heard again for 150 s.
const AGAIN: Duration = Duration::from_secs(60);
const AFTER_FAILURE: Duration = Duration::from_secs(5);
const POLL: Duration = Duration::from_millis(500);

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct WorkerReport {
    owner: String,
    machine: String,
    stopped: Option<Stopped>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
struct Stopped {
    reason: Reason,
    since: String,
}

impl WorkerReport {
    // The detail may hold paths of this Mac, so it is not part of a report.
    pub fn of(owner: &str, machine: &str, stop: Option<&Stop>) -> WorkerReport {
        WorkerReport {
            owner: owner.to_string(),
            machine: machine.to_string(),
            stopped: stop.map(|stop| Stopped {
                reason: stop.reason,
                since: stop.since.clone(),
            }),
        }
    }
}

pub struct Seen {
    pub api_healthy: bool,
    // None while the Mac has no machine name to report about.
    pub report: Option<WorkerReport>,
}

pub struct BoardReporter {
    client: ControlClient,
    log: AppLog,
    sent: Option<(WorkerReport, Instant)>,
    unsupported: bool,
    failing: bool,
}

impl BoardReporter {
    pub fn new(client: ControlClient, log: AppLog) -> BoardReporter {
        BoardReporter {
            client,
            log,
            sent: None,
            unsupported: false,
            failing: false,
        }
    }

    pub fn look(&mut self, now: Instant, seen: Seen) {
        if !seen.api_healthy {
            // An API that comes back remembers nothing.
            self.sent = None;
            return;
        }
        let Some(report) = seen.report else { return };
        if let Some((last, next)) = &self.sent
            && *last == report
            && now < *next
        {
            return;
        }
        let wait = if self.send(&report) {
            AGAIN
        } else {
            AFTER_FAILURE
        };
        self.sent = Some((report, now + wait));
    }

    fn send(&mut self, report: &WorkerReport) -> bool {
        let outcome = serde_json::to_string(report)
            .map_err(|error| error.to_string())
            .and_then(|body| {
                self.client
                    .report_worker(&body)
                    .map_err(|error| error.to_string())
            });
        match outcome {
            Ok(Reported::Taken) => self.failing = false,
            Ok(Reported::Unsupported) => {
                if !self.unsupported {
                    self.log.info("the API does not take worker reports");
                    self.unsupported = true;
                }
            }
            Err(error) => {
                if !self.failing {
                    self.log
                        .error(&format!("worker state not reported: {error}"));
                    self.failing = true;
                }
                return false;
            }
        }
        true
    }
}

// `look` answers `None` once the app is stopping.
pub fn follow(mut reporter: BoardReporter, look: impl Fn() -> Option<Seen> + Send + 'static) {
    thread::spawn(move || {
        while let Some(seen) = look() {
            reporter.look(Instant::now(), seen);
            thread::sleep(POLL);
        }
    });
}
