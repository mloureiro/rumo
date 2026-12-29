use std::time::{Duration, Instant};

use serde_json::Value;

use crate::updates::journal::TaskState;

const DEFAULT_SLOTS: usize = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Seen {
    Running,
    // The board says it runs and this machine has no process for it.
    Stalled,
    MovedOn,
    Todo,
}

pub fn seen(answer: &str) -> Option<Seen> {
    let value: Value = serde_json::from_str(answer).ok()?;
    let task = value.get("task")?;
    if task.get("closed").and_then(Value::as_bool) == Some(true) {
        return Some(Seen::MovedOn);
    }
    match task.get("status")?.as_str()? {
        "running" => Some(Seen::Running),
        "todo" => Some(Seen::Todo),
        _ => Some(Seen::MovedOn),
    }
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
        Seen::Running => Judgment::Settle(TaskState::Back),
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
