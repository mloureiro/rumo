use std::any::Any;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, RwLock, Weak};
use std::thread;
use std::time::{Duration, SystemTime};

use serde_json::{Value, json};

use crate::actions::Action;
use crate::activity::{Activity, Busy, Ticket};
use crate::app::Running;
use crate::backup::Outcome;
use crate::backup_desk::{BackupView, Desk};
use crate::board_report::{self, BoardReporter, WorkerReport};
use crate::control::{ControlClient, Load, Timeouts};
use crate::enrol::{self, EnrolError, EnrolForm, FormView};
use crate::handover::{self, CommandRunner};
use crate::log_file::AppLog;
use crate::menu::{Confirmation, Failure, Inputs, ItemId, Menu, worker_connected};
use crate::opener::{self, Opener};
use crate::pairing;
use crate::paths::AppPaths;
use crate::quitting::Quitting;
use crate::services::Services;
use crate::settings::{Settings, SettingsError};
use crate::setup::{SetupPlace, SetupStatus};
use crate::spec;
use crate::status::{RowState, Status};
use crate::updates::desk::{Desk as UpdateDesk, Folders, Place, Surroundings};
use crate::updates::host::{self, Tools};
use crate::updates::releases::{NewerWeb, Releases, Trust};
use crate::updates::staging::Staged;
use crate::updates::{apply, bundle, socket, started};
use crate::versions::Versions;
use crate::worker::{NOT_CONNECTED, Worker};
use crate::worker_actions;
use crate::worker_folders::{
    AddPlan, Folder, FolderOutcome, FolderOutcomeKind, FoldersView, RemovePlan, WorkerFolders,
    plan_add, plan_remove, remove_confirmation,
};
use crate::worker_paths::fallback_tail;
use crate::worker_stop::Stop;

const LOAD_TIMEOUT: Duration = Duration::from_secs(2);

pub enum Event {
    Changed,
    Menu,
    Quit,
    Reply(Value),
}

pub type Events = Arc<dyn Fn(Event) + Send + Sync>;

struct Updates {
    desk: Arc<UpdateDesk>,
    _server: Option<socket::Server>,
}

struct AppSurroundings {
    console: Weak<Console>,
    tools: Tools,
    resources: PathBuf,
}

impl AppSurroundings {
    fn with_worker(&self, act: impl FnOnce(&Worker)) {
        let Some(console) = self.console.upgrade() else {
            return;
        };
        if let Some(services) = console.services.read().unwrap().as_ref() {
            act(&services.worker);
        }
    }
}

impl Surroundings for AppSurroundings {
    fn hold_actions(&self) -> Option<Box<dyn Any + Send>> {
        let ticket = self.console.upgrade()?.activity.begin(Busy::Update).ok()?;
        Some(Box::new(ticket))
    }

    fn worker_running(&self) -> bool {
        self.console
            .upgrade()
            .is_some_and(|console| console.status().worker.state == RowState::Running)
    }

    fn worker_up(&self) -> bool {
        self.console
            .upgrade()
            .is_some_and(|console| console.status().worker_up)
    }

    fn worker_stop(&self) -> Option<Stop> {
        self.console.upgrade()?.status().worker_stop
    }

    fn suspend_worker(&self) {
        self.with_worker(Worker::suspend);
    }

    fn resume_worker(&self) {
        self.with_worker(Worker::resume);
    }

    fn keychain_ready(&self) -> Result<(), String> {
        self.tools.keychain_ready()
    }

    fn free_space(&self, at: &Path) -> Option<u64> {
        host::free_space(at)
    }

    fn trust(&self) -> Trust {
        self.tools.trust()
    }

    fn newest(&self, installed: &str, cancel: &AtomicBool) -> Result<Option<String>, String> {
        self.tools.newest(installed, cancel)
    }

    fn stage(&self, version: &str, into: &Path, cancel: &AtomicBool) -> Result<Staged, String> {
        self.tools.stage(version, into, cancel)
    }

    fn launch_updater(&self) -> Result<(), String> {
        let console = self.console.upgrade().ok_or("the app is stopping")?;
        apply::launch_updater(&console.paths, &self.resources)
    }

    fn quit(&self) {
        if let Some(console) = self.console.upgrade() {
            console.request_quit();
            (console.events)(Event::Quit);
        }
    }

