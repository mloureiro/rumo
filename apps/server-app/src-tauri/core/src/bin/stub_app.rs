// The app of the updater tests: a bundle whose `behaviour` file says how it behaves once started.
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::process::Command;
use std::thread::sleep;
use std::time::Duration;

use rumo_server_core::lock::{self, Acquired};
use rumo_server_core::log_file::{AppLog, LogFile};
use rumo_server_core::paths::{AppPaths, ROOT_ENV};
use rumo_server_core::spec::run_dir;
use rumo_server_core::updates::started::Report;
use rumo_server_core::updates::{apply, bundle};
use rumo_server_core::upgrade;

fn forever() -> ! {
    loop {
        sleep(Duration::from_secs(3600));
    }
}

fn after(behaviour: &str, name: &str) -> Option<Duration> {
    let value = behaviour
        .split_whitespace()
        .find_map(|word| word.strip_prefix(name)?.strip_prefix('='))?;
    Some(Duration::from_millis(value.parse().ok()?))
}

fn main() {
    let executable = std::env::current_exe().unwrap();
    let Some(app) = bundle::of_executable(&executable) else {
        forever();
    };
    let behaviour = fs::read_to_string(app.join("Contents/Resources/behaviour")).unwrap();
    let is = |word: &str| behaviour.split_whitespace().any(|found| found == word);
    if is("crash") {
        std::process::exit(1);
    }
    let paths = AppPaths::new(std::env::var_os(ROOT_ENV).unwrap().as_ref());
    let Ok(Acquired::Held(lock)) = lock::acquire_at_start(&paths.lock_file()) else {
        return;
    };
    let log = AppLog::new(LogFile::new(paths.app_log()));
    if apply::hand_over_at_start(&paths, &log) {
        return;
    }
    let version = bundle::version(&app).unwrap();
    let schema =
        upgrade::bundled_version(&app.join(bundle::RESOURCES_RELATIVE)).unwrap_or_default();
    let record = paths.root().join(upgrade::RECORD_FILE);
    if upgrade::recorded_version(&record).unwrap().as_deref() != Some(schema.as_str()) {
        upgrade::record(&record, &schema).unwrap();
        fs::create_dir_all(paths.default_data_dir()).unwrap();
        let mut data = OpenOptions::new()
            .create(true)
            .append(true)
            .open(paths.default_data_dir().join("db"))
            .unwrap();
        writeln!(data, "migrated by {version}").unwrap();
    }
    if is("deaf") {
        unsafe { libc::signal(libc::SIGTERM, libc::SIG_IGN) };
    }
    if is("lane") {
        fs::create_dir_all(run_dir(&paths)).unwrap();
        for task in ["noted-before", "begun-by-the-new-version"] {
            fs::write(run_dir(&paths).join(format!("{task}.lane")), "").unwrap();
        }
    }
    let report = Report {
        version: version.clone(),
        pid: std::process::id(),
        api: !is("noapi") && after(&behaviour, "late").is_none(),
        worker: !is("noworker"),
        stopped: behaviour
            .split_whitespace()
            .find_map(|word| word.strip_prefix("stopped="))
            .map(str::to_string),
    };
    // Written when a good report begins again, for a test to measure from.
    let back = paths.root().join("back");
    let respawned = paths.root().join("respawned");
    if after(&behaviour, "respawns").is_some() && respawned.exists() {
        fs::write(&back, "").unwrap();
    }
    if !is("silent") {
        report.write(&paths).unwrap();
    }
    let mut starts = OpenOptions::new()
        .create(true)
        .append(true)
        .open(paths.root().join("starts.log"))
        .unwrap();
    writeln!(starts, "{version} {}", std::process::id()).unwrap();
    if let Some(time) = after(&behaviour, "dies") {
        sleep(time);
        std::process::exit(1);
    }
    if let Some(time) = after(&behaviour, "falls") {
        sleep(time);
        Report {
            api: false,
            ..report.clone()
        }
        .write(&paths)
        .unwrap();
        sleep(time);
        fs::write(&back, "").unwrap();
        report.write(&paths).unwrap();
    }
    if let Some(time) = after(&behaviour, "late") {
        sleep(time);
        Report {
            api: true,
            ..report.clone()
        }
        .write(&paths)
        .unwrap();
    }
    // Dies once, and is started again as launchd would.
    if let Some(time) = after(&behaviour, "respawns")
        && !respawned.exists()
    {
        fs::write(&respawned, "").unwrap();
        sleep(time);
        drop(lock);
        Command::new(&executable).spawn().unwrap();
        std::process::exit(1);
    }
    forever();
}
