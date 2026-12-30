use std::collections::HashSet;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

const END_SIGNATURE: &[u8] = b"PK\x05\x06";
const ENTRY_SIGNATURE: &[u8] = b"PK\x01\x02";
const END_LENGTH: usize = 22;
const ENTRY_LENGTH: usize = 46;
const MAX_COMMENT: usize = 0xFFFF;
const MAX_DIRECTORY: u32 = 16 * 1024 * 1024;
const TYPE_MASK: u32 = 0o170_000;
const DIRECTORY: u32 = 0o040_000;
const REGULAR: u32 = 0o100_000;
const SYMLINK: u32 = 0o120_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pub name: String,
    pub link: bool,
}

fn number(bytes: &[u8], at: usize, width: usize) -> u32 {
    bytes[at..at + width]
        .iter()
        .rev()
        .fold(0, |value, byte| (value << 8) | u32::from(*byte))
}

pub fn entries(archive: &Path) -> Result<Vec<Entry>, String> {
    let unreadable = |error: std::io::Error| format!("the archive cannot be read: {error}");
    let broken = || "the archive is not a zip this app can check".to_string();
    let mut file = File::open(archive).map_err(unreadable)?;
    let length = file.metadata().map_err(unreadable)?.len();
    let tail_length = length.min((END_LENGTH + MAX_COMMENT) as u64);
    file.seek(SeekFrom::Start(length - tail_length))
        .map_err(unreadable)?;
    let mut tail = Vec::new();
    file.read_to_end(&mut tail).map_err(unreadable)?;
    let end = (0..=tail.len().checked_sub(END_LENGTH).ok_or_else(broken)?)
        .rev()
        .find(|&at| tail[at..].starts_with(END_SIGNATURE))
        .ok_or_else(broken)?;
    let count = number(&tail, end + 10, 2) as usize;
    let size = number(&tail, end + 12, 4);
    let start = number(&tail, end + 16, 4);
    if count == 0xFFFF || size > MAX_DIRECTORY || start == u32::MAX {
        return Err(broken());
    }
    file.seek(SeekFrom::Start(u64::from(start)))
        .map_err(unreadable)?;
    let mut directory = vec![0; size as usize];
    file.read_exact(&mut directory).map_err(unreadable)?;

    let mut entries = Vec::with_capacity(count);
    let mut at = 0;
    while at < directory.len() {
        let header = directory.get(at..at + ENTRY_LENGTH).ok_or_else(broken)?;
        if !header.starts_with(ENTRY_SIGNATURE) {
            return Err(broken());
        }
        let name_length = number(header, 28, 2) as usize;
        let rest = number(header, 30, 2) as usize + number(header, 32, 2) as usize;
        // `ditto` follows the mode whatever system the entry names, so that byte is not looked at.
        let mode = number(header, 38, 4) >> 16;
        let name = directory
            .get(at + ENTRY_LENGTH..at + ENTRY_LENGTH + name_length)
            .ok_or_else(broken)?;
        let name = String::from_utf8_lossy(name).into_owned();
        if ![0, DIRECTORY, REGULAR, SYMLINK].contains(&(mode & TYPE_MASK)) {
            return Err(format!(
                "the archive entry {name:?} is not a file, a folder or a link"
            ));
        }
        entries.push(Entry {
            name,
            link: mode & TYPE_MASK == SYMLINK,
        });
        at += ENTRY_LENGTH + name_length + rest;
    }
    if entries.len() == count {
        Ok(entries)
    } else {
        Err(broken())
    }
}

// Names are compared without case because the Mac's disk does: `A` and `a` are one file there.
fn check_name(entry: &Entry, seen: &mut HashSet<String>) -> Result<String, String> {
    let name = entry.name.strip_suffix('/').unwrap_or(&entry.name);
    let refused = |why: &str| format!("the archive entry {:?} {why}", entry.name);
    if !name
        .bytes()
        .all(|byte| (b' '..=b'~').contains(&byte) && byte != b'\\')
    {
        return Err(refused("has characters that are not allowed"));
    }
    if name.split('/').any(|part| matches!(part, "" | "." | "..")) {
        return Err(refused("is not a plain path inside the folder"));
    }
    let folded = name.to_ascii_lowercase();
    if !seen.insert(folded.clone()) {
        return Err(refused("is there twice"));
    }
    Ok(folded)
}

pub fn check_names(entries: &[Entry], top: &str) -> Result<(), String> {
    let attributes = format!("._{top}");
    let mut seen = HashSet::new();
    let mut links = HashSet::new();
    for entry in entries {
        let name = entry.name.strip_suffix('/').unwrap_or(&entry.name);
        let folded = check_name(entry, &mut seen)?;
        if name != attributes && name.split('/').next() != Some(top) {
            return Err(format!(
                "the archive entry {:?} is outside {top}",
                entry.name
            ));
        }
        if entry.link {
            links.insert(folded);
        }
    }
    for name in &seen {
        if name
            .match_indices('/')
            .any(|(at, _)| links.contains(&name[..at]))
        {
            return Err(format!("the archive entry {name:?} goes through a link"));
        }
    }
    Ok(())
}

// The browser client is files and folders only: a link could lead the API anywhere.
pub fn check_plain_names(entries: &[Entry]) -> Result<(), String> {
    let mut seen = HashSet::new();
    for entry in entries {
        check_name(entry, &mut seen)?;
        if entry.link {
            return Err(format!("the archive entry {:?} is a link", entry.name));
        }
    }
    Ok(())
}
