use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::AtomicBool;

use crate::backup::copy_tree;
use crate::orphans::runs_program;
use crate::spec::API_RELATIVE;
use crate::updates::document::sync_folder;

pub const EXECUTABLE_RELATIVE: &str = "Contents/MacOS/rumo-server";
pub const RESOURCES_RELATIVE: &str = "Contents/Resources/resources";

pub fn of_executable(executable: &Path) -> Option<PathBuf> {
    let bundle = executable.parent()?.parent()?.parent()?;
    (bundle.extension()? == "app").then(|| bundle.to_path_buf())
}

pub fn version(bundle: &Path) -> Option<String> {
    let plist = fs::read_to_string(bundle.join("Contents/Info.plist")).ok()?;
    let (_, after) = plist.split_once("<key>CFBundleShortVersionString</key>")?;
    let value = after.trim_start().strip_prefix("<string>")?;
    let (version, _) = value.split_once("</string>")?;
    Some(version.to_string())
}

#[cfg(target_os = "macos")]
fn exchange_call(left: &std::ffi::CStr, right: &std::ffi::CStr) -> libc::c_int {
    unsafe { libc::renamex_np(left.as_ptr(), right.as_ptr(), libc::RENAME_SWAP) }
}

#[cfg(target_os = "linux")]
fn exchange_call(left: &std::ffi::CStr, right: &std::ffi::CStr) -> libc::c_int {
    unsafe {
        libc::renameat2(
            libc::AT_FDCWD,
            left.as_ptr(),
            libc::AT_FDCWD,
            right.as_ptr(),
            libc::RENAME_EXCHANGE,
        )
    }
}

// Both names exist before and after, so there is no instant with half a folder.
pub fn exchange(left: &Path, right: &Path) -> io::Result<()> {
    use std::os::unix::ffi::OsStrExt;

    let c_path = |path: &Path| std::ffi::CString::new(path.as_os_str().as_bytes());
    if exchange_call(&c_path(left)?, &c_path(right)?) != 0 {
        return Err(io::Error::last_os_error());
    }
    for folder in [left.parent(), right.parent()].into_iter().flatten() {
        sync_folder(folder);
    }
    Ok(())
}

pub fn partial_of(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(".partial");
    PathBuf::from(name)
}

pub fn remove(path: &Path) -> io::Result<()> {
    match fs::remove_dir_all(path) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

// `to` appears whole or not at all. It replaces what was there.
pub fn copy(from: &Path, to: &Path) -> io::Result<()> {
    let folder = to.parent().ok_or(io::ErrorKind::InvalidInput)?;
    fs::create_dir_all(folder)?;
    let partial = partial_of(to);
    remove(&partial)?;
    copy_tree(from, &partial, &AtomicBool::new(false))?;
    remove(to)?;
    fs::rename(&partial, to)?;
    sync_folder(folder);
    Ok(())
}

pub fn relocate(from: &Path, to: &Path) -> io::Result<()> {
    let folder = to.parent().ok_or(io::ErrorKind::InvalidInput)?;
    fs::create_dir_all(folder)?;
    remove(to)?;
    match fs::rename(from, to) {
        Err(error) if error.kind() == io::ErrorKind::CrossesDevices => {
            copy(from, to)?;
            remove(from)
        }
        renamed => {
            sync_folder(folder);
            renamed
        }
    }
}

// The command of a process may name the path as given or with its links resolved.
fn spellings(path: &Path) -> Vec<String> {
    let mut all = vec![path.display().to_string()];
    if let Ok(resolved) = path.canonicalize() {
        all.push(resolved.display().to_string());
    }
    all
}

fn processes() -> Vec<(u32, String)> {
    let Ok(output) = Command::new("ps")
        .args(["-A", "-ww", "-o", "pid=,command="])
        .output()
    else {
        return Vec::new();
    };
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(|line| {
            let (pid, command) = line.trim_start().split_once(' ')?;
            Some((pid.parse().ok()?, command.trim_start().to_string()))
        })
        .filter(|(pid, _)| *pid > 1 && *pid != std::process::id())
        .collect()
}

pub fn app_processes(bundle: &Path) -> Vec<u32> {
    let programs = spellings(&bundle.join(EXECUTABLE_RELATIVE));
    processes()
        .into_iter()
        .filter(|(_, command)| {
            programs
                .iter()
                .any(|program| runs_program(command, program))
        })
        .map(|(pid, _)| pid)
        .collect()
}

pub fn api_processes(bundle: &Path) -> Vec<u32> {
    let bundles = spellings(bundle);
    processes()
        .into_iter()
        .filter(|(_, command)| {
            command.contains(API_RELATIVE)
                && bundles
                    .iter()
                    .any(|bundle| command.starts_with(&format!("{bundle}/")))
        })
        .map(|(pid, _)| pid)
        .collect()
}
