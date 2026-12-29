use std::fs::{self, File};
use std::io::{self, Write};
use std::os::unix::fs::DirBuilderExt;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::{Map, Value};

use crate::log_file::AppLog;

pub type Fields = Map<String, Value>;

pub fn read(file: &Path, log: &AppLog) -> Fields {
    let damaged = match fs::read(file) {
        Ok(bytes) => match serde_json::from_slice::<Fields>(&bytes) {
            Ok(fields) => return fields,
            Err(error) => error.to_string(),
        },
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Fields::new(),
        Err(error) => error.to_string(),
    };
    log.info(&format!(
        "{} is damaged and is read as empty: {damaged}",
        file.display()
    ));
    Fields::new()
}

// A field this version cannot read costs that field, never the whole document.
pub fn take<T: DeserializeOwned>(fields: &mut Fields, key: &str, log: &AppLog) -> Option<T> {
    let value = fields.remove(key).filter(|value| !value.is_null())?;
    match serde_json::from_value(value) {
        Ok(read) => Some(read),
        Err(error) => {
            log.info(&format!(
                "the field {key} of an update file is dropped: {error}"
            ));
            None
        }
    }
}

pub fn write(file: &Path, document: &impl Serialize) -> io::Result<()> {
    if let Some(folder) = file.parent() {
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(folder)?;
    }
    let mut partial = file.as_os_str().to_owned();
    partial.push(".tmp");
    let partial = PathBuf::from(partial);
    let mut bytes = serde_json::to_vec_pretty(document)?;
    bytes.push(b'\n');
    let mut staged = File::create(&partial)?;
    staged.write_all(&bytes)?;
    staged.sync_all()?;
    fs::rename(&partial, file)?;
    if let Some(folder) = file.parent() {
        sync_folder(folder);
    }
    Ok(())
}

// A rename survives a power cut only once its folder is on the disk.
pub fn sync_folder(folder: &Path) {
    let _ = File::open(folder).and_then(|folder| folder.sync_all());
}
