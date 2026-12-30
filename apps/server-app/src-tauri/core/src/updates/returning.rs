use std::time::{Duration, Instant};

use serde_json::Value;

use crate::updates::desk::shortened;
use crate::updates::journal::TaskState;

const DEFAULT_SLOTS: usize = 3;

// The texts of the board's and the CLI's notes, which a change to them does not reach by itself.
const RUN_STARTED: &str = "Moved from todo to running.";
const RUN_ENDED: [&str; 3] = [
    "Moved from running to needs-me.",
    "Moved from running to done.",
    "Moved from running to waiting.",
];
const STOPPED_BY_OWNER: &str = "Stopped by you.";
const PAUSES_AND_WAKES: [&str; 2] = ["rumo: ", "Paused on "];
const INACTIVITY_LIMIT: &str = "Stopped: ";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Seen {
    Running,
    // The board says it runs and this machine has no process for it.
    Stalled,
    MovedOn,
    Todo,
    Ended,
    Failed(String),
}

pub fn seen(answer: &str) -> Option<Seen> {
    let value: Value = serde_json::from_str(answer).ok()?;
    let task = value.get("task")?;
    let closed = task.get("closed").and_then(Value::as_bool) == Some(true);
    match (task.get("status")?.as_str()?, closed) {
        ("running", false) => Some(Seen::Running),
        ("todo", false) => Some(Seen::Todo),
        (status, closed) => Some(last_run(
            value.get("notes").and_then(Value::as_array),
            status == "needs-me" && !closed,
        )),
    }
}

fn note_of<'a>(note: &'a Value, author: &str) -> Option<&'a str> {
    let by_author = note.get("author").and_then(Value::as_str) == Some(author);
    let event = note.get("kind").and_then(Value::as_str) == Some("event");
    note.get("text")?.as_str().filter(|_| by_author && event)
}

fn failure(note: &Value) -> Option<&str> {
    note_of(note, "system").filter(|text| {
        *text != STOPPED_BY_OWNER && !PAUSES_AND_WAKES.iter().any(|own| text.starts_with(own))
    })
}

fn last_run(notes: Option<&Vec<Value>>, waits_for_the_owner: bool) -> Seen {
    let notes = notes.map(Vec::as_slice).unwrap_or_default();
    let start = notes
        .iter()
        .rposition(|note| note_of(note, "server") == Some(RUN_STARTED));
    let run = &notes[start.map_or(0, |at| at + 1)..];
    let failed = run.iter().find_map(failure);
    let stopped = run
        .iter()
        .any(|note| note_of(note, "system") == Some(STOPPED_BY_OWNER));
    let ended = run
        .iter()
        .any(|note| note_of(note, "server").is_some_and(|text| RUN_ENDED.contains(&text)));
    match failed {
        Some(text) if waits_for_the_owner => Seen::Failed(quoted(text)),
        None if ended && !stopped => Seen::Ended,
        _ => Seen::MovedOn,
    }
}

// Sealed on the board and plain in the record: past a ": " is what the agent, a path or an error said.
fn quoted(note: &str) -> String {
    let line = note.lines().next().unwrap_or_default();
    let end = line.char_indices().find(|&(at, mark)| {
        matches!(mark, '.' | '!' | '?')
            && line[at + 1..]
                .chars()
                .next()
                .is_none_or(char::is_whitespace)
    });
    let sentence = end.map_or(line, |(at, _)| &line[..=at]);
    let own = match sentence.split_once(": ") {
        Some((head, _)) if !sentence.starts_with(INACTIVITY_LIMIT) => head,
        _ => sentence,
    };
    shortened(own.trim_end_matches('.'))
}

// The answer of `rumo config show --json`; a lane without `slots` has one.
pub fn slots(config: &str) -> usize {
    let lanes = serde_json::from_str::<Value>(config)
        .ok()
        .and_then(|config| config.get("lanes")?.as_object().cloned())
        .filter(|lanes| !lanes.is_empty());
    let Some(lanes) = lanes else {
        return DEFAULT_SLOTS;
    };
    lanes
        .values()
        .map(|lane| {
            lane.get("slots")
                .and_then(Value::as_u64)
                .map_or(1, |slots| slots.max(1) as usize)
        })
        .sum()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Patience {
    pub task: Duration,
    pub nudge: Duration,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Judgment {
    Wait,
    Nudge,
    Settle(TaskState),
}

#[derive(Debug, Default)]
pub struct Tracked {
    pub todo_since: Option<Instant>,
    pub nudged_at: Option<Instant>,
}

pub fn judge(
    tracked: &mut Tracked,
    seen: Seen,
    at_limit: bool,
    now: Instant,
    patience: Patience,
) -> Judgment {
    match seen {
        Seen::Running | Seen::Ended => Judgment::Settle(TaskState::Back),
        Seen::Failed(_) => Judgment::Settle(TaskState::Missing),
        Seen::MovedOn => Judgment::Settle(TaskState::MovedOn),
        // The next dispatch tick starts it again or moves it on.
        Seen::Stalled => {
            tracked.todo_since = None;
            Judgment::Wait
        }
        Seen::Todo => {
            if let Some(nudged) = tracked.nudged_at {
                return if now.duration_since(nudged) >= patience.nudge {
                    Judgment::Settle(TaskState::Missing)
                } else {
                    Judgment::Wait
                };
            }
            // In line: the time it has to come back starts once there is room for it.
            if at_limit {
                tracked.todo_since = None;
                return Judgment::Wait;
            }
            if now.duration_since(*tracked.todo_since.get_or_insert(now)) >= patience.task {
                Judgment::Nudge
            } else {
                Judgment::Wait
            }
        }
    }
}
