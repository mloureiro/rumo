use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::Duration;

use crate::cli_run::{SHORT, reason_of, run_cancellable};
use crate::keychain_helper::Unasked;
use crate::updates::releases::{NewerWeb, Part, Releases, Trust, newer_web, newest_after};
use crate::updates::staging;
use crate::worker_paths::fallback_tail;
use crate::worker_setup::WorkerSetup;

const CONTINUE: &str = "continua";

pub struct Tools {
    pub releases: Releases,
    pub worker: WorkerSetup,
    pub downloads: PathBuf,
    pub keychain: Unasked,
}

impl Tools {
    pub fn keychain_ready(&self) -> Result<(), String> {
        (self.keychain)().map_err(|failure| failure.to_string())
    }

    pub fn trust(&self) -> Trust {
        self.releases.trust()
    }

    pub fn newest(&self, installed: &str, cancel: &AtomicBool) -> Result<Option<String>, String> {
        let releases = self.releases.list(Part::ServerApp, cancel)?;
        Ok(newest_after(&releases, installed).map(|release| release.version.clone()))
    }

    pub fn stage(
        &self,
        version: &str,
        into: &Path,
        cancel: &AtomicBool,
    ) -> Result<PathBuf, String> {
        let fetched = self.releases.fetch(
            Part::ServerApp,
            version,
            &self.downloads.join(version),
            cancel,
        )?;
        staging::stage(&fetched, into, cancel).map(|staged| staged.app)
    }

    pub fn newer_web(
        &self,
        installed: &str,
        server_contract: &str,
        cancel: &AtomicBool,
    ) -> Result<Option<NewerWeb>, String> {
        let releases = self.releases.list_web(server_contract, installed, cancel)?;
        Ok(newer_web(&releases, installed))
    }

    pub fn stage_web(&self, version: &str, into: &Path, cancel: &AtomicBool) -> Result<(), String> {
        let fetched =
            self.releases
                .fetch(Part::Web, version, &self.downloads.join(version), cancel)?;
        staging::stage_web(&fetched, into, cancel)
    }

    // Not the wrapper in the worker's bin, which refuses some commands.
    fn rumo(&self, args: &[&str], limit: Duration, cancel: &AtomicBool) -> Result<String, String> {
        let env = self.worker.env(&fallback_tail(&self.worker.home));
        let args: Vec<OsString> = args.iter().map(Into::into).collect();
        let output = run_cancellable(
            "the CLI",
            &self.worker.cli_source,
            &args,
            &env,
            limit,
            cancel,
        )?;
        if output.code == 0 {
            Ok(output.stdout)
        } else {
            Err(reason_of(&output))
        }
    }

    pub fn show_task(&self, id: &str, cancel: &AtomicBool) -> Result<String, String> {
        self.rumo(&["show", "--json", "--", id], SHORT, cancel)
    }

    pub fn reply_to_task(&self, id: &str, cancel: &AtomicBool) -> Result<(), String> {
        self.rumo(&["reply", "--resume", "--", id, CONTINUE], SHORT, cancel)
            .map(|_| ())
    }

    pub fn slots(&self, cancel: &AtomicBool) -> usize {
        let config = self
            .rumo(&["config", "show", "--json"], SHORT, cancel)
            .unwrap_or_default();
        crate::updates::returning::slots(&config)
    }
}

pub fn free_space(at: &Path) -> Option<u64> {
    use std::os::unix::ffi::OsStrExt;

    let at = std::ffi::CString::new(at.as_os_str().as_bytes()).ok()?;
    let mut found: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(at.as_ptr(), &mut found) } != 0 {
        return None;
    }
    #[allow(clippy::useless_conversion)]
    Some(u64::from(found.f_bavail).saturating_mul(u64::from(found.f_frsize)))
}