    fn failed(&self, reason: &str) {
        if let Some(console) = self.console.upgrade() {
            console.keep_failure(Some(Failure {
                item: ItemId::Update,
                reason: reason.to_string(),
            }));
        }
    }

    fn show_task(&self, id: &str, cancel: &AtomicBool) -> Result<String, String> {
        self.tools.show_task(id, cancel)
    }

    fn newer_web(
        &self,
        installed: &str,
        server_contract: &str,
        cancel: &AtomicBool,
    ) -> Result<Option<NewerWeb>, String> {
        self.tools.newer_web(installed, server_contract, cancel)
    }

    fn stage_web(&self, version: &str, into: &Path, cancel: &AtomicBool) -> Result<(), String> {
        self.tools.stage_web(version, into, cancel)
    }

    fn reply_to_task(&self, id: &str, cancel: &AtomicBool) -> Result<(), String> {
        self.tools.reply_to_task(id, cancel)
    }

    fn slots(&self, cancel: &AtomicBool) -> usize {
        self.tools.slots(cancel)
    }
}

pub struct Console {
    services: RwLock<Option<Services>>,
    last: Mutex<Status>,
    desk: Mutex<Desk>,
    activity: Activity,
    form: Mutex<EnrolForm>,
    versions: Versions,
    settings: RwLock<Result<Settings, SettingsError>>,
    setup: SetupPlace,
    quitting: Arc<Quitting>,
    resources: PathBuf,
    control_socket: PathBuf,
    paths: AppPaths,
    log: AppLog,
    opener: Arc<dyn Opener>,
    runner: Arc<dyn CommandRunner>,
    events: Events,
    updates: Mutex<Option<Updates>>,
    failure: Mutex<Option<Failure>>,
    load: Mutex<Option<Load>>,
}

fn failed(action: &str, message: impl Into<String>) -> Value {
    json!({ "type": "action", "action": action, "ok": false, "message": message.into() })
}

fn opened(action: &str, result: std::io::Result<()>) -> Value {
    match result {
        Ok(()) => json!({ "type": "action", "action": action, "ok": true }),
        Err(error) => failed(action, error.to_string()),
    }
}

fn backed_up(outcome: &Outcome) -> Value {
    match &outcome.result {
        Ok(name) => json!({ "type": "action", "action": "backup-now", "ok": true, "name": name }),
        Err(message) => failed("backup-now", message.clone()),
    }
}

fn board_opened(settings: &Settings, runner: &dyn CommandRunner) -> Value {
    let loopback = format!("http://127.0.0.1:{}/", settings.port);
    let browser = match &settings.public_url {
        Some(public_url) => crate::setup::sign_up_url(public_url),
        None => loopback.clone(),
    };
    let opened = handover::open_board(&loopback, &browser, runner);
    json!({
        "type": "action",
        "action": "open-board",
        "ok": opened.failure.is_none(),
        "message": opened.failure,
        "commands": opened.commands,
        "target": if opened.in_client_app { "client-app" } else { "browser" },
    })
}

impl Console {
    pub fn start(
        running: &Running,
        opener: Arc<dyn Opener>,
        runner: Arc<dyn CommandRunner>,
        events: Events,
    ) -> Arc<Console> {
        let services = Services::start(running, {
            let events = Arc::clone(&events);
            Arc::new(move || events(Event::Changed))
        });
        let console = Arc::new(Console {
            last: Mutex::new(services.status()),
            services: RwLock::new(Some(services)),
            desk: Mutex::new(Desk::new(running)),
            activity: Activity::new(running.app_log.clone(), {
                let events = Arc::clone(&events);
                Arc::new(move || events(Event::Menu))
            }),
            form: Mutex::new(EnrolForm::new()),
            versions: running.versions.clone(),
            settings: RwLock::new(running.settings.clone()),
            setup: running.setup.clone(),
            quitting: Arc::clone(&running.worker.quitting),
            resources: running.resources.clone(),
            control_socket: spec::control_socket(&running.paths),
            paths: running.paths.clone(),
            log: running.app_log.clone(),
            opener,
            runner,
            events,
            updates: Mutex::new(None),
            failure: Mutex::new(None),
            load: Mutex::new(None),
        });
        console.report_start();
        console.report_to_board(running);
        console.start_updates(running);
        console
    }

