use std::collections::HashMap;
use std::fs::{self, DirBuilder};
use std::io;
use std::os::unix::fs::{DirBuilderExt, symlink};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Deserialize;

use crate::paths::AppPaths;
use crate::updates::document::sync_folder;
use crate::updates::releases::version_numbers;

pub const STAMP_FILE: &str = "version.json";
const ASSETS: &str = "assets";
// When each file that is only there for an open tab stopped being part of the page.
const CARRIED_SUFFIX: &str = ".carried";
const PARTIAL_SUFFIX: &str = ".partial";
const NEXT_LINK: &str = "current.new";
const KEEP_ASSETS_FOR: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const KEEP_ASSETS_BYTES: u64 = 200 * 1024 * 1024;

// What a build of the browser client says about itself.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stamp {
    pub version: String,
    pub contract: u64,
    pub contract_version: String,
}

pub fn stamp(folder: &Path) -> Option<Stamp> {
    let bytes = fs::read(folder.join(STAMP_FILE)).ok()?;
    let stamp: Stamp = serde_json::from_slice(&bytes).ok()?;
    version_numbers(&stamp.version)?;
    Some(stamp)
}

// The server's API serves a page only when it was built on a contract the server has.
pub fn fits(page: &Stamp, server: &Stamp) -> bool {
    page.contract == server.contract
        && version_numbers(&page.contract_version)
            .zip(version_numbers(&server.contract_version))
            .is_some_and(|(page, server)| page <= server)
}

fn is_newer(version: &str, than: &str) -> bool {
    version_numbers(version)
        .zip(version_numbers(than))
        .is_some_and(|(version, than)| version > than)
}

