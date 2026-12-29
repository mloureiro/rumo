use std::time::SystemTime;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::activity::Busy;
use crate::backup_desk::BackupView;
use crate::control::Load;
use crate::status::{Row, RowState, Status};
use crate::timestamp;
use crate::versions::Versions;

pub const TITLE: &str = "Rumo Server";
const REASON_LIMIT: usize = 80;
const MINUTE: u128 = 60_000;
const HOUR: u128 = 60 * MINUTE;
const DAY: u128 = 24 * HOUR;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ItemId {
    OpenBoard,
    ApiStatus,
    WorkerStatus,
    LastBackup,
    LastFailure,
    Versions,
    RestartServer,
    BackUpNow,
    RestartWorker,
    DisconnectWorker,
    CheckWorker,
    OpenLogs,
    OpenSettings,
    ConnectWorker,
    Folders,
    PairDevice,
    SetUp,
    Update,
    Quit,
}

impl ItemId {
    pub fn key(self) -> String {
        serde_json::to_value(self)
            .ok()
            .and_then(|value| value.as_str().map(str::to_string))
            .unwrap_or_default()
    }

    pub fn from_key(key: &str) -> Option<ItemId> {
        serde_json::from_value(Value::String(key.to_string())).ok()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Item {
    pub id: ItemId,
    pub label: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Entry {
    Item(ItemId),
    Separator,
    Submenu(&'static str, &'static [Entry]),
}

pub const LAYOUT: &[Entry] = &[
    Entry::Item(ItemId::ApiStatus),
    Entry::Item(ItemId::WorkerStatus),
    Entry::Item(ItemId::LastBackup),
    Entry::Item(ItemId::LastFailure),
    Entry::Separator,
    Entry::Item(ItemId::OpenBoard),
    Entry::Item(ItemId::ConnectWorker),
    Entry::Item(ItemId::Folders),
    Entry::Item(ItemId::PairDevice),
    Entry::Separator,
    Entry::Submenu(
        "Worker",
        &[
            Entry::Item(ItemId::RestartWorker),
            Entry::Item(ItemId::CheckWorker),
            Entry::Separator,
            Entry::Item(ItemId::DisconnectWorker),
        ],
    ),
    Entry::Submenu(
        "Maintenance",
        &[
            Entry::Item(ItemId::RestartServer),
            Entry::Item(ItemId::BackUpNow),
            Entry::Separator,
            Entry::Item(ItemId::OpenLogs),
            Entry::Item(ItemId::OpenSettings),
        ],
    ),
    Entry::Separator,
    Entry::Item(ItemId::SetUp),
    Entry::Separator,
    Entry::Item(ItemId::Versions),
    Entry::Item(ItemId::Quit),
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Failure {
    pub item: ItemId,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Inputs<'a> {
    pub status: &'a Status,
    pub backup: &'a BackupView,
    pub versions: &'a Versions,
    pub request_signature: bool,
    pub remote: bool,
    pub busy: &'a [Busy],
    pub failure: Option<&'a Failure>,
    pub load: Option<Load>,
    pub now: SystemTime,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Menu {
    pub items: Vec<Item>,
    pub attention: bool,
    pub tooltip: String,
    pub busy: Vec<Busy>,
}

pub fn is_failing(row: &Row) -> bool {
    matches!(row.state, RowState::Failed | RowState::GaveUp)
}

pub fn status_word(row: &Row) -> String {
    match row.state {
        RowState::Running => "Running".to_string(),
        RowState::Off => "Not connected".to_string(),
        _ => {
            let mut chars = row.text.chars();
            match chars.next() {
                Some(first) => first.to_uppercase().chain(chars).collect(),
                None => String::new(),
            }
        }
    }
}

pub fn failing_text(status: &Status) -> Option<String> {
    [&status.api, &status.worker]
        .into_iter()
        .find(|row| is_failing(row))
        .map(status_word)
}

pub fn worker_failure(status: &Status) -> Option<String> {
    is_failing(&status.worker).then(|| status_word(&status.worker))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Confirmation {
    pub message: &'static str,
    pub detail: String,
    pub confirm: &'static str,
}

pub fn confirmation(id: ItemId) -> Option<Confirmation> {
    match id {
        ItemId::DisconnectWorker => Some(Confirmation {
            message: "Disconnect the worker?",
            detail: "This Mac stops taking tasks. To connect it again, reissue its machine token from Settings, Machines on the board."
                .to_string(),
            confirm: "Disconnect",
        }),
        _ => None,
    }
}

pub fn worker_connected(status: &Status) -> bool {
    status.worker.state != RowState::Off
}

fn age_text(then: SystemTime, now: SystemTime) -> String {
    let elapsed = now.duration_since(then).unwrap_or_default().as_millis();
    let rounded = |unit: u128| (elapsed + unit / 2) / unit;
    if elapsed < MINUTE {
        "just now".to_string()
    } else if elapsed < HOUR {
        format!("{} min ago", rounded(MINUTE))
    } else if elapsed < DAY {
        format!("{} h ago", rounded(HOUR))
    } else {
        format!("{} d ago", rounded(DAY))
    }
}

fn backup_label(backup: &BackupView, now: SystemTime) -> String {
    if backup.in_progress {
        return "Last backup: backing up\u{2026}".to_string();
    }
    if let Some(error) = &backup.last_error {
        return format!("Last backup failed: {error}");
    }
    match backup.last_backup.as_deref() {
        Some(iso) => match timestamp::parse(iso) {
            Some(then) => format!("Last backup: {}", age_text(then, now)),
            None => match (iso.get(..10), iso.get(11..16)) {
                (Some(date), Some(time)) => format!("Last backup: {date} {time} UTC"),
                _ => "Last backup: never".to_string(),
            },
        },
        None => "Last backup: never".to_string(),
    }
}

fn thousands(number: u64) -> String {
    let digits = number.to_string();
    let mut text = String::new();
    for (index, digit) in digits.chars().enumerate() {
        if index > 0 && (digits.len() - index).is_multiple_of(3) {
            text.push(',');
        }
        text.push(digit);
    }
    text
}

fn answer_time(ms: u64) -> String {
    if ms < 1_000 {
        format!("{ms} ms")
    } else {
        format!("{:.1} s", ms as f64 / 1_000.0)
    }
}

fn api_label(row: &Row, load: Option<Load>) -> String {
    let mut label = format!("API: {}", status_word(row));
    if let Some(load) = load.filter(|_| row.state == RowState::Running) {
        let noun = if load.per_minute == 1 {
            "request"
        } else {
            "requests"
        };
        label += &format!(" \u{b7} {} {noun}/min", thousands(load.per_minute));
        if let Some(ms) = load.last_answer_ms {
            label += &format!(" \u{b7} last answer {}", answer_time(ms));
        }
    }
    label
}

fn worker_label(row: &Row) -> String {
    format!("Worker: {}", status_word(row))
}

fn cut_reason(reason: &str) -> String {
    let line = reason
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or("no reason given");
    if line.chars().count() <= REASON_LIMIT {
        return line.to_string();
    }
    let kept: String = line.chars().take(REASON_LIMIT - 1).collect();
    format!("{kept}\u{2026}")
}

fn collect(entries: &[Entry], table: &[Item], failure: Option<&Item>, out: &mut Vec<Item>) {
    for entry in entries {
        match entry {
            Entry::Item(ItemId::LastFailure) => out.extend(failure.cloned()),
            Entry::Item(id) => out.extend(table.iter().find(|row| row.id == *id).cloned()),
            Entry::Separator => {}
            Entry::Submenu(_, children) => collect(children, table, failure, out),
        }
    }
}

impl Menu {
    pub fn build(inputs: &Inputs) -> Menu {
        let status = inputs.status;
        let api_running = status.api.state == RowState::Running;
        let connected = worker_connected(status);
        let idle = inputs.busy.is_empty();
        let item = |id: ItemId, label: &str, enabled: bool| Item {
            id,
            label: label.to_string(),
            enabled,
        };
        let table = [
            item(ItemId::OpenBoard, "Open board", api_running),
            item(
                ItemId::ApiStatus,
                &api_label(
                    &status.api,
                    inputs.load.filter(|_| !inputs.backup.in_progress),
                ),
                false,
            ),
            item(ItemId::WorkerStatus, &worker_label(&status.worker), false),
            item(
                ItemId::LastBackup,
                &backup_label(inputs.backup, inputs.now),
                false,
            ),
            item(ItemId::Versions, &inputs.versions.line(), false),
            item(ItemId::RestartServer, "Restart server", idle),
            item(ItemId::BackUpNow, "Back up now", api_running && idle),
            item(ItemId::RestartWorker, "Restart worker", connected && idle),
            item(
                ItemId::DisconnectWorker,
                "Disconnect worker\u{2026}",
                connected && idle,
            ),
            item(ItemId::CheckWorker, "Check worker", connected && idle),
            item(ItemId::OpenLogs, "Open logs folder", idle),
            item(ItemId::OpenSettings, "Open settings file", idle),
            item(ItemId::ConnectWorker, "Connect worker\u{2026}", api_running),
            item(ItemId::Folders, "Folders\u{2026}", connected && idle),
            item(
                ItemId::PairDevice,
                "Pair a device\u{2026}",
                api_running && inputs.request_signature && !inputs.remote && idle,
            ),
            item(ItemId::SetUp, "Set up\u{2026}", true),
            item(ItemId::Quit, "Quit", true),
        ];
        let failure_row = inputs.failure.and_then(|failure| {
            // An update has no item of its own: only its failure is shown.
            let action = match failure.item {
                ItemId::Update => "Update",
                id => &table.iter().find(|row| row.id == id)?.label,
            };
            Some(item(
                ItemId::LastFailure,
                &format!(
                    "{} failed: {}",
                    action.trim_end_matches('\u{2026}'),
                    cut_reason(&failure.reason)
                ),
                false,
            ))
        });
        let mut items = Vec::new();
        collect(LAYOUT, &table, failure_row.as_ref(), &mut items);
        let failing = failing_text(status);
        let attention =
            failing.is_some() || inputs.failure.is_some() || inputs.backup.last_error.is_some();
        Menu {
            items,
            attention,
            tooltip: failing.unwrap_or_else(|| TITLE.to_string()),
            busy: inputs.busy.to_vec(),
        }
    }

    pub fn item(&self, id: ItemId) -> &Item {
        self.items
            .iter()
            .find(|item| item.id == id)
            .expect("every item but the failure row is always built")
    }

    fn layout(&self, entries: &[Entry]) -> Vec<Value> {
        entries
            .iter()
            .filter_map(|entry| match entry {
                Entry::Item(id) => self
                    .items
                    .iter()
                    .any(|item| item.id == *id)
                    .then(|| Value::String(id.key())),
                Entry::Separator => Some(Value::String("separator".to_string())),
                Entry::Submenu(title, children) => {
                    Some(json!({ "submenu": title, "items": self.layout(children) }))
                }
            })
            .collect()
    }

    pub fn to_json(&self) -> Value {
        json!({
            "type": "menu",
            "items": self.items,
            "layout": self.layout(LAYOUT),
            "attention": self.attention,
            "tooltip": self.tooltip,
            "busy": self.busy,
        })
    }
}
