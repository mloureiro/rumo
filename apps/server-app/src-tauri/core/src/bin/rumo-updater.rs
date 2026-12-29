use std::fs;
use std::process::ExitCode;
use std::thread::sleep;
use std::time::Duration;

use rumo_server_core::account;
use rumo_server_core::launchctl::SystemLaunchctl;
use rumo_server_core::log_file::{AppLog, LogFile};
use rumo_server_core::login_item::Build;
use rumo_server_core::overrides::Overrides;
use rumo_server_core::paths::Root;
use rumo_server_core::updates::apply::{Limits, Point, Updater};
use rumo_server_core::updates::launch::SystemLauncher;

fn main() -> ExitCode {
    let (Some(root), Some(home)) = (std::env::args_os().nth(1), account::home_dir()) else {
        eprintln!("usage: rumo-updater <root>");
        return ExitCode::from(2);
    };
    let root = match Root::resolve(Some(&root), &home) {
        Ok(root) => root,
        Err(error) => {
            eprintln!("{error}");
            return ExitCode::from(2);
        }
    };
    let get = |name: &str| std::env::var(name).ok();
    let overrides = Overrides::from_env(Build::current() == Build::Release, &get);
    let paths = root.paths();
    let pause = overrides.update_pause.clone();
    let marker = paths.updates_dir();
    let reached = move |point: Point| {
        if pause.as_deref() == Some(point.name()) {
            let _ = fs::write(marker.join("paused"), point.name());
            loop {
                sleep(Duration::from_secs(3600));
            }
        }
    };
    let launcher = SystemLauncher {
        root,
        launchctl: &SystemLaunchctl,
        open_program: overrides.open_program.clone(),
        env: &get,
    };
    Updater {
        launcher: &launcher,
        limits: overrides.update_limits.unwrap_or_else(Limits::production),
        log: AppLog::new(LogFile::new(paths.updater_log())),
        reached: &reached,
        paths,
    }
    .run();
    ExitCode::SUCCESS
}
