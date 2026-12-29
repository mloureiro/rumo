use std::sync::{Arc, Mutex};

use serde::Serialize;

use crate::log_file::AppLog;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Busy {
    Enrolment,
    Backup,
    Recovery,
    Update,
    // A dialog of the tray app holds its main thread, so an update must not quit under it.
    Dialog,
    Quit,
}

impl Busy {
    pub fn reason(self) -> &'static str {
        match self {
            Busy::Enrolment => "a worker enrolment is running",
            Busy::Backup => "a backup is running",
            Busy::Recovery => "a recovery action is running",
            Busy::Update => "an update is starting",
            Busy::Dialog => "a dialog is open",
            Busy::Quit => "the app is quitting",
        }
    }
}

fn conflicts(wanted: Busy, active: &[Busy]) -> Option<Busy> {
    let mut actions = active.iter().copied().filter(|kind| *kind != Busy::Dialog);
    match wanted {
        Busy::Quit => None,
        Busy::Dialog => actions.find(|kind| matches!(kind, Busy::Update | Busy::Quit)),
        Busy::Update => active.first().copied(),
        Busy::Enrolment => actions.find(|kind| {
            matches!(
                kind,
                Busy::Enrolment | Busy::Recovery | Busy::Update | Busy::Quit
            )
        }),
        Busy::Backup | Busy::Recovery => actions.next(),
    }
}

pub type Changed = Arc<dyn Fn() + Send + Sync>;

struct Inner {
    active: Mutex<Vec<Busy>>,
    changed: Changed,
    log: AppLog,
}

#[derive(Clone)]
pub struct Activity(Arc<Inner>);

pub struct Ticket {
    inner: Arc<Inner>,
    kind: Busy,
    keep: bool,
}

impl Activity {
    pub fn new(log: AppLog, changed: Changed) -> Activity {
        Activity(Arc::new(Inner {
            active: Mutex::new(Vec::new()),
            changed,
            log,
        }))
    }

    // The actions that run. An open dialog is not one.
    pub fn active(&self) -> Vec<Busy> {
        let active = self.0.active.lock().unwrap();
        active
            .iter()
            .copied()
            .filter(|kind| *kind != Busy::Dialog)
            .collect()
    }

    pub fn is_busy(&self) -> bool {
        !self.active().is_empty()
    }

    pub fn begin(&self, kind: Busy) -> Result<Ticket, Busy> {
        {
            let mut active = self.0.active.lock().unwrap();
            if let Some(blocking) = conflicts(kind, &active) {
                return Err(blocking);
            }
            active.push(kind);
        }
        (self.0.changed)();
        Ok(Ticket {
            inner: Arc::clone(&self.0),
            kind,
            keep: false,
        })
    }

    pub fn refused(&self, action: &str, reason: &str) {
        self.0.log.info(&format!("refused {action}: {reason}"));
    }
}

impl Ticket {
    pub fn keep(mut self) {
        self.keep = true;
    }
}

impl Drop for Ticket {
    fn drop(&mut self) {
        if self.keep {
            return;
        }
        {
            let mut active = self.inner.active.lock().unwrap();
            if let Some(position) = active.iter().position(|kind| *kind == self.kind) {
                active.remove(position);
            }
        }
        (self.inner.changed)();
    }
}