    fn start_updates(self: &Arc<Self>, running: &Running) {
        let resources = running.resources.clone();
        let tools = Tools {
            releases: Releases::new(
                &resources,
                running.worker.env(&fallback_tail(&running.worker.home)),
                running.update.releases_url.as_deref(),
            ),
            worker: running.worker.clone(),
            downloads: self.paths.update_downloads(),
            keychain: Arc::clone(&running.update.keychain),
        };
        let app = bundle::of_executable(&running.worker.executable);
        let place = Place {
            paths: self.paths.clone(),
            bundled_web: resources.join(spec::WEB_RELATIVE),
            installed: app
                .as_deref()
                .and_then(bundle::version)
                .unwrap_or_else(|| self.versions.app.clone()),
            app,
            folders: match &running.settings {
                Ok(settings) => Ok(Folders {
                    data: settings.data_dir.clone(),
                    backups: settings.backup_dir.clone(),
                }),
                Err(error) => Err(error.to_string()),
            },
            log: self.log.clone(),
            timings: running.update.timings,
        };
        let around = Arc::new(AppSurroundings {
            console: Arc::downgrade(self),
            tools,
            resources,
        });
        let desk = Arc::new(UpdateDesk::start(place, around));
        let asked = Arc::clone(&desk);
        let server = socket::Server::start(
            &self.paths.app_socket(),
            socket::Rules::for_this_user(),
            self.log.clone(),
            Arc::new(move |request| asked.ask(request)),
        );
        let server = match server {
            Ok(server) => Some(server),
            Err(error) => {
                self.log
                    .error(&format!("updates cannot be asked about: {error}"));
                None
            }
        };
        *self.updates.lock().unwrap() = Some(Updates {
            desk,
            _server: server,
        });
    }

    fn report_start(self: &Arc<Self>) {
        let console = Arc::downgrade(self);
        started::report(
            self.paths.root().to_path_buf(),
            self.versions.app.clone(),
            self.log.clone(),
            move || {
                let console = console.upgrade()?;
                let running = console.services.read().unwrap().is_some();
                running.then(|| console.status())
            },
        );
    }

    fn report_to_board(self: &Arc<Self>, running: &Running) {
        let console = Arc::downgrade(self);
        let config = running.worker.paths.profile_config();
        let client = ControlClient::new(self.control_socket.clone());
        board_report::follow(BoardReporter::new(client, self.log.clone()), move || {
            let console = console.upgrade()?;
            console.services.read().unwrap().as_ref()?;
            let status = console.status();
            let report = console.settings().ok().and_then(|settings| {
                let machine = enrol::machine_in(&config)?;
                Some(WorkerReport::of(
                    &settings.user_name,
                    &machine,
                    status.worker_stop.as_ref(),
                ))
            });
            Some(board_report::Seen {
                api_healthy: status.api.state == RowState::Running,
                report,
            })
        });
    }

    pub fn status(&self) -> Status {
        match self.services.read().unwrap().as_ref() {
            Some(services) => services.status(),
            None => self.last.lock().unwrap().clone(),
        }
    }

    // The tasks that were running when the app stopped and are not back yet.
    pub fn open_tasks(&self) -> usize {
        let updates = self.updates.lock().unwrap();
        updates
            .as_ref()
            .and_then(|updates| updates.desk.state()["openTasks"].as_array().map(Vec::len))
            .unwrap_or(0)
    }

    pub fn backup_view(&self) -> BackupView {
        self.desk.lock().unwrap().view()
    }

    pub fn settings(&self) -> Result<Settings, SettingsError> {
        self.settings.read().unwrap().clone()
    }

    fn signature_and_remote(&self) -> (bool, bool) {
        match self.settings.read().unwrap().as_ref() {
            Ok(settings) => (settings.request_signature, settings.remote()),
            Err(_) => (false, false),
        }
    }

    pub fn refresh_load(&self) {
        let timeouts = Timeouts {
            command: LOAD_TIMEOUT,
            ..Timeouts::default()
        };
        let load = ControlClient::with_timeouts(self.control_socket.clone(), timeouts).load();
        *self.load.lock().unwrap() = load;
    }

    pub fn menu(&self) -> Menu {
        let status = self.status();
        let backup = self.backup_view();
        let (request_signature, remote) = self.signature_and_remote();
        let failure = self.failure.lock().unwrap().clone();
        let load = *self.load.lock().unwrap();
        Menu::build(&Inputs {
            status: &status,
            backup: &backup,
            versions: &self.versions,
            request_signature,
            remote,
            busy: &self.activity.active(),
            failure: failure.as_ref(),
            load,
            now: SystemTime::now(),
        })
    }

