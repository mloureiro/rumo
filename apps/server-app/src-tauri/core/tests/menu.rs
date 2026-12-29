mod common;

use std::fs;
use std::time::{Duration, SystemTime};

use rumo_server_core::activity::Busy;
use rumo_server_core::backup_desk::BackupView;
use rumo_server_core::control::Load;
use rumo_server_core::menu::{
    Failure, Inputs, ItemId, Menu, TITLE, confirmation, status_word, worker_failure,
};
use rumo_server_core::status::{GaveUp, Row, RowState, Status};
use rumo_server_core::timestamp;
use rumo_server_core::versions::Versions;
use rumo_server_core::worker::NOT_CONNECTED;
use rumo_server_core::worker_stop::{Reason, Stop};

fn status(api: Row, worker: Row) -> Status {
    Status {
        api,
        worker,
        gave_up: GaveUp::default(),
        blocked: None,
        worker_up: false,
        worker_stop: None,
        pair_unknown: false,
    }
}

fn running() -> Status {
    status(
        Row::new(RowState::Running, "Running"),
        Row::new(RowState::Running, "ok"),
    )
}

fn unconnected() -> Status {
    status(
        Row::new(RowState::Running, "Running"),
        Row::new(RowState::Off, NOT_CONNECTED),
    )
}

fn now() -> SystemTime {
    timestamp::parse("2026-12-07T12:00:00.000Z").unwrap()
}

fn versions() -> Versions {
    Versions {
        app: "1.2.3".to_string(),
        api: "4.5.6".to_string(),
        cli: "7.8.9".to_string(),
    }
}

fn build(status: &Status, request_signature: bool, busy: &[Busy]) -> Menu {
    build_remote(status, request_signature, false, busy)
}

fn build_remote(status: &Status, request_signature: bool, remote: bool, busy: &[Busy]) -> Menu {
    Menu::build(&Inputs {
        status,
        backup: &BackupView::default(),
        versions: &versions(),
        request_signature,
        remote,
        busy,
        failure: None,
        load: None,
        now: now(),
    })
}

fn with_failure(item: ItemId, reason: &str) -> Menu {
    Menu::build(&Inputs {
        status: &running(),
        backup: &BackupView::default(),
        versions: &versions(),
        request_signature: true,
        remote: false,
        busy: &[],
        failure: Some(&Failure {
            item,
            reason: reason.to_string(),
        }),
        load: None,
        now: now(),
    })
}

fn enabled(menu: &Menu) -> Vec<ItemId> {
    menu.items
        .iter()
        .filter(|item| item.enabled)
        .map(|item| item.id)
        .collect()
}

#[test]
fn server_app_011_the_items_follow_the_grouped_layout_and_the_failure_row_is_absent_without_one() {
    let menu = build(&running(), true, &[]);
    let ids: Vec<ItemId> = menu.items.iter().map(|item| item.id).collect();
    assert_eq!(
        ids,
        [
            ItemId::ApiStatus,
            ItemId::WorkerStatus,
            ItemId::LastBackup,
            ItemId::OpenBoard,
            ItemId::ConnectWorker,
            ItemId::Folders,
            ItemId::PairDevice,
            ItemId::RestartWorker,
            ItemId::CheckWorker,
            ItemId::DisconnectWorker,
            ItemId::RestartServer,
            ItemId::BackUpNow,
            ItemId::OpenLogs,
            ItemId::OpenSettings,
            ItemId::SetUp,
            ItemId::Versions,
            ItemId::Quit,
        ]
    );
    let labels: Vec<&str> = menu
        .items
        .iter()
        .filter(|item| {
            !matches!(
                item.id,
                ItemId::ApiStatus | ItemId::WorkerStatus | ItemId::LastBackup | ItemId::Versions
            )
        })
        .map(|item| item.label.as_str())
        .collect();
    assert_eq!(
        labels,
        [
            "Open board",
            "Connect worker\u{2026}",
            "Folders\u{2026}",
            "Pair a device\u{2026}",
            "Restart worker",
            "Check worker",
            "Disconnect worker\u{2026}",
            "Restart server",
            "Back up now",
            "Open logs folder",
            "Open settings file",
            "Set up\u{2026}",
            "Quit",
        ]
    );
    assert_eq!(
        menu.to_json()["layout"],
        serde_json::json!([
            "api-status",
            "worker-status",
            "last-backup",
            "separator",
            "open-board",
            "connect-worker",
            "folders",
            "pair-device",
            "separator",
            {"submenu": "Worker", "items": ["restart-worker", "check-worker", "separator", "disconnect-worker"]},
            {"submenu": "Maintenance", "items": ["restart-server", "back-up-now", "separator", "open-logs", "open-settings"]},
            "separator",
            "set-up",
            "separator",
            "versions",
            "quit",
        ])
    );
}

