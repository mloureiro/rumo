use crate::clock::SystemClock;
use crate::confirm::NativeConfirm;
use crate::fetches::Fetches;
use crate::keychain::Keychain;
use crate::removals::Removals;
use rumo_client_core::bridge::Bridge;
use rumo_client_core::files::DirStore;
use rumo_client_core::handshake::ClientInfo;
use rumo_client_core::http::ReqwestHttp;
use rumo_client_core::ids::ServerId;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

pub const CONTRACT: u32 = 1;

pub type ShellBridge = Bridge<ReqwestHttp, Keychain, NativeConfirm, SystemClock, DirStore>;

#[derive(Clone, Debug, Serialize)]
pub struct OpenFailure {
    pub name: String,
    pub text: String,
    #[serde(rename = "serverId")]
    pub server_id: Option<ServerId>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Unreachable {
    #[serde(rename = "serverId")]
    pub server_id: ServerId,
    pub at: u64,
}

#[derive(Default)]
pub struct OpenFailures {
    queued: Mutex<Vec<OpenFailure>>,
    unreachable: Mutex<HashMap<ServerId, u64>>,
}

impl OpenFailures {
    pub fn queue(&self, failure: OpenFailure) {
        self.queued.lock().unwrap().push(failure);
    }

    pub fn take(&self) -> Vec<OpenFailure> {
        std::mem::take(&mut *self.queued.lock().unwrap())
    }

    pub fn mark_unreachable(&self, server: ServerId, at: u64) {
        self.unreachable.lock().unwrap().insert(server, at);
    }

    pub fn clear_unreachable(&self, server: ServerId) -> bool {
        self.unreachable.lock().unwrap().remove(&server).is_some()
    }

    pub fn unreachable(&self) -> Vec<Unreachable> {
        let mut records: Vec<Unreachable> = self
            .unreachable
            .lock()
            .unwrap()
            .iter()
            .map(|(&server_id, &at)| Unreachable { server_id, at })
            .collect();
        records.sort_by_key(|record| (record.at, record.server_id.to_bytes()));
        records
    }
}

pub struct AppState {
    pub bridge: ShellBridge,
    pub secrets: Arc<Keychain>,
    pub client: ClientInfo,
    pub http: ReqwestHttp,
    pub tab_files: Arc<DirStore>,
    pub fetches: Fetches,
    pub removals: Removals,
    pub open_failures: OpenFailures,
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIRST: &str = "6ba7b810-9dad-41d1-80b4-00c04fd430c8";
    const SECOND: &str = "0b9e4c1a-7d2f-4a55-9c3e-5f1d8a7b6c42";

    fn id(text: &str) -> ServerId {
        ServerId::parse(text).unwrap()
    }

    #[test]
    fn a_failed_open_is_recorded_until_a_later_open_of_that_server_succeeds() {
        let failures = OpenFailures::default();
        failures.mark_unreachable(id(FIRST), 100);
        failures.mark_unreachable(id(SECOND), 200);
        failures.mark_unreachable(id(FIRST), 300);
        assert_eq!(
            failures.unreachable(),
            vec![
                Unreachable {
                    server_id: id(SECOND),
                    at: 200
                },
                Unreachable {
                    server_id: id(FIRST),
                    at: 300
                },
            ]
        );
        assert!(failures.clear_unreachable(id(FIRST)));
        assert!(!failures.clear_unreachable(id(FIRST)));
        assert_eq!(failures.unreachable().len(), 1);
    }

    #[test]
    fn a_failure_without_a_server_leaves_no_unreachable_record() {
        let failures = OpenFailures::default();
        failures.queue(OpenFailure {
            name: "Rumo".to_owned(),
            text: "link refused".to_owned(),
            server_id: None,
        });
        assert!(failures.unreachable().is_empty());
        assert_eq!(failures.take().len(), 1);
        assert!(failures.take().is_empty());
    }
}
