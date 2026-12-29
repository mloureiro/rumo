// The app of the updater tests: a bundle whose `behaviour` file says how it behaves once started.
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::thread::sleep;
use std::time::Duration;

use rumo_server_core::lock::{Acquired, InstanceLock};
use rumo_server_core::log_file::{AppLog, LogFile};
use rumo_server_core::paths::{AppPaths, ROOT_ENV};
use rumo_server_core::updates::started::Report;
use rumo_server_core::updates::{apply, bundle};
use rumo_server_core::upgrade;

fn forever() -> ! {
    loop {
        sleep(Duration::from_secs(3600));
    }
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
    let Ok(Acquired::Held(_lock)) = InstanceLock::acquire(&paths.lock_file()) else {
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
    if !is("silent") {
        Report {
            version: version.clone(),
            pid: std::process::id(),
            api: !is("noapi"),
            worker: !is("noworker"),
            stopped: behaviour
                .split_whitespace()
                .find_map(|word| word.strip_prefix("stopped="))
                .map(str::to_string),
        }
        .write(&paths)
        .unwrap();
    }
    let mut starts = OpenOptions::new()
        .create(true)
        .append(true)
        .open(paths.root().join("starts.log"))
        .unwrap();
    writeln!(starts, "{version} {}", std::process::id()).unwrap();
    forever();
}