#[test]
fn server_app_011_a_worker_row_that_is_off_reads_not_connected_whatever_its_text() {
    for text in [NOT_CONNECTED, "Not set up"] {
        let off = status(
            Row::new(RowState::Running, "Running"),
            Row::new(RowState::Off, text),
        );
        assert_eq!(
            build(&off, false, &[]).item(ItemId::WorkerStatus).label,
            "Worker: Not connected",
            "{text}"
        );
    }
}

#[test]
fn server_app_011_a_status_word_is_running_not_connected_or_the_row_text_in_sentence_case() {
    let word = |state, text| status_word(&Row::new(state, text));
    assert_eq!(word(RowState::Running, "ok"), "Running");
    assert_eq!(word(RowState::Running, "Running"), "Running");
    assert_eq!(word(RowState::Off, NOT_CONNECTED), "Not connected");
    assert_eq!(
        word(RowState::Failed, "refused \u{2014} wrong token"),
        "Refused \u{2014} wrong token"
    );
    assert_eq!(
        word(RowState::GaveUp, "gave up after 3 crashes"),
        "Gave up after 3 crashes"
    );
    assert_eq!(word(RowState::Starting, "\u{e9}tat"), "\u{c9}tat");
    assert_eq!(word(RowState::Failed, "\u{df}x"), "SSx");
    assert_eq!(word(RowState::Failed, ""), "");
}

#[test]
fn server_app_097_worker_failure_is_the_status_word_only_while_the_worker_row_is_failing() {
    let with = |state, text| {
        status(
            Row::new(RowState::Failed, "Blocked: the port is taken"),
            Row::new(state, text),
        )
    };
    for state in [
        RowState::Off,
        RowState::Running,
        RowState::Starting,
        RowState::Restarting,
        RowState::Stopping,
        RowState::Stopped,
    ] {
        assert_eq!(worker_failure(&with(state, "x")), None, "{state:?}");
    }
    assert_eq!(
        worker_failure(&with(RowState::Failed, "refused \u{2014} wrong token")),
        Some("Refused \u{2014} wrong token".to_string())
    );
    assert_eq!(
        worker_failure(&with(RowState::GaveUp, "gave up after 3 crashes")),
        Some("Gave up after 3 crashes".to_string())
    );
}

#[test]
fn server_app_100_only_disconnect_worker_asks_for_a_confirmation_with_its_text() {
    let asked = confirmation(ItemId::DisconnectWorker).unwrap();
    assert_eq!(asked.message, "Disconnect the worker?");
    assert_eq!(
        asked.detail,
        "This Mac stops taking tasks. To connect it again, reissue its machine token from Settings, Machines on the board."
    );
    assert_eq!(asked.confirm, "Disconnect");
    for id in [
        ItemId::OpenBoard,
        ItemId::ApiStatus,
        ItemId::WorkerStatus,
        ItemId::LastBackup,
        ItemId::LastFailure,
        ItemId::Versions,
        ItemId::RestartServer,
        ItemId::BackUpNow,
        ItemId::RestartWorker,
        ItemId::CheckWorker,
        ItemId::OpenLogs,
        ItemId::OpenSettings,
        ItemId::ConnectWorker,
        ItemId::Folders,
        ItemId::PairDevice,
        ItemId::SetUp,
        ItemId::Quit,
    ] {
        assert_eq!(confirmation(id), None, "{id:?}");
    }
    assert_eq!(
        with_failure(ItemId::DisconnectWorker, "the keychain is locked")
            .item(ItemId::LastFailure)
            .label,
        "Disconnect worker failed: the keychain is locked"
    );
}

