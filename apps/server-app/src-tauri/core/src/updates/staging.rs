use std::ffi::OsString;
use std::fs;
use std::io;
use std::os::unix::fs::DirBuilderExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::Duration;

use serde::Deserialize;

use crate::cli_run::{Output, run_cancellable};
use crate::keychain_protocol::VERSION;
use crate::paths::{IDENTIFIER, PRODUCT_NAME};
use crate::updates::archive;
use crate::updates::releases::{Fetched, version_numbers};

const PARTIAL_SUFFIX: &str = ".partial";
const TOOL_LIMIT: Duration = Duration::from_secs(5 * 60);

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub commit: String,
    pub contract: u64,
    pub contract_version: String,
    pub schema_version: Option<String>,
    #[serde(default)]
    pub needs_keychain: bool,
    #[serde(default)]
    pub keychain_helper: Option<u32>,
}

impl Manifest {
    // A newer helper is a program macOS does not know yet, so it asks once for each item.
    pub fn asks_for_the_keychain(&self) -> bool {
        self.needs_keychain || self.keychain_helper.is_some_and(|helper| helper > VERSION)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Staged {
    pub app: PathBuf,
    pub version: String,
    pub manifest: Manifest,
}

pub fn app_name() -> String {
    format!("{PRODUCT_NAME}.app")
}

// The downloaded files are used up whether the archive is taken or refused.
pub fn stage(download: &Fetched, into: &Path, cancel: &AtomicBool) -> Result<Staged, String> {
    let staged = unpack_checked(download, into, cancel);
    discard_download(download);
    staged
}

pub fn stage_web(download: &Fetched, into: &Path, cancel: &AtomicBool) -> Result<(), String> {
    let unpacked = archive::entries(&download.archive)
        .and_then(|entries| archive::check_plain_names(&entries))
        .and_then(|()| {
            remove_folder(into)
                .and_then(|()| {
                    fs::DirBuilder::new()
                        .recursive(true)
                        .mode(0o700)
                        .create(into)
                })
                .map_err(|error| format!("{} cannot be written: {error}", into.display()))
        })
        .and_then(|()| unpack(&download.archive, into, cancel));
    discard_download(download);
    if unpacked.is_err() {
        let _ = fs::remove_dir_all(into);
    }
    unpacked
}

fn discard_download(download: &Fetched) {
    for file in [&download.archive, &download.manifest] {
        let _ = fs::remove_file(file);
    }
    if let Some(folder) = download.archive.parent() {
        let _ = fs::remove_dir(folder);
    }
}

// Removes only the names staging itself makes, because `into` sits beside the installed app.
pub fn clean(into: &Path, keep: Option<&str>) {
    let Ok(entries) = fs::read_dir(into) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let version = name.strip_suffix(PARTIAL_SUFFIX).unwrap_or(&name);
        if version_numbers(version).is_some() && keep != Some(name.as_str()) {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
    let _ = fs::remove_dir(into);
}

fn unpack_checked(download: &Fetched, into: &Path, cancel: &AtomicBool) -> Result<Staged, String> {
    let version = download.version.as_str();
    if version_numbers(version).is_none() {
        return Err(format!("{version:?} is not a version"));
    }
    let manifest = fs::read(&download.manifest)
        .map_err(|error| error.to_string())
        .and_then(|bytes| {
            serde_json::from_slice::<Manifest>(&bytes).map_err(|error| error.to_string())
        })
        .map_err(|error| format!("release.json cannot be read: {error}"))?;
    archive::check_names(&archive::entries(&download.archive)?, &app_name())?;

    let partial = into.join(format!("{version}{PARTIAL_SUFFIX}"));
    let destination = into.join(version);
    let failed = |error: io::Error| format!("{} cannot be written: {error}", into.display());
    remove_folder(&partial).map_err(failed)?;
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(&partial)
        .map_err(failed)?;
    let checked = unpack(&download.archive, &partial, cancel)
        .and_then(|()| check_app(&partial, version, cancel))
        .and_then(|()| {
            remove_folder(&destination)
                .and_then(|()| fs::rename(&partial, &destination))
                .map_err(failed)
        });
    if let Err(reason) = checked {
        let _ = fs::remove_dir_all(&partial);
        let _ = fs::remove_dir(into);
        return Err(reason);
    }
    Ok(Staged {
        app: destination.join(app_name()),
        version: version.to_string(),
        manifest,
    })
}

fn remove_folder(folder: &Path) -> io::Result<()> {
    match fs::remove_dir_all(folder) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

fn tool(program: &str, args: Vec<OsString>, cancel: &AtomicBool) -> Result<Output, String> {
    let env = [("PATH".to_string(), "/usr/bin:/bin".to_string())];
    run_cancellable(program, Path::new(program), &args, &env, TOOL_LIMIT, cancel)
}

fn unpack(archive: &Path, into: &Path, cancel: &AtomicBool) -> Result<(), String> {
    let args = vec!["-x".into(), "-k".into(), archive.into(), into.into()];
    let output = tool("/usr/bin/ditto", args, cancel)?;
    if output.code == 0 {
        Ok(())
    } else {
        Err(format!(
            "the archive cannot be unpacked: {}",
            output.stderr.trim()
        ))
    }
}

fn check_app(folder: &Path, version: &str, cancel: &AtomicBool) -> Result<(), String> {
    let app = folder.join(app_name());
    let found: Vec<OsString> = fs::read_dir(folder)
        .and_then(|entries| entries.map(|entry| Ok(entry?.file_name())).collect())
        .map_err(|error| format!("the unpacked folder cannot be read: {error}"))?;
    if found != [OsString::from(app_name())]
        || !fs::symlink_metadata(&app).is_ok_and(|m| m.is_dir())
    {
        return Err(format!("the archive does not hold one {}", app_name()));
    }
    let root = app
        .canonicalize()
        .map_err(|error| format!("the unpacked app cannot be read: {error}"))?;
    check_links(&root, &root)?;

    let info = root.join("Contents/Info.plist");
    let bundle = plist_value(&info, "CFBundleIdentifier", cancel)?;
    if bundle != IDENTIFIER {
        return Err(format!(
            "the app in the archive is {bundle}, not {IDENTIFIER}"
        ));
    }
    let inside = plist_value(&info, "CFBundleShortVersionString", cancel)?;
    if inside != version {
        return Err(format!(
            "the app in the archive is version {inside}, not {version}"
        ));
    }
    let args = vec![
        "--verify".into(),
        "--deep".into(),
        "--strict".into(),
        root.into(),
    ];
    let output = tool("/usr/bin/codesign", args, cancel)?;
    if output.code == 0 {
        Ok(())
    } else {
        Err(format!(
            "the code signature of the app is broken: {}",
            output.stderr.trim()
        ))
    }
}

fn check_links(folder: &Path, root: &Path) -> Result<(), String> {
    let unreadable = |error: io::Error| format!("the unpacked app cannot be read: {error}");
    for entry in fs::read_dir(folder).map_err(unreadable)? {
        let path = entry.map_err(unreadable)?.path();
        let kind = fs::symlink_metadata(&path).map_err(unreadable)?.file_type();
        if kind.is_dir() {
            check_links(&path, root)?;
        } else if kind.is_symlink() {
            // An absolute link would still point at the staging folder after the swap.
            let relative = fs::read_link(&path).map_err(unreadable)?.is_relative();
            let inside = path
                .canonicalize()
                .is_ok_and(|target| target.starts_with(root));
            if !relative || !inside {
                return Err(format!(
                    "the link {} leaves the app",
                    path.strip_prefix(root).unwrap_or(&path).display()
                ));
            }
        }
    }
    Ok(())
}

fn plist_value(file: &Path, key: &str, cancel: &AtomicBool) -> Result<String, String> {
    let args = ["-extract", key, "raw", "-o", "-"]
        .iter()
        .map(OsString::from)
        .chain([file.as_os_str().to_owned()])
        .collect();
    let output = tool("/usr/bin/plutil", args, cancel)?;
    if output.code == 0 {
        Ok(output.stdout.trim().to_string())
    } else {
        Err(format!("the app in the archive has no {key}"))
    }
}