    fn keep_failure(&self, next: Option<Failure>) {
        let changed = std::mem::replace(&mut *self.failure.lock().unwrap(), next.clone()) != next;
        if changed {
            (self.events)(Event::Menu);
        }
    }

    fn note(&self, item: ItemId, reply: &Value) {
        let failed = reply["ok"] == false && reply.get("refusal").is_none();
        let next = failed.then(|| Failure {
            item,
            reason: reply["message"].as_str().unwrap_or_default().to_string(),
        });
        self.keep_failure(next);
    }

    pub fn setup(&self) -> &SetupPlace {
        &self.setup
    }

    pub fn worker_failure(&self) -> Option<String> {
        crate::menu::worker_failure(&self.status())
    }

    pub fn setup_status(&self) -> Result<SetupStatus, String> {
        self.setup.status(worker_connected(&self.status()))
    }

    pub fn open_in_browser(&self, url: &str) -> Result<(), String> {
        match self.runner.run(&[url.to_string()]) {
            Ok(0) => Ok(()),
            Ok(code) => Err(format!("open exited with {code}")),
            Err(error) => Err(format!("open failed: {error}")),
        }
    }

    fn reload(&self) -> Result<Option<crate::spec::ChildSpec>, String> {
        let current = self.settings.read().unwrap().clone();
        let Ok(current) = current else {
            return Ok(None);
        };
        let (settings, spec) = self.setup.api_plan(&current, &self.resources)?;
        if settings != current {
            self.log.info(&format!(
                "settings reloaded, remote access {}",
                if settings.remote() { "on" } else { "off" }
            ));
        }
        *self.settings.write().unwrap() = Ok(settings);
        Ok(Some(spec))
    }

    pub fn paths(&self) -> &AppPaths {
        &self.paths
    }

    fn begin_quit(&self) {
        if !self.activity.active().contains(&Busy::Quit)
            && let Ok(ticket) = self.activity.begin(Busy::Quit)
        {
            ticket.keep();
        }
    }

    // `None` when the app is on its way out, and no dialog is opened then.
    pub fn hold_for_dialog(&self) -> Option<Ticket> {
        self.activity.begin(Busy::Dialog).ok()
    }

    pub fn request_quit(&self) {
        self.quitting.request();
        self.begin_quit();
        self.desk.lock().unwrap().cancel();
    }

    pub fn stop(&self) -> Status {
        self.request_quit();
        // Before the services, which the desk uses.
        let updates = self.updates.lock().unwrap().take();
        if let Some(updates) = updates {
            updates.desk.stop();
        }
        let services = self.services.write().unwrap().take();
        match services {
            Some(services) => {
                let last = services.stop();
                *self.last.lock().unwrap() = last.clone();
                last
            }
            None => self.last.lock().unwrap().clone(),
        }
    }

    fn refuse(&self, action: &str, reason: &str) -> Value {
        self.activity.refused(action, reason);
        failed(action, reason)
    }

    fn disabled_reason(&self, action: &Action, menu: &Menu) -> String {
        let id = action.item();
        let exempt = matches!(id, ItemId::OpenBoard | ItemId::ConnectWorker | ItemId::Quit);
        if let Some(busy) = menu.busy.first()
            && !exempt
        {
            return busy.reason().to_string();
        }
        let (request_signature, remote) = self.signature_and_remote();
        match id {
            ItemId::PairDevice if remote => pairing::REMOTE_ON.to_string(),
            ItemId::PairDevice if !request_signature => pairing::SIGNATURE_OFF.to_string(),
            ItemId::OpenBoard | ItemId::BackUpNow | ItemId::ConnectWorker | ItemId::PairDevice => {
                "the API is not running".to_string()
            }
            ItemId::RestartWorker
            | ItemId::DisconnectWorker
            | ItemId::CheckWorker
            | ItemId::Folders => NOT_CONNECTED.to_string(),
            _ => "this action is not available now".to_string(),
        }
    }

    pub fn may_open_connect(&self) -> bool {
        let menu = self.menu();
        if menu.item(ItemId::ConnectWorker).enabled {
            return true;
        }
        let action = Action::ConnectWorker {
            token: String::new(),
            data_key: String::new(),
        };
        self.refuse(action.name(), &self.disabled_reason(&action, &menu));
        false
    }