#[test]
fn server_app_102_the_last_backup_reads_as_an_age_rounded_half_up_like_the_board() {
    let backup_at = |ago: Duration| {
        let stamp = timestamp::format(now() - ago);
        Menu::build(&Inputs {
            status: &running(),
            backup: &BackupView {
                last_backup: Some(stamp),
                ..BackupView::default()
            },
            versions: &versions(),
            request_signature: false,
            remote: false,
            busy: &[],
            failure: None,
            load: None,
            now: now(),
        })
        .item(ItemId::LastBackup)
        .label
        .clone()
    };
    let seconds = Duration::from_secs;
    for (ago, label) in [
        (seconds(0), "just now"),
        (seconds(59), "just now"),
        (seconds(60), "1 min ago"),
        (seconds(89), "1 min ago"),
        (seconds(90), "2 min ago"),
        (seconds(59 * 60), "59 min ago"),
        (seconds(3600), "1 h ago"),
        (seconds(5 * 3600 + 29 * 60), "5 h ago"),
        (seconds(5 * 3600 + 30 * 60), "6 h ago"),
        (seconds(24 * 3600), "1 d ago"),
        (seconds(3 * 24 * 3600 + 11 * 3600), "3 d ago"),
    ] {
        assert_eq!(backup_at(ago), format!("Last backup: {label}"), "{ago:?}");
    }
}

#[test]
fn server_app_102_a_backup_stamp_in_the_future_reads_just_now() {
    let menu = Menu::build(&Inputs {
        status: &running(),
        backup: &BackupView {
            last_backup: Some(timestamp::format(now() + Duration::from_secs(3600))),
            ..BackupView::default()
        },
        versions: &versions(),
        request_signature: false,
        remote: false,
        busy: &[],
        failure: None,
        load: None,
        now: now(),
    });
    assert_eq!(menu.item(ItemId::LastBackup).label, "Last backup: just now");
}

#[test]
fn server_app_102_a_backup_stamp_that_does_not_parse_keeps_the_absolute_form_or_reads_never() {
    let label = |stamp: &str| {
        Menu::build(&Inputs {
            status: &running(),
            backup: &BackupView {
                last_backup: Some(stamp.to_string()),
                ..BackupView::default()
            },
            versions: &versions(),
            request_signature: false,
            remote: false,
            busy: &[],
            failure: None,
            load: None,
            now: now(),
        })
        .item(ItemId::LastBackup)
        .label
        .clone()
    };
    assert_eq!(
        label("2026-11-26 09:41:12 local"),
        "Last backup: 2026-11-26 09:41 UTC"
    );
    assert_eq!(label("yesterday"), "Last backup: never");
    assert_eq!(
        label("\u{e9}\u{e9}\u{e9}\u{e9}\u{e9}\u{e9}\u{e9}\u{e9}\u{e9}"),
        "Last backup: never"
    );
    assert_eq!(label("2026-11-26\u{e9}09:41"), "Last backup: never");
}

