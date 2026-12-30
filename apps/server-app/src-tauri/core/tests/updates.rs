use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use rumo_server_core::app::replaced_by;
use rumo_server_core::cli_run::CANCELLED;
use rumo_server_core::log_file::{AppLog, LogFile};
use rumo_server_core::paths::AppPaths;
use rumo_server_core::updates::journal::{
    By, Job, JobResult, Journal, Kind, LastCheck, Latest, Restart, Step, StopSeen, TaskResult,
    TaskState, Verdict, When,
};
use rumo_server_core::updates::preferences::Preferences;
use rumo_server_core::updates::releases::{
    NewerWeb, Part, Release, Releases, Trust, newer_web, newest_after,
};
use serde_json::{Map, Value, json};
use tempfile::TempDir;

struct Bed {
    dir: TempDir,
}

impl Bed {
    fn new() -> Bed {
        Bed {
            dir: tempfile::tempdir().unwrap(),
        }
    }

    fn paths(&self) -> AppPaths {
        AppPaths::new(&self.dir.path().join("root"))
    }

    fn log(&self) -> AppLog {
        AppLog::new(LogFile::new(self.dir.path().join("app.log")))
    }

    fn file(&self, path: &Path, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn resources(&self) -> PathBuf {
        self.dir.path().join("resources")
    }

    fn stub_cli(&self, body: &str) -> PathBuf {
        let program = self.resources().join("cli/rumo");
        self.file(&program, &format!("#!/bin/sh\n{body}\n"));
        fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
        program
    }

    fn releases(&self) -> Releases {
        let env = vec![("PATH".to_string(), "/usr/bin:/bin".to_string())];
        Releases::new(&self.resources(), env, None)
    }
}

fn full_journal() -> Journal {
    Journal {
        installed: Some("0.0.4".to_string()),
        last_check: Some(LastCheck {
            at: "2026-12-29T10:00:00.000Z".to_string(),
            ok: false,
            reason: Some("offline".to_string()),
            good_at: Some("2026-12-28T10:00:00.000Z".to_string()),
            extra: Map::new(),
        }),
        job: Some(Job {
            kind: Kind::Server,
            when: When::Idle,
            by: By::Owner,
            queued_at: "2026-12-29T10:00:00.000Z".to_string(),
            step: Step::Waiting,
            from: "0.0.4".to_string(),
            to: "0.0.5".to_string(),
            tasks: vec!["t1".to_string()],
            swap: None,
            extra: Map::new(),
        }),
        result: Some(JobResult {
            kind: Kind::Web,
            outcome: Verdict::WentBack,
            reason: None,
            from: "0.0.3".to_string(),
            to: "0.0.4".to_string(),
            started_at: "2026-12-28T10:00:00.000Z".to_string(),
            ended_at: "2026-12-28T10:01:00.000Z".to_string(),
            tasks: vec![TaskResult {
                id: "t1".to_string(),
                state: TaskState::MovedOn,
                extra: Map::new(),
            }],
            extra: Map::new(),
        }),
        restart: Some(Restart {
            started_at: Some("2026-12-29T10:00:00.000Z".to_string()),
            from: "0.0.4".to_string(),
            to: "0.0.4".to_string(),
            stop: Some(StopSeen {
                reason: "keychain".to_string(),
                ..StopSeen::default()
            }),
            ..Restart::default()
        }),
        web_back: Some("0.0.3".to_string()),
        latest: Latest {
            web: Some("0.0.6".to_string()),
            web_with_server: true,
            ..Latest::default()
        },
        ..Journal::default()
    }
}

#[test]
fn server_app_126_the_journal_is_read_back_as_written_with_the_names_the_page_expects() {
    let bed = Bed::new();
    let file = bed.paths().update_journal();
    full_journal().save(&file).unwrap();

    assert_eq!(Journal::load(&file, &bed.log()), full_journal());
    let written: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    assert_eq!(written["v"], 1);
    assert_eq!(written["webBack"], "0.0.3");
    assert_eq!(written["latest"]["webWithServer"], true);
    assert_eq!(written["lastCheck"]["reason"], "offline");
    assert_eq!(written["job"]["queuedAt"], "2026-12-29T10:00:00.000Z");
    assert_eq!(written["result"]["outcome"], "went-back");
    assert_eq!(written["result"]["tasks"][0]["state"], "moved-on");
    assert_eq!(written["restart"]["startedAt"], "2026-12-29T10:00:00.000Z");
    assert_eq!(written["restart"]["stoppedAt"], Value::Null);
    assert_eq!(written["restart"]["stop"]["reason"], "keychain");
    assert_eq!(fs::read_dir(file.parent().unwrap()).unwrap().count(), 1);
}

#[test]
fn server_app_126_a_journal_cut_in_the_middle_reads_as_empty_and_can_be_written_again() {
    let bed = Bed::new();
    let file = bed.paths().update_journal();
    full_journal().save(&file).unwrap();
    let whole = fs::read(&file).unwrap();
    fs::write(&file, &whole[..whole.len() / 2]).unwrap();

    assert_eq!(Journal::load(&file, &bed.log()), Journal::default());
    full_journal().save(&file).unwrap();
    assert_eq!(Journal::load(&file, &bed.log()), full_journal());
}

#[test]
fn server_app_126_fields_a_newer_version_wrote_are_kept_and_one_it_cannot_read_costs_only_itself() {
    let bed = Bed::new();
    let file = bed.paths().update_journal();
    bed.file(
        &file,
        &json!({
            "v": 1,
            "installed": "0.0.4",
            "channel": "beta",
            "latest": { "server": "0.0.5", "note": 7 },
            "job": {
                "kind": "server", "when": "idle", "by": "owner", "queuedAt": "q",
                "step": "queued", "from": 4, "to": "0.0.5"
            },
        })
        .to_string(),
    );

    let journal = Journal::load(&file, &bed.log());
    assert_eq!(journal.installed.as_deref(), Some("0.0.4"));
    assert_eq!(journal.latest.server.as_deref(), Some("0.0.5"));
    assert_eq!(journal.job, None);
    assert_eq!(journal.restart, None);

    journal.save(&file).unwrap();
    let written: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    assert_eq!(written["channel"], "beta");
    assert_eq!(written["latest"]["note"], 7);

    bed.file(
        &file,
        &json!({ "restart": { "from": "0.0.4", "why": 7 } }).to_string(),
    );
    Journal::load(&file, &bed.log()).save(&file).unwrap();
    let written: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    assert_eq!(written["restart"]["why"], 7);
}

#[test]
fn server_app_126_a_value_from_a_newer_version_is_read_as_unknown_and_keeps_the_job() {
    let bed = Bed::new();
    let file = bed.paths().update_journal();
    bed.file(
        &file,
        &json!({
            "job": {
                "kind": "mobile", "when": "tonight", "by": "a-team", "queuedAt": "q",
                "step": "a-step-from-the-future", "from": "0.0.4", "to": "0.0.5"
            },
        })
        .to_string(),
    );

    let job = Journal::load(&file, &bed.log()).job.unwrap();

    assert_eq!(
        (job.kind, job.when, job.by, job.step),
        (Kind::Unknown, When::Unknown, By::Unknown, Step::Unknown)
    );
}

#[test]
fn server_app_127_preferences_start_off_and_survive_damage_and_unknown_fields() {
    let bed = Bed::new();
    let file = bed.paths().update_preferences();
    assert_eq!(Preferences::load(&file, &bed.log()), Preferences::default());
    assert!(!Preferences::default().auto);

    bed.file(&file, r#"{"auto":true,"held":["0.0.3"],"later":1}"#);
    let read = Preferences::load(&file, &bed.log());
    assert!(read.auto);
    assert_eq!(read.held, ["0.0.3"]);
    read.save(&file).unwrap();
    assert_eq!(Preferences::load(&file, &bed.log()).extra["later"], 1);

    bed.file(&file, r#"{"auto":true,"held":"#);
    assert_eq!(Preferences::load(&file, &bed.log()), Preferences::default());
}

#[test]
fn server_app_128_only_a_version_newer_than_the_installed_one_is_offered() {
    let releases: Vec<Release> = ["0.0.9", "0.0.10", "0.0.2"]
        .iter()
        .map(|version| Release {
            version: (*version).to_string(),
            tag: format!("server-app-v{version}"),
            compatible: None,
        })
        .collect();
    let offered = |installed| newest_after(&releases, installed).map(|r| r.version.as_str());

    assert_eq!(offered("0.0.9"), Some("0.0.10"));
    assert_eq!(offered("0.0.10"), None);
    assert_eq!(offered("0.1.0"), None);
    assert_eq!(offered("unknown"), None);
}

#[test]
fn server_app_215_the_newest_browser_client_this_server_can_serve_wins_over_a_newer_one() {
    let listed = |marks: &[(&str, Option<bool>)]| -> Vec<Release> {
        marks
            .iter()
            .map(|(version, compatible)| Release {
                version: (*version).to_string(),
                tag: format!("web-v{version}"),
                compatible: *compatible,
            })
            .collect()
    };
    let found = |version: &str, with_server| {
        Some(NewerWeb {
            version: version.to_string(),
            with_server,
        })
    };

    let mixed = listed(&[("0.0.9", Some(false)), ("0.0.8", Some(true))]);
    assert_eq!(newer_web(&mixed, "0.0.5"), found("0.0.8", false));
    assert_eq!(newer_web(&mixed, "0.0.8"), found("0.0.9", true));
    let unread = listed(&[("0.0.9", Some(false)), ("0.0.8", None)]);
    assert_eq!(newer_web(&unread, "0.0.5"), found("0.0.9", true));
    assert_eq!(newer_web(&mixed, "0.0.9"), None);
}

#[test]
fn server_app_219_an_app_whose_bundle_was_swapped_under_it_is_told_apart() {
    let bed = Bed::new();
    let app = bed.dir.path().join("Rumo Server.app");
    let executable = app.join("Contents/MacOS/rumo-server");
    bed.file(
        &app.join("Contents/Info.plist"),
        "<plist><dict><key>CFBundleShortVersionString</key>\n<string>0.0.6</string></dict></plist>",
    );

    assert_eq!(replaced_by(&executable, "0.0.5").as_deref(), Some("0.0.6"));
    assert_eq!(replaced_by(&executable, "0.0.6"), None);
    assert_eq!(
        replaced_by(&bed.dir.path().join("rumo-server"), "0.0.5"),
        None
    );
}

#[test]
fn server_app_129_a_build_with_the_publish_key_hands_it_to_the_cli_and_says_it_checks_signatures() {
    let bed = Bed::new();
    bed.stub_cli(r#"printf '%s\n' "$@" > "$(dirname "$0")/args"; exit 1"#);
    let into = bed.dir.path().join("download");
    let asked = |releases: &Releases| {
        releases
            .fetch(Part::ServerApp, "0.0.5", &into, &AtomicBool::new(false))
            .unwrap_err();
        fs::read_to_string(bed.resources().join("cli/args")).unwrap()
    };

    assert_eq!(bed.releases().trust(), Trust::Checksum);
    assert!(!asked(&bed.releases()).contains("--public-key"));

    let key = bed.resources().join("update-key.pub");
    bed.file(&key, "key");
    assert_eq!(bed.releases().trust(), Trust::Signature);
    let args = asked(&bed.releases());
    assert!(args.contains(&format!("--public-key\n{}\n", key.display())));
}

#[test]
fn server_app_130_a_call_over_its_limit_or_cancelled_is_stopped_and_leaves_no_download() {
    let bed = Bed::new();
    // The child of the stub holds the pipes too, as a CLI's own children would.
    bed.stub_cli(r#"into="$9"; mkdir -p "$into"; : > "$into/rumo-server-app.zip.part"; sleep 60"#);
    let into = bed.dir.path().join("download");

    let mut limited = bed.releases();
    limited.fetch_limit = Duration::from_millis(500);
    let started = Instant::now();
    let error = limited
        .fetch(Part::ServerApp, "0.0.5", &into, &AtomicBool::new(false))
        .unwrap_err();
    assert!(error.contains("timed out"), "{error}");
    assert!(!into.exists());

    let cancel = Arc::new(AtomicBool::new(false));
    let canceller = {
        let cancel = Arc::clone(&cancel);
        let partial = into.join("rumo-server-app.zip.part");
        thread::spawn(move || {
            while !partial.exists() {
                thread::sleep(Duration::from_millis(10));
            }
            cancel.store(true, Ordering::Relaxed);
        })
    };
    let error = bed
        .releases()
        .fetch(Part::ServerApp, "0.0.5", &into, &cancel)
        .unwrap_err();
    canceller.join().unwrap();
    assert_eq!(error, CANCELLED);
    assert!(!into.exists());
    assert!(started.elapsed() < Duration::from_secs(30));
}

#[cfg(target_os = "macos")]
mod with_the_real_cli {
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;

    use sha2::{Digest, Sha256};

    use super::*;

    fn compiled_cli() -> Option<PathBuf> {
        let built = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../cli/dist/release/rumo-darwin-arm64");
        let found = std::env::var_os("RUMO_CLI_BIN")
            .map(PathBuf::from)
            .unwrap_or(built);
        if found.is_file() {
            return Some(found);
        }
        // The macOS job compiles the CLI before the tests, so its absence there is a failure.
        assert!(
            std::env::var_os("GITHUB_ACTIONS").is_none(),
            "no compiled CLI at {}",
            found.display()
        );
        eprintln!("skipped: no compiled CLI at {}", found.display());
        None
    }

    fn local_source(archive: &'static str) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let manifest = r#"{"part":"server-app","version":"0.0.5"}"#;
        let sum = |text: &str| format!("{:x}", Sha256::digest(text.as_bytes()));
        let sums = format!(
            "{}  rumo-server-app.zip\n{}  release.json\n",
            sum(archive),
            sum(manifest)
        );
        let assets: Vec<Value> = ["rumo-server-app.zip", "release.json", "SHA256SUMS"]
            .iter()
            .map(|name| json!({ "name": name, "browser_download_url": format!("{base}/a/{name}") }))
            .collect();
        let list = json!([
            { "tag_name": "server-app-v0.0.5", "assets": assets },
            { "tag_name": "web-v0.0.6", "assets": [] },
        ])
        .to_string();
        thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut lines = BufReader::new(stream.try_clone().unwrap()).lines();
                let request = lines.next().unwrap().unwrap();
                lines.find(|line| line.as_ref().is_ok_and(String::is_empty));
                let path = request.split(' ').nth(1).unwrap();
                let body = match path {
                    "/releases" => list.as_str(),
                    "/a/release.json" => manifest,
                    "/a/SHA256SUMS" => sums.as_str(),
                    _ => archive,
                };
                let _ = write!(
                    stream,
                    "HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                );
            }
        });
        format!("{base}/releases")
    }

    fn releases(bed: &Bed, cli: &Path, url: &str) -> Releases {
        let program = bed.resources().join("cli/rumo");
        fs::create_dir_all(program.parent().unwrap()).unwrap();
        if !program.exists() {
            std::os::unix::fs::symlink(cli, &program).unwrap();
        }
        let home = bed.dir.path().join("home").display().to_string();
        let env = ["RUMO_CONFIG_DIR", "RUMO_STATE_DIR", "RUMO_RUN_DIR", "HOME"]
            .map(|name| (name.to_string(), format!("{home}/{name}")));
        Releases::new(&bed.resources(), env.to_vec(), Some(url))
    }

    #[test]
    fn server_app_128_the_bundled_cli_lists_and_fetches_a_release_of_a_local_source() {
        let Some(cli) = compiled_cli() else { return };
        let bed = Bed::new();
        let url = local_source("the archive");
        let releases = releases(&bed, &cli, &url);
        let cancel = AtomicBool::new(false);

        let listed = releases.list(Part::ServerApp, &cancel).unwrap();
        assert_eq!(
            listed,
            [Release {
                version: "0.0.5".to_string(),
                tag: "server-app-v0.0.5".to_string(),
                compatible: None,
            }]
        );

        let into = bed.dir.path().join("download");
        let fetched = releases
            .fetch(Part::ServerApp, "0.0.5", &into, &cancel)
            .unwrap();
        assert_eq!(fetched.archive, into.join("rumo-server-app.zip"));
        assert_eq!(fetched.manifest, into.join("release.json"));
        assert_eq!(fetched.signed_by, None);
        assert_eq!(fs::read_to_string(fetched.archive).unwrap(), "the archive");
    }

    #[test]
    fn server_app_129_the_bundled_cli_refuses_an_unsigned_release_when_the_build_has_the_key() {
        let Some(cli) = compiled_cli() else { return };
        let bed = Bed::new();
        let url = local_source("the archive");
        let key = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../cli/test/fixtures/minisign/test-only.pub");
        fs::create_dir_all(bed.resources()).unwrap();
        fs::copy(key, bed.resources().join("update-key.pub")).unwrap();
        let into = bed.dir.path().join("download");

        let error = releases(&bed, &cli, &url)
            .fetch(Part::ServerApp, "0.0.5", &into, &AtomicBool::new(false))
            .unwrap_err();

        assert!(error.contains("SHA256SUMS.minisig"), "{error}");
        assert!(!into.exists());
    }
}
