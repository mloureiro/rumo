use std::io::{self, Write};
use std::path::Path;
use std::thread::sleep;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::updates::socket;

const CHECK_LIMIT: Duration = Duration::from_secs(4 * 60);
const POLL: Duration = Duration::from_millis(250);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UpdateCommand {
    Status,
    Check,
    Now,
    WhenIdle,
    Cancel,
    Back,
    Auto(bool),
}

fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or("unknown")
}

fn tasks(list: Option<&Value>) -> String {
    list.and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|task| match task.as_str() {
            Some(id) => id.to_string(),
            None => format!(
                "{} ({})",
                text(task, "id"),
                task.get("state")
                    .and_then(Value::as_str)
                    .unwrap_or("not seen yet")
            ),
        })
        .collect::<Vec<_>>()
        .join(", ")
}

fn reasons(list: Option<&Value>) -> impl Iterator<Item = String> {
    list.and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|task| {
            let reason = task.get("reason")?.as_str()?;
            Some(format!("  {}: {reason}", text(task, "id")))
        })
}

pub fn describe(state: &Value) -> Vec<String> {
    let mut lines = vec![format!("installed: {}", text(state, "installed"))];
    if let Some(web) = state["installedWeb"].as_str() {
        lines.push(format!("browser client: {web}"));
    }
    let check = &state["lastCheck"];
    let web = state["latest"]["web"].as_str();
    let with_server = state["latest"]["webWithServer"] == true;
    match (state["latest"]["server"].as_str(), check["ok"].as_bool()) {
        (Some(newer), _) => lines.push(format!("newer version: {newer}")),
        (None, Some(true)) if web.is_none() || with_server => {
            lines.push(format!("up to date, checked {}", text(check, "at")));
        }
        (None, Some(true)) => {}
        (None, _) => lines.push("newer version: unknown".to_string()),
    }
    if let Some(web) = web {
        lines.push(match with_server {
            true => format!("newer browser client: {web}, it comes with a server update"),
            false => format!("newer browser client: {web}"),
        });
    }
    if check["ok"] == false {
        lines.push(format!("the last check failed: {}", text(check, "reason")));
    }
    let job = &state["job"];
    if job["kind"] == "web" {
        lines.push(format!(
            "browser client update to {}: {}",
            text(job, "to"),
            text(job, "step")
        ));
    } else if job.is_object() {
        lines.push(format!(
            "update to {}: {} ({})",
            text(job, "to"),
            text(job, "step"),
            if job["when"] == "idle" {
                "when no task is running"
            } else {
                "now"
            }
        ));
        let waiting = tasks(job.get("waitingFor"));
        if !waiting.is_empty() {
            lines.push(format!("waiting for: {waiting}"));
        }
        let noted = tasks(job.get("tasks"));
        if !noted.is_empty() {
            lines.push(format!("tasks: {noted}"));
            lines.extend(reasons(job.get("tasks")));
        }
    }
    let result = &state["result"];
    if result.is_object() {
        let part = match result["kind"] == "web" {
            true => "browser client ",
            false => "",
        };
        let mut line = format!(
            "last update: {part}{} to {}, {}",
            text(result, "from"),
            text(result, "to"),
            text(result, "outcome")
        );
        if let Some(reason) = result["reason"].as_str() {
            line.push_str(&format!(": {reason}"));
        }
        lines.push(line);
        let noted = tasks(result.get("tasks"));
        if !noted.is_empty() {
            lines.push(format!("tasks: {noted}"));
            lines.extend(reasons(result.get("tasks")));
        }
    }
    let restart = &state["restart"];
    if restart.is_object() {
        lines.push(format!("last restart: {}", text(restart, "startedAt")));
        let noted = tasks(restart.get("tasks"));
        if !noted.is_empty() {
            lines.push(format!("tasks: {noted}"));
            lines.extend(reasons(restart.get("tasks")));
        }
        if restart["endedAt"].is_null() {
            lines.push(if restart["workerUp"] == true {
                "waiting for the tasks to run again".to_string()
            } else {
                match restart["stop"]["reason"].as_str() {
                    Some(reason) => format!("waiting for the worker, stopped ({reason})"),
                    None => "waiting for the worker".to_string(),
                }
            });
        }
    }
    if let Some(auto) = state["auto"].as_bool() {
        lines.push(format!(
            "updates by itself: {}",
            if auto { "on" } else { "off" }
        ));
    }
    if let Some(message) = state["blocked"]["message"].as_str() {
        lines.push(format!("blocked: {message}"));
    }
    lines
}

struct Session<'a> {
    socket: &'a Path,
}

impl Session<'_> {
    fn ask(&self, command: &str, when: Option<&str>) -> Result<Value, String> {
        Self::answered(socket::ask(self.socket, command, when))
    }

    fn answered(answer: io::Result<Value>) -> Result<Value, String> {
        let mut answer = answer
            .map_err(|error| format!("Rumo Server does not answer, is it running? ({error})"))?;
        if answer["ok"] == true {
            Ok(answer["state"].take())
        } else {
            Err(text(&answer["error"], "message").to_string())
        }
    }

    fn check(&self) -> Result<Value, String> {
        let started = Instant::now();
        let mut state = self.ask("check", None)?;
        while state["checking"] == true && started.elapsed() < CHECK_LIMIT {
            sleep(POLL);
            state = self.ask("status", None)?;
        }
        Ok(state)
    }

    fn run(&self, command: UpdateCommand) -> Result<Value, String> {
        match command {
            UpdateCommand::Status => self.ask("status", None),
            UpdateCommand::Check => self.check(),
            UpdateCommand::Now | UpdateCommand::WhenIdle => {
                let when = if command == UpdateCommand::Now {
                    "now"
                } else {
                    "idle"
                };
                if self.ask("status", None)?["job"].is_null() {
                    self.check()?;
                }
                self.ask("start", Some(when))
            }
            UpdateCommand::Cancel => self.ask("cancel", None),
            UpdateCommand::Back => self.ask("back", None),
            UpdateCommand::Auto(on) => Self::answered(socket::send(
                self.socket,
                &json!({ "command": "auto", "on": on }),
            )),
        }
    }
}

pub fn run(socket: &Path, command: UpdateCommand, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    match (Session { socket }).run(command) {
        Ok(state) => {
            for line in describe(&state) {
                let _ = writeln!(out, "{line}");
            }
            0
        }
        Err(message) => {
            let _ = writeln!(err, "{message}");
            1
        }
    }
}