#[test]
fn server_app_012_open_board_connect_and_backup_follow_the_api_and_worker_items_follow_the_enrolment()
 {
    let api_down = status(
        Row::new(RowState::Starting, "Starting"),
        Row::new(RowState::Off, NOT_CONNECTED),
    );
    assert_eq!(
        enabled(&build(&api_down, true, &[])),
        [
            ItemId::RestartServer,
            ItemId::OpenLogs,
            ItemId::OpenSettings,
            ItemId::SetUp,
            ItemId::Quit
        ]
    );

    assert_eq!(
        enabled(&build(&unconnected(), true, &[])),
        [
            ItemId::OpenBoard,
            ItemId::ConnectWorker,
            ItemId::PairDevice,
            ItemId::RestartServer,
            ItemId::BackUpNow,
            ItemId::OpenLogs,
            ItemId::OpenSettings,
            ItemId::SetUp,
            ItemId::Quit
        ]
    );

    assert_eq!(
        enabled(&build(&running(), true, &[])),
        [
            ItemId::OpenBoard,
            ItemId::ConnectWorker,
            ItemId::Folders,
            ItemId::PairDevice,
            ItemId::RestartWorker,
            ItemId::CheckWorker,
            ItemId::DisconnectWorker,
            ItemId::RestartServer,
            ItemId::BackUpNow,
            ItemId::OpenLogs,
            ItemId::OpenSettings,
            ItemId::SetUp,
            ItemId::Quit
        ]
    );

    let connected_api_down = status(
        Row::new(RowState::Failed, "Blocked: no space"),
        Row::new(RowState::Starting, "Starting"),
    );
    assert_eq!(
        enabled(&build(&connected_api_down, true, &[])),
        [
            ItemId::Folders,
            ItemId::RestartWorker,
            ItemId::CheckWorker,
            ItemId::DisconnectWorker,
            ItemId::RestartServer,
            ItemId::OpenLogs,
            ItemId::OpenSettings,
            ItemId::SetUp,
            ItemId::Quit
        ]
    );
}

#[test]
fn server_app_106_folders_is_enabled_only_while_the_worker_is_connected_and_idle() {
    let folders_enabled = |menu: &Menu| enabled(menu).contains(&ItemId::Folders);
    assert_eq!(
        build(&running(), true, &[]).item(ItemId::Folders).label,
        "Folders\u{2026}"
    );
    assert!(folders_enabled(&build(&running(), true, &[])));
    assert!(!folders_enabled(&build(&unconnected(), true, &[])));
    assert!(!folders_enabled(&build(
        &running(),
        true,
        &[Busy::Recovery]
    )));
}

#[test]
fn server_app_013_every_busy_kind_leaves_only_open_board_connect_set_up_and_quit_enabled() {
    for busy in [Busy::Enrolment, Busy::Backup, Busy::Recovery, Busy::Quit] {
        let menu = build(&running(), true, &[busy]);
        assert_eq!(
            enabled(&menu),
            [
                ItemId::OpenBoard,
                ItemId::ConnectWorker,
                ItemId::SetUp,
                ItemId::Quit
            ],
            "{busy:?}"
        );
        assert_eq!(menu.busy, [busy]);
    }
}

#[test]
fn server_app_013_the_busy_lock_does_not_enable_what_the_api_state_disables() {
    let api_down = status(
        Row::new(RowState::Restarting, "Restarting in 1 s"),
        Row::new(RowState::Off, NOT_CONNECTED),
    );
    assert_eq!(
        enabled(&build(&api_down, true, &[Busy::Recovery])),
        [ItemId::SetUp, ItemId::Quit]
    );
}

#[test]
fn server_app_090_pairing_is_off_while_remote_access_is_on() {
    let menu = build_remote(&running(), true, true, &[]);
    assert!(!menu.item(ItemId::PairDevice).enabled);
    assert_eq!(menu.item(ItemId::PairDevice).label, "Pair a device\u{2026}");
    assert!(
        build_remote(&running(), true, false, &[])
            .item(ItemId::PairDevice)
            .enabled
    );
}