    fn busy_kind(action: &Action) -> Option<Busy> {
        match action {
            Action::BackUpNow => Some(Busy::Backup),
            Action::ConnectWorker { .. } => Some(Busy::Enrolment),
            Action::RestartServer
            | Action::RestartWorker
            | Action::DisconnectWorker
            | Action::CheckWorker
            | Action::AddFolder { .. }
            | Action::RemoveFolder { .. } => Some(Busy::Recovery),
            Action::OpenBoard | Action::OpenLogs | Action::OpenSettings | Action::PairDevice => {
                None
            }
        }
    }

    pub fn dispatch(self: &Arc<Self>, action: Action) -> Option<Value> {
        let item = action.item();
        if item == ItemId::OpenLogs {
            self.keep_failure(None);
        }
        let reply = self.perform(action);
        if let Some(reply) = &reply {
            self.note(item, reply);
        }
        reply
    }

    fn perform(self: &Arc<Self>, action: Action) -> Option<Value> {
        let name = action.name();
        let menu = self.menu();
        if !menu.item(action.item()).enabled {
            return Some(self.refuse(name, &self.disabled_reason(&action, &menu)));
        }
        let mut ticket = match Console::busy_kind(&action) {
            Some(kind) => match self.activity.begin(kind) {
                Ok(ticket) => Some(ticket),
                Err(blocking) => return Some(self.refuse(name, blocking.reason())),
            },
            None => None,
        };
        let guard = self.services.read().unwrap();
        let Some(services) = guard.as_ref() else {
            return Some(self.refuse(name, Busy::Quit.reason()));
        };
        match action {
            Action::OpenBoard => Some(match self.settings.read().unwrap().as_ref() {
                Ok(settings) => board_opened(settings, self.runner.as_ref()),
                Err(error) => failed(name, error.to_string()),
            }),
            Action::BackUpNow => {
                let held = ticket.take();
                let me = Arc::clone(self);
                let started = self
                    .desk
                    .lock()
                    .unwrap()
                    .start(services.supervisor().handle(), move |outcome| {
                        me.finish_backup(&outcome, held)
                    });
                match started {
                    Ok(()) => {
                        (self.events)(Event::Changed);
                        None
                    }
                    Err(message) => Some(failed(name, message)),
                }
            }
            Action::RestartServer => match self.reload() {
                Ok(Some(spec)) => {
                    services.supervisor().restart_server_with(spec);
                    (self.events)(Event::Changed);
                    Some(json!({ "type": "action", "action": name, "ok": true }))
                }
                Ok(None) => {
                    services.supervisor().restart_server();
                    Some(json!({ "type": "action", "action": name, "ok": true }))
                }
                Err(message) => {
                    self.log
                        .error(&format!("restart-server refused: {message}"));
                    Some(failed(name, message))
                }
            },
            Action::OpenLogs => Some(opened(
                name,
                opener::open_logs_folder(&self.paths, self.opener.as_ref()),
            )),
            Action::OpenSettings => Some(opened(
                name,
                opener::open_settings_file(&self.paths, self.opener.as_ref()),
            )),
            Action::ConnectWorker { token, data_key } => Some(worker_actions::connect_worker(
                &services.worker,
                &token,
                &data_key,
            )),
            Action::AddFolder { path } => Some(worker_actions::add_folder(&services.worker, &path)),
            Action::RemoveFolder { path } => {
                Some(worker_actions::remove_folder(&services.worker, &path))
            }
            Action::DisconnectWorker => Some(worker_actions::disconnect_worker(&services.worker)),
            Action::RestartWorker => Some(worker_actions::restart_worker(&services.worker)),
            Action::CheckWorker => Some(worker_actions::check_worker(
                &services.worker,
                self.opener.as_ref(),
            )),
            Action::PairDevice => {
                let control = ControlClient::new(self.control_socket.clone());
                Some(match pairing::issue(&control, SystemTime::now()) {
                    Ok(issued) => {
                        self.log.info("pairing code issued");
                        issued.to_json()
                    }
                    Err(message) => {
                        self.log
                            .error(&format!("pairing code not issued: {message}"));
                        failed(name, message)
                    }
                })
            }
        }
    }

