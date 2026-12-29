use rumo_server_core::worker_stop::{Known, Mark, MarkState, Reason, stop};

fn mark(state: MarkState, error: Option<&str>) -> Mark {
    Mark {
        state,
        at: "2026-01-01T00:00:00.000Z".to_string(),
        error: error.map(str::to_string),
        refused: false,
    }
}

#[test]
fn server_app_188_what_is_known_gives_one_reason() {
    let asking = mark(MarkState::Asking, None);
    let failed = mark(MarkState::Failed, Some("no such item"));
    let ok = mark(MarkState::Ok, None);
    let refused = Mark {
        refused: true,
        ..mark(MarkState::Failed, Some("User canceled"))
    };
    let exited = |mark| Known::Process {
        exited: Some("worker-listen"),
        mark,
    };
    let table = [
        (Known::Reading, Reason::Keychain, false),
        (Known::Refused("would ask"), Reason::Keychain, true),
        (Known::Unreadable("broken"), Reason::Credentials, false),
        (Known::Setup("no CLI"), Reason::Setup, false),
        (exited(Some(&asking)), Reason::Keychain, true),
        (
            Known::Process {
                exited: None,
                mark: Some(&asking),
            },
            Reason::Keychain,
            false,
        ),
        (exited(Some(&refused)), Reason::Keychain, true),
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

#[test]
fn server_app_200_a_mark_an_earlier_version_wrote_still_reads() {
    let folder = tempfile::tempdir().unwrap();
    let file = folder.path().join("mark.json");
    std::fs::write(
        &file,
        r#"{"state":"failed","at":"2026-01-01T00:00:00.000Z","error":"no such item"}"#,
    )
    .unwrap();

    assert_eq!(
        Mark::read(&file),
        Some(mark(MarkState::Failed, Some("no such item")))
    );
}