#[test]
fn server_app_089_set_up_stays_enabled_whatever_the_api_and_the_busy_lock() {
    let api_down = status(
        Row::new(RowState::Failed, "Blocked: no space"),
        Row::new(RowState::Off, NOT_CONNECTED),
    );
    for menu in [
        build(&api_down, false, &[]),
        build(&running(), false, &[Busy::Backup]),
        build_remote(&running(), true, true, &[]),
    ] {
        let item = menu.item(ItemId::SetUp);
        assert!(item.enabled);
        assert_eq!(item.label, "Set up\u{2026}");
        assert_eq!(item.id.key(), "set-up");
    }
}

#[test]
fn server_app_090_pairing_needs_the_api_and_the_request_signature() {
    let pair = |status: &Status, signature: bool| {
        build(status, signature, &[])
            .item(ItemId::PairDevice)
            .enabled
    };
    assert!(pair(&running(), true));
    assert!(!pair(&running(), false));
    assert!(!pair(
        &status(
            Row::new(RowState::Starting, "Starting"),
            Row::new(RowState::Off, NOT_CONNECTED)
        ),
        true
    ));
}

#[test]
fn server_app_015_the_first_failing_row_sets_attention_and_the_tooltip_and_recovery_clears_them() {
    let healthy = build(&running(), false, &[]);
    assert!(!healthy.attention);
    assert_eq!(healthy.tooltip, TITLE);
    assert_eq!(healthy.to_json()["attention"], false);

    let both = status(
        Row::new(RowState::Failed, "Blocked: the backup folder is full"),
        Row::new(RowState::Failed, "error \u{2014} the tick failed"),
    );
    let failing = build(&both, false, &[]);
    assert!(failing.attention);
    assert_eq!(failing.tooltip, "Blocked: the backup folder is full");
    assert_eq!(failing.to_json()["attention"], true);

    let worker_only = status(
        Row::new(RowState::Running, "Running"),
        Row::new(RowState::Failed, "refused \u{2014} wrong token"),
    );
    assert_eq!(
        build(&worker_only, false, &[]).tooltip,
        "Refused \u{2014} wrong token"
    );

    let gave_up = status(
        Row::new(RowState::GaveUp, "Gave up after 3 restarts"),
        Row::new(RowState::Off, NOT_CONNECTED),
    );
    assert!(build(&gave_up, false, &[]).attention);

    let recovered = build(&running(), false, &[]);
    assert!(!recovered.attention);
    assert_eq!(recovered.tooltip, TITLE);
}

#[test]
fn server_app_015_rows_that_are_still_coming_up_or_off_do_not_count_as_failing() {
    for state in [
        RowState::Off,
        RowState::Starting,
        RowState::Restarting,
        RowState::Stopping,
        RowState::Stopped,
    ] {
        let calm = status(
            Row::new(state, "calm"),
            Row::new(RowState::Off, NOT_CONNECTED),
        );
        assert!(!build(&calm, false, &[]).attention, "{state:?}");
    }
}

#[test]
fn server_app_189_a_stopped_worker_has_its_row_the_alert_icon_and_restart_worker() {
    let mut stopped = status(
        Row::new(RowState::Running, "Running"),
        Row::new(RowState::Failed, Reason::Keychain.row_text()),
    );
    stopped.pair_unknown = true;
    stopped.worker_stop = Some(Stop {
        reason: Reason::Keychain,
        refused: false,
        detail: String::new(),
        since: "2026-12-07T11:59:00.000Z".to_string(),
    });

    let menu = build(&stopped, false, &[]);

    let text = "Stopped \u{2014} waiting for Keychain access";
    assert_eq!(
        menu.item(ItemId::WorkerStatus).label,
        format!("Worker: {text}")
    );
    assert!(menu.attention);
    assert_eq!(menu.tooltip, text);
    assert!(menu.item(ItemId::RestartWorker).enabled);
}

