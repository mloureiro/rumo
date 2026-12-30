use serde_json::{Value, json};

use crate::status::Status;
use crate::worker_stop::{Reason, Stop};

pub const TITLE: &str = "The worker is stopped";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Alert {
    Show { title: &'static str, body: String },
    Withdraw,
}

impl Alert {
    pub fn to_json(&self) -> Value {
        match self {
            Alert::Show { title, body } => {
                json!({ "type": "alert", "alert": "show", "title": title, "body": body })
            }
            Alert::Withdraw => json!({ "type": "alert", "alert": "withdraw" }),
        }
    }
}

fn body(stop: &Stop, noted: usize) -> String {
    let said = match stop.reason {
        Reason::Keychain if stop.refused => {
            "macOS refused access to the Keychain. Choose Restart worker in the menu to be asked again, then Always Allow."
        }
        Reason::Keychain => {
            "macOS is asking for access to the Keychain. Choose Always Allow and the worker starts."
        }
        Reason::Credentials => "Its credentials command fails. Rumo Server keeps trying.",
        Reason::Crash => "It exits when it starts. Rumo Server keeps trying.",
        Reason::Setup => "It could not be set up. Rumo Server keeps trying.",
    };
    match noted {
        0 => said.to_string(),
        1 => format!("{said} 1 task waits for it."),
        more => format!("{said} {more} tasks wait for it."),
    }
}

// `last` is `None` when the app starts: what an earlier run left on screen goes then.
pub fn alert(last: Option<&Status>, next: &Status, noted: usize) -> Option<Alert> {
    // A refusal has its own text, and an open dialog that gets refused can no longer be answered.
    let kind = |stop: &Stop| (stop.reason, stop.refused);
    let shown = last.and_then(|status| status.worker_stop.as_ref().map(kind));
    match &next.worker_stop {
        Some(stop) if shown != Some(kind(stop)) => Some(Alert::Show {
            title: TITLE,
            body: body(stop, noted),
        }),
        None if last.is_none() || shown.is_some() => Some(Alert::Withdraw),
        _ => None,
    }
}
