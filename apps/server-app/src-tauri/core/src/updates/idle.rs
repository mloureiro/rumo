use std::collections::BTreeSet;
use std::fs;
use std::path::Path;
use std::time::{Duration, Instant};

// A run that is just being started has its lane record before it has a process.
pub fn runs(run_dir: &Path) -> Vec<String> {
    let Ok(entries) = fs::read_dir(run_dir) else {
        return Vec::new();
    };
    let found: BTreeSet<String> = entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let (task, kind) = name.rsplit_once('.')?;
            let counts = match kind {
                "lane" => true,
                "pid" => is_alive(&entry.path()),
                _ => false,
            };
            (counts && !task.is_empty()).then(|| task.to_string())
        })
        .collect();
    found.into_iter().collect()
}

fn is_alive(pid_file: &Path) -> bool {
    let Ok(text) = fs::read_to_string(pid_file) else {
        return false;
    };
    let Ok(pid) = text.trim().parse::<libc::pid_t>() else {
        return false;
    };
    pid > 1
        && (unsafe { libc::kill(pid, 0) } == 0
            || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM))
}

// A lane record alone proves nothing: a forced stop leaves it behind.
pub fn has_process(run_dir: &Path, task: &str) -> bool {
    is_alive(&run_dir.join(format!("{task}.pid")))
}

// The gap between two tasks must not count as idle.
#[derive(Debug, Default)]
pub struct Hold {
    since: Option<Instant>,
}

impl Hold {
    pub fn observe(&mut self, idle: bool, now: Instant, needed: Duration) -> bool {
        if !idle {
            self.since = None;
            return false;
        }
        now.duration_since(*self.since.get_or_insert(now)) >= needed
    }

    pub fn reset(&mut self) {
        self.since = None;
    }
}