#[test]
fn server_app_016_the_version_line_names_the_three_parts() {
    let menu = build(&running(), false, &[]);
    let line = menu.item(ItemId::Versions);
    assert_eq!(
        line.label,
        "server app 1.2.3 \u{b7} API 4.5.6 \u{b7} CLI 7.8.9"
    );
    assert!(!line.enabled);
}

#[test]
fn server_app_016_an_unreadable_part_reads_unknown() {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir_all(dir.path().join("api")).unwrap();
    fs::create_dir_all(dir.path().join("cli")).unwrap();
    fs::write(dir.path().join("api/version"), "2.0.1\n").unwrap();
    fs::write(
        dir.path().join("cli/version"),
        "not a version\nsecond line\n",
    )
    .unwrap();

    let read = Versions::read(dir.path());
    assert_eq!(read.api, "2.0.1");
    assert_eq!(read.cli, "unknown");
    assert!(read.line().ends_with("API 2.0.1 \u{b7} CLI unknown"));

    let empty = tempfile::tempdir().unwrap();
    let nothing = Versions::read(empty.path());
    assert_eq!(
        (nothing.api.as_str(), nothing.cli.as_str()),
        ("unknown", "unknown")
    );
    assert!(!nothing.app.is_empty());
}

#[test]
fn server_app_011_the_status_rows_and_the_last_backup_row_read_from_the_state() {
    let menu = build(&unconnected(), false, &[]);
    assert_eq!(menu.item(ItemId::ApiStatus).label, "API: Running");
    assert_eq!(
        menu.item(ItemId::WorkerStatus).label,
        "Worker: Not connected"
    );
    assert_eq!(menu.item(ItemId::LastBackup).label, "Last backup: never");

    let with_backup = |backup: BackupView| {
        Menu::build(&Inputs {
            status: &running(),
            backup: &backup,
            versions: &versions(),
            request_signature: false,
            remote: false,
            busy: &[],
            failure: None,
            load: None,
            now: now(),
        })
    };
    assert_eq!(
        with_backup(BackupView {
            last_backup: Some("2026-11-26T09:41:12.123Z".to_string()),
            ..BackupView::default()
        })
        .item(ItemId::LastBackup)
        .label,
        "Last backup: 11 d ago"
    );
    assert_eq!(
        with_backup(BackupView {
            in_progress: true,
            ..BackupView::default()
        })
        .item(ItemId::LastBackup)
        .label,
        "Last backup: backing up\u{2026}"
    );
    assert_eq!(
        with_backup(BackupView {
            last_error: Some("the disk is full".to_string()),
            ..BackupView::default()
        })
        .item(ItemId::LastBackup)
        .label,
        "Last backup failed: the disk is full"
    );
    assert_eq!(
        build(&running(), false, &[])
            .item(ItemId::WorkerStatus)
            .label,
        "Worker: Running"
    );
}

#[test]
fn server_app_095_a_kept_failure_adds_the_row_after_last_backup_and_raises_attention() {
    let menu = with_failure(ItemId::BackUpNow, "the API is not running");
    let ids: Vec<ItemId> = menu.items.iter().map(|item| item.id).collect();
    let at = ids.iter().position(|id| *id == ItemId::LastBackup).unwrap();
    assert_eq!(ids[at + 1], ItemId::LastFailure);
    let row = menu.item(ItemId::LastFailure);
    assert_eq!(row.label, "Back up now failed: the API is not running");
    assert!(!row.enabled);
    assert!(menu.attention);
    assert_eq!(menu.tooltip, TITLE);
    assert_eq!(menu.to_json()["layout"][3], "last-failure");

    assert_eq!(
        with_failure(ItemId::PairDevice, "no code")
            .item(ItemId::LastFailure)
            .label,
        "Pair a device failed: no code"
    );
    assert!(
        !build(&running(), true, &[])
            .items
            .iter()
            .any(|item| item.id == ItemId::LastFailure)
    );
}

