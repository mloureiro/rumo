use std::fs;
use std::process::{Command, ExitCode};
use std::thread::sleep;
use std::time::Duration;

use rumo_server_core::account;
use rumo_server_core::launchctl::SystemLaunchctl;
use rumo_server_core::log_file::{AppLog, LogFile};
use rumo_server_core::login_item::Build;
use rumo_server_core::overrides::Overrides;
use rumo_server_core::paths::Root;
use rumo_server_core::process_group::spawn_in_own_group;
use rumo_server_core::updates::apply::{Limits, Point, Updater};
use rumo_server_core::updates::guard::Guard;
use rumo_server_core::updates::launch::SystemLauncher;

const WORK: &str = "--work";

fn main() -> ExitCode {
    let mut arguments = std::env::args_os().skip(1);
    let (Some(given), Some(home)) = (arguments.next(), account::home_dir()) else {
        eprintln!("usage: rumo-updater <root> [{WORK}]");
        return ExitCode::from(2);
    };
    let works = arguments.next().is_some_and(|role| role == WORK);
    let root = match Root::resolve(Some(&given), &home) {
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
        let paused = marker.join("paused");
        // Once only, so that the worker started after a killed one goes on.
        if pause.as_deref() == Some(point.name()) && !paused.exists() {
            let _ = fs::write(paused, point.name());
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
    let limits = overrides.update_limits.unwrap_or_else(Limits::production);
    let log = AppLog::new(LogFile::new(paths.updater_log()));
    if works {
        Updater {
            launcher: &launcher,
            limits,
            log,
            reached: &reached,
            paths,
        }
        .run();
    } else {
        Guard {
            launcher: &launcher,
            limits,
            log,
            paths,
        }
        .run(|| {
            let mut worker = Command::new(std::env::current_exe()?);
            worker.arg(&given).arg(WORK);
            spawn_in_own_group(&mut worker)?.wait()
        });
    }
    ExitCode::SUCCESS
}
