use rumo_server_core::worker_stop::{Known, Mark, MarkState, Reason, stop};

fn mark(state: MarkState, error: Option<&str>) -> Mark {
    Mark {
        state,
        at: "2026-01-01T00:00:00.000Z".to_string(),
        error: error.map(str::to_string),
    }
}

#[test]
fn server_app_188_what_is_known_gives_one_reason() {
    let asking = mark(MarkState::Asking, None);
    let failed = mark(MarkState::Failed, Some("no such item"));
    let ok = mark(MarkState::Ok, None);
    let exited = |mark| Known::Process {
        exited: Some("worker-listen"),
        mark,
    };
    let table = [
        (Known::Reading, Reason::Keychain, false),
        (Known::Refused("would ask"), Reason::Keychain, true),
        (Known::Unreadable("broken"), Reason::Credentials, false),
        (Known::Setup("no CLI"), Reason::Setup, false),
        (exited(Some(&asking)), Reason::Keychain, false),
        (exited(Some(&failed)), Reason::Credentials, false),
        (exited(Some(&ok)), Reason::Crash, false),
        (exited(None), Reason::Crash, false),
    ];

    for (known, reason, refused) in table {
        let stop = stop(known, "2026-01-01T00:00:00.000Z");
        assert_eq!((stop.reason, stop.refused), (reason, refused), "{known:?}");
        assert_eq!(stop.since, "2026-01-01T00:00:00.000Z");
    }
}