    fn finish_backup(&self, outcome: &Outcome, held: Option<Ticket>) {
        self.desk.lock().unwrap().finish(outcome);
        if outcome.resume_failed
            && let Some(services) = self.services.read().unwrap().as_ref()
        {
            services.supervisor().restart_server();
        }
        let reply = backed_up(outcome);
        if reply["ok"] == true {
            self.keep_failure(None);
        }
        (self.events)(Event::Reply(reply));
        drop(held);
        (self.events)(Event::Changed);
    }

    fn folders(&self) -> Option<WorkerFolders> {
        let guard = self.services.read().unwrap();
        let services = guard.as_ref()?;
        Some(WorkerFolders::new(Arc::clone(services.worker.setup())))
    }

    fn folders_with(&self, outcome: Option<FolderOutcome>) -> FoldersView {
        let listed = match self.folders() {
            Some(folders) => folders.list(),
            None => Err(Busy::Quit.reason().to_string()),
        };
        FoldersView::of(worker_connected(&self.status()), listed, outcome)
    }

    pub fn folders_view(&self) -> FoldersView {
        self.folders_with(None)
    }

    fn listed_now(&self) -> Option<Vec<Folder>> {
        Some(self.folders()?.list().ok()?.directories)
    }

    fn folder_reply(self: &Arc<Self>, action: Action) -> Value {
        let name = action.name();
        self.dispatch(action)
            .unwrap_or_else(|| failed(name, "no answer"))
    }

    pub fn folders_add(self: &Arc<Self>, picked: Option<String>) -> FoldersView {
        let listed = self.listed_now();
        let outcome = match (plan_add(picked.as_deref(), listed.as_deref()), picked) {
            (AddPlan::Run, Some(path)) => {
                let reply = self.folder_reply(Action::AddFolder { path: path.clone() });
                FolderOutcome::of_add(&path, &reply)
            }
            (AddPlan::AlreadyListed, Some(path)) => {
                FolderOutcome::new(FolderOutcomeKind::AlreadyListed, &path)
            }
            _ => FolderOutcome::new(FolderOutcomeKind::Cancelled, ""),
        };
        self.folders_with(Some(outcome))
    }

    pub fn folders_remove(
        self: &Arc<Self>,
        path: &str,
        ask: impl FnOnce(&Confirmation) -> bool,
    ) -> FoldersView {
        let listed = self.listed_now();
        let outcome = match plan_remove(path, listed.as_deref()) {
            RemovePlan::Confirm if ask(&remove_confirmation(path)) => {
                let reply = self.folder_reply(Action::RemoveFolder {
                    path: path.to_string(),
                });
                FolderOutcome::of_remove(path, &reply)
            }
            RemovePlan::Confirm => FolderOutcome::new(FolderOutcomeKind::Cancelled, path),
            RemovePlan::NotListed => FolderOutcome::not_listed(path),
        };
        self.folders_with(Some(outcome))
    }

    pub fn form_view(&self) -> FormView {
        self.form.lock().unwrap().view()
    }

    pub fn form_set(&self, field: &str, value: &str) -> FormView {
        let mut form = self.form.lock().unwrap();
        match field {
            "token" => form.set_token(value),
            "data-key" => form.set_data_key(value),
            _ => {}
        }
        form.view()
    }

    pub fn form_can_close(&self) -> bool {
        self.form.lock().unwrap().can_close()
    }

    pub fn form_reset(&self) {
        let mut form = self.form.lock().unwrap();
        if form.can_close() {
            *form = EnrolForm::new();
        }
    }

    pub fn form_submit(self: &Arc<Self>) -> FormView {
        let begun = self.form.lock().unwrap().begin();
        if let Some((token, data_key)) = begun {
            let me = Arc::clone(self);
            thread::spawn(move || {
                let reply = me.dispatch(Action::ConnectWorker { token, data_key });
                let outcome = match reply {
                    Some(reply) if reply["ok"] == true => {
                        Ok(reply["machine"].as_str().unwrap_or_default().to_string())
                    }
                    Some(reply) => Err(EnrolError::Refused(
                        reply["message"].as_str().unwrap_or("refused").to_string(),
                    )),
                    None => Err(EnrolError::Failed("no answer".to_string())),
                };
                me.form.lock().unwrap().finish(outcome);
            });
        }
        self.form_view()
    }
}
