use std::ffi::OsString;
use std::io::{self, BufRead, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use crate::account;
use crate::backup::Backups;
use crate::cli::SetupCommand;
use crate::credentials::ACCOUNTS;
use crate::durations::Durations;
use crate::keychain_helper::{self, Unasked, WORKER_ACCOUNTS};
use crate::keychain_protocol;
use crate::launchctl::SystemLaunchctl;
use crate::lock::{self, Acquired, InstanceLock};
use crate::log_file::{AppLog, LogFile};
use crate::login_item::{self, Build};
use crate::overrides::Overrides;
use crate::paths::{AppPaths, ROOT_ENV, Root};
use crate::settings::{Settings, SettingsError};
use crate::setup::SetupPlace;
use crate::spec;
use crate::supervisor::{Plan, StartGate};
use crate::uninstall;
use crate::updates::apply;
use crate::updates::bundle;
use crate::updates::command::{self, UpdateCommand};
use crate::updates::desk::Timings;
use crate::updates::web_slot::WebSlot;
use crate::upgrade::Upgrade;
use crate::versions::Versions;
use crate::worker_paths::WorkerPaths;
use crate::worker_setup::{CLI_RELATIVE, WorkerSetup};

pub const BUNDLE_RESOURCES: &str = "../Resources/resources";

pub fn resources_for(executable: &Path) -> PathBuf {
    let Some(folder) = executable.parent() else {
        return PathBuf::from("resources");
    };
    let beside = folder.join("resources");
    let bundled = folder.join(BUNDLE_RESOURCES);
    if beside.is_dir() {
        beside
    } else if bundled.is_dir() {
        bundled
    } else {
        beside
    }
}

pub struct Host {
    pub home: PathBuf,
    pub login_name: String,
    pub root_env: Option<OsString>,
    pub overrides: Overrides,
    pub build: Build,
    pub executable: PathBuf,
}

impl Host {
    pub fn from_process() -> Result<Host, String> {
        let home = account::home_dir().ok_or("the home folder is unknown")?;
        let login_name = account::login_name().ok_or("the macOS login name is unknown")?;
        let build = Build::current();
        let get = |name: &str| std::env::var(name).ok();
        let overrides = Overrides::from_env(build == Build::Release, &get);
        if overrides.keychain_prompts_off {
            keychain_protocol::refuse_prompts_in_this_process()
                .map_err(|status| format!("Keychain prompts could not be turned off: {status}"))?;
        }
        Ok(Host {
            home,
            login_name,
            root_env: std::env::var_os(ROOT_ENV),
            overrides,
            build,
            executable: std::env::current_exe().map_err(|error| error.to_string())?,
        })
    }

    pub fn root(&self) -> Result<Root, String> {
        Root::resolve(self.root_env.as_deref(), &self.home).map_err(|error| error.to_string())
    }

    pub fn resources_dir(&self) -> PathBuf {
        self.overrides
            .resources_dir
            .clone()
            .unwrap_or_else(|| resources_for(&self.executable))
    }

    pub fn launch_agents_dir(&self) -> PathBuf {
        self.overrides
            .launch_agents_dir
            .clone()
            .unwrap_or_else(|| self.home.join("Library/LaunchAgents"))
    }
}

pub struct Running {
    pub root: Root,
    pub paths: AppPaths,
    pub settings: Result<Settings, SettingsError>,
    pub app_log: AppLog,
    pub access_log: LogFile,
    pub plan: Plan,
    pub worker: WorkerSetup,
    pub api_gate: Option<StartGate>,
    pub versions: Versions,
    pub open_program: Option<PathBuf>,
    pub setup: SetupPlace,
    pub resources: PathBuf,
    pub first_run: bool,
    pub update: UpdateSetup,
    _lock: InstanceLock,
}

pub struct UpdateSetup {
    pub releases_url: Option<String>,
    pub timings: Timings,
    pub keychain: Unasked,
}

pub enum Start {
    Running(Box<Running>),
    AlreadyRunning,
    HandedToUpdater,
    Replaced,
}

// An app opened in the instant an update swapped the bundle runs the code that is gone.
pub fn replaced_by(executable: &Path, own: &str) -> Option<String> {
    let found = bundle::of_executable(executable).and_then(|app| bundle::version(&app))?;
    (found != own).then_some(found)
}

pub fn start(host: &Host) -> io::Result<Start> {
    let root = host.root().map_err(io::Error::other)?;
    let paths = root.paths();
    let lock = match lock::acquire_at_start(&paths.lock_file())? {
        Acquired::Held(lock) => lock,
        Acquired::AlreadyRunning => return Ok(Start::AlreadyRunning),
    };
    let app_log = AppLog::new(LogFile::new(paths.app_log()));
    let access_log = LogFile::new(paths.access_log());
    app_log.info(&format!("starting, root {}", root.path().display()));
    let _ = access_log.rotate_if_full();
    let mut own = Versions::read(&host.resources_dir()).app;
    if let Some(version) = &host.overrides.app_version {
        own = version.clone();
    }
    // A host can name an executable other than this process, and then there is nothing to compare.
    let this = std::env::current_exe().is_ok_and(|current| current == host.executable);
    if let Some(found) = replaced_by(&host.executable, &own).filter(|_| this) {
        app_log.info(&format!(
            "quit, this is version {own} and the app on the disk is {found}"
        ));
        return Ok(Start::Replaced);
    }
    if apply::hand_over_at_start(&paths, &app_log) {
        app_log.info("quit, the updater has to finish first");
        return Ok(Start::HandedToUpdater);
    }

    let created = Settings::create_if_missing(&paths, &host.login_name);
    let first_run = matches!(created, Ok(true));
    let settings = created.and_then(|_| Settings::load(&paths, &host.login_name));
    let resources = host.resources_dir();
    let credentials = keychain_helper::open_store(&host.overrides, &root, &resources);
    let setup = SetupPlace {
        paths: paths.clone(),
        login_name: host.login_name.clone(),
        service: root.keychain_service(),
        store: Arc::clone(&credentials.store),
    };
    match &settings {
        Ok(settings) => {
            app_log.info(&format!("settings loaded, port {}", settings.port));
            match login_item::sync(
                &root,
                host.build,
                settings.start_at_login,
                &host.launch_agents_dir(),
                &host.executable,
            ) {
                Ok(outcome) => app_log.info(&format!("login item {outcome:?}")),
                Err(error) => app_log.error(&format!("login item failed: {error}")),
            }
        }
        Err(error) => app_log.error(&format!("settings refused: {error}")),
    }

    // Before the API starts, which refuses a root that is not there.
    if let Err(error) = WebSlot::new(&paths, &resources.join(spec::WEB_RELATIVE)).settle() {
        app_log.error(&format!("the browser client link cannot be made: {error}"));
    }

    let plan = Plan {
        api: match &settings {
            Ok(settings) => {
                let token = match settings.remote().then(|| setup.signup_token()) {
                    Some(Err(error)) => {
                        app_log.error(&format!("sign-up token unreadable: {error}"));
                        None
                    }
                    Some(Ok(token)) => token,
                    None => None,
                };
                spec::api_spec(settings, &paths, &resources, token.as_deref())
            }
            Err(error) => Err(error.to_string()),
        },
        worker: None,
        durations: host
            .overrides
            .durations
            .clone()
            .unwrap_or_else(Durations::production),
        run_dir: spec::run_dir(&paths),
    };

    let keychain = credentials.unasked(root.keychain_service(), &ACCOUNTS);
    let mut versions = Versions::read(&host.resources_dir());
    if let Some(version) = &host.overrides.app_version {
        versions.app = version.clone();
    }
    let worker = WorkerSetup {
        root: root.path().to_path_buf(),
        app_paths: paths.clone(),
        paths: WorkerPaths::new(root.path()),
        service: root.keychain_service(),
        store: Arc::clone(&setup.store),
        store_file: host.overrides.credential_store_file.clone(),
        move_credentials: credentials.mover(root.keychain_service(), app_log.clone()),
        unasked: credentials.unasked(root.keychain_service(), &WORKER_ACCOUNTS),
        can_look: credentials.can_look(),
        quitting: Arc::clone(&credentials.quitting),
        cli_source: host.resources_dir().join(CLI_RELATIVE),
        executable: host.executable.clone(),
        home: host.home.clone(),
        api_url: match &settings {
            Ok(settings) => Ok(format!("http://127.0.0.1:{}", settings.port)),
            Err(error) => Err(error.to_string()),
        },
        path_entries: settings
            .as_ref()
            .map(|settings| settings.worker_path.clone())
            .unwrap_or_default(),
        durations: plan.durations.clone(),
        log: app_log.clone(),
        run_dir: plan.run_dir.clone(),
        inherited: Arc::new(|name| std::env::var(name).ok()),
    };

    let api_gate = settings
        .as_ref()
        .ok()
        .filter(|_| plan.api.is_ok())
        .map(|settings| {
            Upgrade {
                resources: host.resources_dir(),
                record_file: paths.root().join(crate::upgrade::RECORD_FILE),
                backups: Backups::new(settings.backup_dir.clone(), settings.data_dir.clone()),
                log: app_log.clone(),
            }
            .into_gate()
        });

    Ok(Start::Running(Box::new(Running {
        root,
        paths,
        settings,
        app_log,
        access_log,
        plan,
        worker,
        api_gate,
        versions,
        open_program: host.overrides.open_program.clone(),
        setup,
        resources,
        first_run,
        update: UpdateSetup {
            releases_url: host.overrides.releases_url.clone(),
            timings: host
                .overrides
                .desk_timings
                .unwrap_or_else(Timings::production),
            keychain,
        },
        _lock: lock,
    })))
}

pub fn run_uninstall(host: &Host, delete_data: bool, out: &mut dyn Write) -> i32 {
    let root = match host.root() {
        Ok(root) => root,
        Err(message) => {
            let _ = writeln!(out, "{message}");
            return 1;
        }
    };
    let credentials = keychain_helper::open_store(&host.overrides, &root, &host.resources_dir());
    let launch_agents_dir = host.launch_agents_dir();
    let environment = uninstall::Environment {
        root: &root,
        home: Some(&host.home),
        login_name: &host.login_name,
        launch_agents_dir: &launch_agents_dir,
        launchctl: &SystemLaunchctl,
        store: credentials.store.as_ref(),
    };
    uninstall::run(&environment, delete_data, out)
}

pub fn run_setup(
    host: &Host,
    command: &SetupCommand,
    out: &mut dyn Write,
    err: &mut dyn Write,
) -> i32 {
    let root = match host.root() {
        Ok(root) => root,
        Err(message) => {
            let _ = writeln!(err, "{message}");
            return 1;
        }
    };
    let place = SetupPlace {
        paths: root.paths(),
        login_name: host.login_name.clone(),
        service: root.keychain_service(),
        store: keychain_helper::open_store(&host.overrides, &root, &host.resources_dir()).store,
    };
    crate::setup::run_command(&place, command, out, err)
}

pub fn run_update(
    host: &Host,
    command: UpdateCommand,
    out: &mut dyn Write,
    err: &mut dyn Write,
) -> i32 {
    match host.root() {
        Ok(root) => command::run(&root.paths().app_socket(), command, out, err),
        Err(message) => {
            let _ = writeln!(err, "{message}");
            1
        }
    }
}

pub fn run_headless(
    host: &Host,
    input: impl BufRead + Send + 'static,
    out: &mut impl Write,
) -> i32 {
    match start(host) {
        Ok(Start::Running(running)) => {
            crate::headless::serve(&running, input, out);
            0
        }
        Ok(Start::HandedToUpdater) => {
            crate::headless::emit(out, &serde_json::json!({ "type": "updating" }));
            0
        }
        Ok(Start::Replaced) => {
            crate::headless::emit(out, &serde_json::json!({ "type": "replaced" }));
            0
        }
        Ok(Start::AlreadyRunning) => {
            crate::headless::emit(out, &serde_json::json!({ "type": "already-running" }));
            0
        }
        Err(error) => {
            crate::headless::emit(
                out,
                &serde_json::json!({ "type": "error", "message": error.to_string() }),
            );
            1
        }
    }
}