fn removed(result: io::Result<()>) -> io::Result<()> {
    match result {
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

// The files under `folder/assets`, as paths from `folder`.
fn assets_of(folder: &Path) -> io::Result<Vec<PathBuf>> {
    let mut found = Vec::new();
    let mut folders = vec![PathBuf::from(ASSETS)];
    while let Some(relative) = folders.pop() {
        let entries = match fs::read_dir(folder.join(&relative)) {
            Ok(entries) => entries,
            Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error),
        };
        for entry in entries {
            let entry = entry?;
            let path = relative.join(entry.file_name());
            let kind = entry.file_type()?;
            if kind.is_dir() {
                folders.push(path);
            } else if kind.is_file() {
                found.push(path);
            }
        }
    }
    Ok(found)
}

// The browser client's copies and the link the API serves. The copy inside the app is never written.
#[derive(Debug, Clone)]
pub struct WebSlot {
    folder: PathBuf,
    bundled: PathBuf,
    keep_for: Duration,
    keep_bytes: u64,
}

struct Carried {
    from: PathBuf,
    relative: PathBuf,
    retired: u64,
}

impl WebSlot {
    pub fn new(paths: &AppPaths, bundled: &Path) -> WebSlot {
        WebSlot {
            folder: paths.web_dir(),
            bundled: bundled.to_path_buf(),
            keep_for: KEEP_ASSETS_FOR,
            keep_bytes: KEEP_ASSETS_BYTES,
        }
    }

    pub fn keeping(mut self, keep_for: Duration, keep_bytes: u64) -> WebSlot {
        self.keep_for = keep_for;
        self.keep_bytes = keep_bytes;
        self
    }

    pub fn link(&self) -> PathBuf {
        self.folder.join("current")
    }

    fn releases(&self) -> PathBuf {
        self.folder.join("releases")
    }

    fn release(&self, version: &str) -> PathBuf {
        self.releases().join(version)
    }

    fn carried_list(&self, release: &Path) -> PathBuf {
        let mut name = release.as_os_str().to_owned();
        name.push(CARRIED_SUFFIX);
        PathBuf::from(name)
    }

    pub fn partial(&self, version: &str) -> PathBuf {
        self.releases().join(format!("{version}{PARTIAL_SUFFIX}"))
    }

    pub fn served(&self) -> Option<PathBuf> {
        fs::read_link(self.link()).ok()
    }

    pub fn serves_release(&self) -> bool {
        self.served()
            .is_some_and(|folder| folder.parent() == Some(self.releases().as_path()))
    }

    pub fn is_serving(&self, version: &str) -> bool {
        self.served() == Some(self.release(version))
    }

    pub fn is_whole(&self) -> bool {
        self.link().join("index.html").is_file()
    }

    pub fn installed(&self) -> Option<String> {
        stamp(&self.link()).map(|stamp| stamp.version)
    }

    pub fn server(&self) -> Option<Stamp> {
        stamp(&self.bundled)
    }

    // The copy inside the app wins when its version is the same or newer, and when the downloaded
    // one needs more than this server has, as after going back to an older app.
    fn wins(&self, folder: &Path) -> bool {
        folder.parent() == Some(self.releases().as_path())
            && folder.join("index.html").is_file()
            && stamp(folder)
                .zip(self.server())
                .is_some_and(|(page, server)| {
                    is_newer(&page.version, &server.version) && fits(&page, &server)
                })
    }

    // True when the link had to change.
    pub fn settle(&self) -> io::Result<bool> {
        let served = self.served();
        if served.as_deref() == Some(self.bundled.as_path())
            || served.is_some_and(|folder| self.wins(&folder))
        {
            return Ok(false);
        }
        self.serve(&self.bundled)?;
        Ok(true)
    }

    // A new link is renamed over the old one, so there is no instant without a page.
    pub fn serve(&self, folder: &Path) -> io::Result<()> {
        DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(&self.folder)?;
        let next = self.folder.join(NEXT_LINK);
        removed(fs::remove_file(&next))?;
        symlink(folder, &next)?;
        fs::rename(&next, self.link())?;
        sync_folder(&self.folder);
        Ok(())
    }

    // The copy of a version that is still on disk and that this server can serve.
    pub fn copy_of(&self, version: &str) -> Option<PathBuf> {
        let server = self.server()?;
        version_numbers(version)?;
        [self.release(version), self.bundled.clone()]
            .into_iter()
            .find(|folder| {
                folder.join("index.html").is_file()
                    && stamp(folder)
                        .is_some_and(|page| page.version == version && fits(&page, &server))
            })
    }

    // Turns the unpacked files in `partial(version)` into the release folder. A tab still on an
    // earlier version keeps finding its files there, within the limits of age and size.
    pub fn install(&self, version: &str) -> Result<PathBuf, String> {
        let partial = self.partial(version);
        let checked = self.check(version, &partial).and_then(|()| {
            self.complete(version, &partial)
                .map_err(|error| format!("the browser client cannot be written: {error}"))
        });
        if checked.is_err() {
            let _ = fs::remove_dir_all(&partial);
        }
        checked
    }

    fn check(&self, version: &str, partial: &Path) -> Result<(), String> {
        let server = self
            .server()
            .ok_or("this server does not say what its own browser client was built from")?;
        let page = stamp(partial).ok_or("the browser client has no readable version.json")?;
        if page.version != version {
            return Err(format!(
                "the browser client in the archive is version {}, not {version}",
                page.version
            ));
        }
        if !fits(&page, &server) {
            return Err(format!(
                "the browser client {version} needs a newer server: it comes with the server update"
            ));
        }
        if !partial.join("index.html").is_file() {
            return Err("the browser client has no index.html".to_string());
        }
        Ok(())
    }

    fn complete(&self, version: &str, partial: &Path) -> io::Result<PathBuf> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |since| since.as_secs());
        let mut room = self.keep_bytes;
        let mut kept = Vec::new();
        for file in self.earlier_assets(now)? {
            let (from, to) = (file.from.join(&file.relative), partial.join(&file.relative));
            let age = Duration::from_secs(now.saturating_sub(file.retired));
            if to.exists() || age > self.keep_for {
                continue;
            }
            let size = fs::metadata(&from)?.len();
            if size > room {
                continue;
            }
            room -= size;
            if let Some(parent) = to.parent() {
                fs::create_dir_all(parent)?;
            }
            if file.from.parent() != Some(self.releases().as_path())
                || fs::hard_link(&from, &to).is_err()
            {
                fs::copy(&from, &to)?;
            }
            kept.push((file.relative, file.retired));
        }
        let release = self.release(version);
        removed(fs::remove_dir_all(&release))?;
        fs::write(self.carried_list(&release), serde_json::to_vec(&kept)?)?;
        fs::rename(partial, &release)?;
        sync_folder(&self.releases());
        Ok(release)
    }

    fn earlier_assets(&self, now: u64) -> io::Result<Vec<Carried>> {
        let Some(served) = self.served() else {
            return Ok(Vec::new());
        };
        let mut folders = vec![served.clone()];
        // After a server update the app's own copy is served, and the releases still have theirs.
        if served == self.bundled {
            for entry in fs::read_dir(self.releases())
                .into_iter()
                .flatten()
                .flatten()
            {
                if version_numbers(&entry.file_name().to_string_lossy()).is_some() {
                    folders.push(entry.path());
                }
            }
        }
        let mut found: HashMap<PathBuf, Carried> = HashMap::new();
        for from in folders {
            let retired: HashMap<PathBuf, u64> = fs::read(self.carried_list(&from))
                .ok()
                .and_then(|bytes| serde_json::from_slice::<Vec<(PathBuf, u64)>>(&bytes).ok())
                .unwrap_or_default()
                .into_iter()
                .collect();
            for relative in assets_of(&from)? {
                let retired = retired.get(&relative).copied().unwrap_or(now);
                found.entry(relative.clone()).or_insert_with(|| Carried {
                    from: from.clone(),
                    relative,
                    retired,
                });
            }
        }
        let mut found: Vec<Carried> = found.into_values().collect();
        found.sort_by(|a, b| b.retired.cmp(&a.retired).then(a.relative.cmp(&b.relative)));
        Ok(found)
    }

    // Keeps the served release and the one it replaced.
    pub fn prune(&self, keep: &[&Path]) {
        let Ok(entries) = fs::read_dir(self.releases()) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            let release = self
                .releases()
                .join(name.strip_suffix(CARRIED_SUFFIX).unwrap_or(&name));
            if keep.contains(&release.as_path()) {
                continue;
            }
            let _ = if path.is_dir() {
                fs::remove_dir_all(path)
            } else {
                fs::remove_file(path)
            };
        }
    }
}
