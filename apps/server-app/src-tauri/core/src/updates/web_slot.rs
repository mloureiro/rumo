use std::fs::{self, DirBuilder};
use std::io;
use std::os::unix::fs::{DirBuilderExt, symlink};
use std::path::{Path, PathBuf};

use serde::Deserialize;

use crate::paths::AppPaths;
use crate::updates::document::sync_folder;
use crate::updates::releases::version_numbers;

pub const STAMP_FILE: &str = "version.json";
const ASSETS: &str = "assets";
const OWN_SUFFIX: &str = ".own";
const PARTIAL_SUFFIX: &str = ".partial";
const NEXT_LINK: &str = "current.new";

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
}

impl WebSlot {
    pub fn new(paths: &AppPaths, bundled: &Path) -> WebSlot {
        WebSlot {
            folder: paths.web_dir(),
            bundled: bundled.to_path_buf(),
        }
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

    fn own_list(&self, release: &Path) -> PathBuf {
        let mut name = release.as_os_str().to_owned();
        name.push(OWN_SUFFIX);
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

    // Turns the unpacked files in `partial(version)` into the release folder. A tab still on the
    // version being replaced keeps finding its own files there.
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
        let own: Vec<String> = assets_of(partial)?
            .iter()
            .map(|path| path.display().to_string())
            .collect();
        if let Some(previous) = self.served() {
            let listed = fs::read(self.own_list(&previous))
                .ok()
                .and_then(|bytes| serde_json::from_slice::<Vec<PathBuf>>(&bytes).ok());
            let carried = match listed {
                Some(listed) => listed,
                None => assets_of(&previous)?,
            };
            for relative in carried {
                let (from, to) = (previous.join(&relative), partial.join(&relative));
                if to.exists() || !from.is_file() {
                    continue;
                }
                if let Some(parent) = to.parent() {
                    fs::create_dir_all(parent)?;
                }
                fs::copy(from, to)?;
            }
        }
        let release = self.release(version);
        removed(fs::remove_dir_all(&release))?;
        fs::write(self.own_list(&release), serde_json::to_vec(&own)?)?;
        fs::rename(partial, &release)?;
        sync_folder(&self.releases());
        Ok(release)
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
                .join(name.strip_suffix(OWN_SUFFIX).unwrap_or(&name));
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
