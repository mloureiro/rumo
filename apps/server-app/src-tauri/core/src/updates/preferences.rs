use std::io;
use std::path::Path;

use serde::Serialize;

use crate::log_file::AppLog;
use crate::updates::document::{self, Fields};

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Preferences {
    pub auto: bool,
    pub held: Vec<String>,
    // The browser client versions the owner went back from.
    #[serde(rename = "heldWeb")]
    pub held_web: Vec<String>,
    #[serde(flatten)]
    pub extra: Fields,
}

impl Preferences {
    pub fn load(file: &Path, log: &AppLog) -> Preferences {
        let mut fields = document::read(file, log);
        Preferences {
            auto: document::take(&mut fields, "auto", log).unwrap_or_default(),
            held: document::take(&mut fields, "held", log).unwrap_or_default(),
            held_web: document::take(&mut fields, "heldWeb", log).unwrap_or_default(),
            extra: fields,
        }
    }

    pub fn save(&self, file: &Path) -> io::Result<()> {
        document::write(file, self)
    }
}
