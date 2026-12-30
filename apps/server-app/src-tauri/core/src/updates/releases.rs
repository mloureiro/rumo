use std::ffi::OsString;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::Duration;

use serde::Deserialize;

use crate::cli_run::{reason_of, run_cancellable};
use crate::overrides::RELEASES_URL_ENV;
use crate::worker_paths::replace_env;
use crate::worker_setup::CLI_RELATIVE;

pub const PUBLIC_KEY_RELATIVE: &str = "update-key.pub";
pub const MANIFEST_FILE: &str = "release.json";
const LIST_LIMIT: Duration = Duration::from_secs(3 * 60);
const FETCH_LIMIT: Duration = Duration::from_secs(21 * 60);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Part {
    ServerApp,
    Web,
}

impl Part {
    pub fn name(self) -> &'static str {
        match self {
            Part::ServerApp => "server-app",
            Part::Web => "web",
        }
    }

    pub fn archive(self) -> &'static str {
        match self {
            Part::ServerApp => "rumo-server-app.zip",
            Part::Web => "rumo-web.zip",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Trust {
    Signature,
    Checksum,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Release {
    pub version: String,
    pub tag: String,
    // Set on the browser client releases the CLI compared with the server's contract.
    #[serde(default)]
    pub compatible: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewerWeb {
    pub version: String,
    pub with_server: bool,
}

#[derive(Deserialize)]
struct Listing {
    releases: Vec<Release>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Fetched {
    pub version: String,
    pub tag: String,
    pub archive: PathBuf,
    pub manifest: PathBuf,
    pub signed_by: Option<String>,
}

pub fn version_numbers(text: &str) -> Option<[u64; 3]> {
    let mut parts = text.split('.').map(|part| {
        part.bytes()
            .all(|byte| byte.is_ascii_digit())
            .then(|| part.parse::<u64>().ok())
            .flatten()
    });
    let numbers = [parts.next()??, parts.next()??, parts.next()??];
    parts.next().is_none().then_some(numbers)
}

pub fn newest_after<'a>(releases: &'a [Release], installed: &str) -> Option<&'a Release> {
    let installed = version_numbers(installed)?;
    releases
        .iter()
        .filter_map(|release| Some((version_numbers(&release.version)?, release)))
        .filter(|(numbers, _)| *numbers > installed)
        .max_by_key(|(numbers, _)| *numbers)
        .map(|(_, release)| release)
}

// The newest release this server can serve. When none of the newer ones can be, the newest of them.
pub fn newer_web(releases: &[Release], installed: &str) -> Option<NewerWeb> {
    let served: Vec<Release> = releases
        .iter()
        .filter(|release| release.compatible == Some(true))
        .cloned()
        .collect();
    let found = |releases, with_server| {
        newest_after(releases, installed).map(|release| NewerWeb {
            version: release.version.clone(),
            with_server,
        })
    };
    found(&served, false).or_else(|| found(releases, true))
}

fn discard(folder: &Path, part: Part) {
    for name in [part.archive(), MANIFEST_FILE] {
        let _ = fs::remove_file(folder.join(name));
        let _ = fs::remove_file(folder.join(format!("{name}.part")));
    }
    let _ = fs::remove_dir(folder);
}

pub struct Releases {
    pub program: PathBuf,
    pub env: Vec<(String, String)>,
    pub public_key: Option<PathBuf>,
    pub list_limit: Duration,
    pub fetch_limit: Duration,
}

impl Releases {
    pub fn new(
        resources: &Path,
        mut env: Vec<(String, String)>,
        releases_url: Option<&str>,
    ) -> Releases {
        if let Some(url) = releases_url {
            replace_env(&mut env, RELEASES_URL_ENV, url.to_string());
        }
        let key = resources.join(PUBLIC_KEY_RELATIVE);
        // A key that is there but unreadable must refuse releases, not fall back to checksums.
        let absent =
            fs::symlink_metadata(&key).is_err_and(|error| error.kind() == io::ErrorKind::NotFound);
        Releases {
            program: resources.join(CLI_RELATIVE),
            env,
            public_key: (!absent).then_some(key),
            list_limit: LIST_LIMIT,
            fetch_limit: FETCH_LIMIT,
        }
    }

    pub fn trust(&self) -> Trust {
        match self.public_key {
            Some(_) => Trust::Signature,
            None => Trust::Checksum,
        }
    }

    fn call(
        &self,
        args: Vec<OsString>,
        limit: Duration,
        cancel: &AtomicBool,
    ) -> Result<String, String> {
        let output = run_cancellable("the CLI", &self.program, &args, &self.env, limit, cancel)?;
        if output.code == 0 {
            Ok(output.stdout)
        } else {
            Err(reason_of(&output))
        }
    }

    pub fn list(&self, part: Part, cancel: &AtomicBool) -> Result<Vec<Release>, String> {
        let args = ["internal", "release", "list", "--part", part.name()];
        self.listed(args.iter().map(Into::into).collect(), cancel)
    }

    pub fn list_web(
        &self,
        server_contract: &str,
        newer_than: &str,
        cancel: &AtomicBool,
    ) -> Result<Vec<Release>, String> {
        let args = [
            "internal",
            "release",
            "list",
            "--part",
            Part::Web.name(),
            "--server-contract",
            server_contract,
            "--newer-than",
            newer_than,
        ];
        self.listed(args.iter().map(Into::into).collect(), cancel)
    }

    fn listed(&self, args: Vec<OsString>, cancel: &AtomicBool) -> Result<Vec<Release>, String> {
        let text = self.call(args, self.list_limit, cancel)?;
        serde_json::from_str::<Listing>(&text)
            .map(|listing| listing.releases)
            .map_err(|error| format!("the release list of the CLI cannot be read: {error}"))
    }

    pub fn fetch(
        &self,
        part: Part,
        version: &str,
        into: &Path,
        cancel: &AtomicBool,
    ) -> Result<Fetched, String> {
        let mut args: Vec<OsString> = [
            "internal",
            "release",
            "fetch",
            "--part",
            part.name(),
            "--version",
            version,
            "--into",
        ]
        .iter()
        .map(Into::into)
        .collect();
        args.push(into.into());
        if let Some(key) = &self.public_key {
            args.push("--public-key".into());
            args.push(key.into());
        }
        let fetched = self.call(args, self.fetch_limit, cancel).and_then(|text| {
            serde_json::from_str::<Fetched>(&text)
                .map_err(|error| format!("the answer of the CLI cannot be read: {error}"))
        });
        if fetched.is_err() {
            discard(into, part);
        }
        fetched
    }
}