#[test]
fn server_app_095_the_reason_is_its_first_line_cut_at_eighty_characters() {
    let reason = |text: &str| {
        let label = with_failure(ItemId::RestartServer, text)
            .item(ItemId::LastFailure)
            .label
            .clone();
        label
            .strip_prefix("Restart server failed: ")
            .unwrap()
            .to_string()
    };
    assert_eq!(reason("first\nsecond"), "first");
    assert_eq!(reason("\n  \nsecond"), "second");
    assert_eq!(reason(""), "no reason given");
    assert_eq!(reason(&"x".repeat(80)), "x".repeat(80));
    assert_eq!(
        reason(&"x".repeat(81)),
        format!("{}\u{2026}", "x".repeat(79))
    );
}

#[test]
fn server_app_096_attention_follows_a_failed_backup_alone_and_the_menu_carries_no_title_mark() {
    let backup = |last_error: Option<&str>| {
        Menu::build(&Inputs {
            status: &running(),
            backup: &BackupView {
                last_error: last_error.map(str::to_string),
                ..BackupView::default()
            },
            versions: &versions(),
            request_signature: false,
            remote: false,
            busy: &[],
            failure: None,
            load: None,
            now: now(),
        })
    };
    let failed = backup(Some("the disk is full"));
    assert!(failed.attention);
    assert_eq!(failed.tooltip, TITLE);
    assert!(!backup(None).attention);

    let json = failed.to_json();
    assert!(json.get("badge").is_none());
    assert!(json.get("title").is_none());
}

#[test]
fn server_app_110_the_api_row_carries_the_load_only_while_the_api_runs() {
    let load = |per_minute, last_answer_ms| {
        Some(Load {
            per_minute,
            last_answer_ms,
        })
    };
    let api = |state, text: &str| status(Row::new(state, text), Row::new(RowState::Off, "Off"));
    let up = api(RowState::Running, "Running");
    let starting = api(RowState::Starting, "Starting");
    let backing_up = BackupView {
        in_progress: true,
        ..BackupView::default()
    };
    let idle = BackupView::default();
    let cases = [
        (
            &up,
            &idle,
            load(42, Some(12)),
            "API: Running \u{b7} 42 requests/min \u{b7} last answer 12 ms",
        ),
        (
            &up,
            &idle,
            load(0, None),
            "API: Running \u{b7} 0 requests/min",
        ),
        (
            &up,
            &idle,
            load(1, Some(999)),
            "API: Running \u{b7} 1 request/min \u{b7} last answer 999 ms",
        ),
        (
            &up,
            &idle,
            load(999, Some(1_000)),
            "API: Running \u{b7} 999 requests/min \u{b7} last answer 1.0 s",
        ),
        (
            &up,
            &idle,
            load(17_752, Some(1_432)),
            "API: Running \u{b7} 17,752 requests/min \u{b7} last answer 1.4 s",
        ),
        (
            &up,
            &idle,
            load(1_000_000, None),
            "API: Running \u{b7} 1,000,000 requests/min",
        ),
        (&up, &idle, None, "API: Running"),
        (&up, &backing_up, load(42, Some(12)), "API: Running"),
        (&starting, &idle, load(42, Some(12)), "API: Starting"),
    ];
    for (status, backup, load, expected) in cases {
        let menu = Menu::build(&Inputs {
            status,
            backup,
            versions: &versions(),
            request_signature: true,
            remote: false,
            busy: &[],
            failure: None,
            load,
            now: now(),
        });
        assert_eq!(menu.item(ItemId::ApiStatus).label, expected);
        assert!(!menu.attention);
    }
}

#[test]
fn server_app_166_a_failed_update_has_its_row_although_no_item_starts_one() {
    let menu = with_failure(ItemId::Update, "not enough free disk");

    assert_eq!(
        menu.item(ItemId::LastFailure).label,
        "Update failed: not enough free disk"
    );
    assert!(menu.attention);
}
