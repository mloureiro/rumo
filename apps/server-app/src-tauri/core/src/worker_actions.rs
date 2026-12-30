use std::fs;
use std::sync::Arc;

use serde_json::{Value, json};

use crate::check_worker::{self, LOG_FILE};
use crate::enrol::Enrolment;
use crate::keychain_helper::WAITING;
use crate::opener::Opener;
use crate::worker::{NOT_CONNECTED, PairKnown, Worker, pause_grace_seconds};
use crate::worker_folders::{IN_USE_REFUSAL, RemoveError, WorkerFolders};
use crate::worker_paths::path_value;

fn result(action: &str, outcome: Result<String, String>) -> Value {
    match outcome {
        Ok(message) => {
            json!({ "type": "action", "action": action, "ok": true, "message": message })
        }
        Err(message) => {
            json!({ "type": "action", "action": action, "ok": false, "message": message })
        }
    }
}

fn with_enrolment<T>(worker: &Worker, act: impl FnOnce(&Enrolment) -> T) -> T {
    let setup = worker.setup();
    let lifecycle = worker.lifecycle();
    let profile_config = setup.paths.profile_config();
    act(&Enrolment {
        store: setup.store.as_ref(),
        service: &setup.service,
        cli: worker.cli().as_ref(),
        lifecycle: &lifecycle,
        profile_config: &profile_config,
        pause_grace_seconds: pause_grace_seconds(setup),
        log: &setup.log,
        quitting: &setup.quitting,
    })
}

pub fn connect_worker(worker: &Worker, token: &str, data_key: &str) -> Value {
    // That read would discard the pending pair this is about to write.
    if worker.first_read_open() {
        return result("connect-worker", Err(WAITING.to_string()));
    }
    match with_enrolment(worker, |enrolment| enrolment.connect(token, data_key)) {
        Ok(machine) => json!({
            "type": "action",
            "action": "connect-worker",
            "ok": true,
            "machine": machine,
            "message": format!("Connected as {machine}"),
        }),
        Err(error) => result("connect-worker", Err(error.reason().to_string())),
    }
}

pub fn disconnect_worker(worker: &Worker) -> Value {
    result(
        "disconnect-worker",
        with_enrolment(worker, |enrolment| enrolment.disconnect())
            .map(|()| NOT_CONNECTED.to_string()),
    )
}

pub fn restart_worker(worker: &Worker) -> Value {
    let outcome = match worker.pair() {
        PairKnown::Absent => Err(NOT_CONNECTED.to_string()),
        _ => {
            worker.restart();
            Ok("restarted".to_string())
        }
    };
    result("restart-worker", outcome)
}

pub fn check_worker(worker: &Worker, opener: &dyn Opener) -> Value {
    result("check-worker", run_check(worker, opener))
}

fn run_check(worker: &Worker, opener: &dyn Opener) -> Result<String, String> {
    match worker.pair() {
        PairKnown::Present => {}
        PairKnown::Unknown => return Err(WAITING.to_string()),
        PairKnown::Absent => return Err(NOT_CONNECTED.to_string()),
        PairKnown::Unreadable(error) => return Err(error),
    }
    let setup = worker.setup();
    let recipe = worker.cli().recipe()?;
    let doctor = worker.cli().doctor(&recipe)?;
    let path = path_value(&setup.paths, &setup.path_entries, &recipe.path_tail);
    let report = check_worker::evaluate(&doctor, &check_worker::dropped_checks(), &path)?;
    let log = setup.app_paths.logs_dir().join(LOG_FILE);
    fs::create_dir_all(setup.app_paths.logs_dir()).map_err(|error| error.to_string())?;
    fs::write(
        &log,
        format!("{}\n{}\n", report.lines.join("\n"), report.summary()),
    )
    .map_err(|error| error.to_string())?;
    if let Err(error) = opener.open(&log) {
        setup.log.error(&format!("check log not opened: {error}"));
    }
    Ok(report.summary())
}

pub fn add_folder(worker: &Worker, path: &str) -> Value {
    let folders = WorkerFolders::new(Arc::clone(worker.setup()));
    match folders.add(path) {
        Ok(()) => {
            worker.setup().log.info("folder added");
            json!({ "type": "action", "action": "add-folder", "ok": true })
        }
        Err(reason) => {
            worker.setup().log.error("folder not added");
            result("add-folder", Err(reason))
        }
    }
}

pub fn remove_folder(worker: &Worker, path: &str) -> Value {
    let folders = WorkerFolders::new(Arc::clone(worker.setup()));
    match folders.remove(path) {
        Ok(()) => {
            worker.setup().log.info("folder removed");
            json!({ "type": "action", "action": "remove-folder", "ok": true })
        }
        Err(RemoveError::InUse(reason)) => {
            worker.setup().log.info("folder kept: in use");
            let mut reply = result("remove-folder", Err(reason));
            reply["refusal"] = json!(IN_USE_REFUSAL);
            reply
        }
        Err(RemoveError::Failed(reason)) => {
            worker.setup().log.error("folder not removed");
            result("remove-folder", Err(reason))
        }
    }
}
