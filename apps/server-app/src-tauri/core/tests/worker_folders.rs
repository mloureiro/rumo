mod common;

use common::worker::{Rig, STUB_RUMO};
use rumo_server_core::actions::Action;
use rumo_server_core::worker_folders::{
    AddPlan, Folder, FolderList, FolderOutcome, FolderOutcomeKind, FoldersView, RemoveError,
    RemovePlan, WorkerFolders, is_listed, parse_list, plan_add, plan_remove, remove_confirmation,
};
use serde_json::json;

fn rig(conf: &str) -> (Rig, WorkerFolders) {
    let rig = Rig::with_cli(STUB_RUMO, conf, Vec::new());
    let folders = WorkerFolders::new(rig.setup.clone());
    (rig, folders)
}

fn folder(id: &str, path: &str) -> Folder {
    Folder {
        id: id.to_string(),
        path: path.to_string(),
        repo: None,
    }
}

#[test]
fn parse_list_reads_the_cli_document_and_refuses_anything_else_without_panicking() {
    let parsed = parse_list(
        r#"{"configured":true,"directories":[{"id":"a","path":"/work/a","repo":"o/a"},{"id":"b","path":"/work/b","repo":null}]}"#,
    )
    .unwrap();
    assert_eq!(
        parsed.directories,
        [
            Folder {
                id: "a".to_string(),
                path: "/work/a".to_string(),
                repo: Some("o/a".to_string())
            },
            folder("b", "/work/b")
        ]
    );
    let unconfigured = parse_list("{\"configured\":false,\"directories\":[]}\n").unwrap();
    assert!(!unconfigured.configured && unconfigured.directories.is_empty());
    for stdout in [
        "",
        "not json",
        "[]",
        r#"{"configured":true}"#,
        "{\"directories\":3}",
    ] {
        assert!(parse_list(stdout).is_err(), "{stdout:?}");
    }
}

#[test]
fn is_listed_ignores_a_trailing_slash_and_not_a_sibling_prefix() {
    let listed = [folder("a", "/a/b")];
    assert!(is_listed(&listed, "/a/b"));
    assert!(is_listed(&listed, "/a/b/"));
    assert!(!is_listed(&listed, "/a/bc"));
    assert!(!is_listed(&listed, "/a"));
}

#[test]
fn list_runs_dirs_list_json_and_a_cli_failure_carries_its_reason() {
    let (bed, folders) =
        rig(r#"LIST='{"configured":true,"directories":[{"id":"x","path":"/w/x","repo":null}]}'"#);
    let list: FolderList = folders.list().unwrap();
    assert_eq!(list.directories, [folder("x", "/w/x")]);
    assert_eq!(bed.argv(), ["[dirs][list][--json]"]);

    let (_rig, folders) = rig("LIST=''\nLIST_EXIT=3");
    assert_eq!(folders.list().unwrap_err(), "the CLI exited with 3");
}

#[test]
fn add_and_remove_put_double_dash_before_the_path_so_a_dash_name_is_never_an_option() {
    let (rig, folders) = rig("");
    folders.add("/work/-rf").unwrap();
    folders.remove("/work/-rf").unwrap();
    assert_eq!(
        rig.argv(),
        ["[dirs][add][--][/work/-rf]", "[dirs][rm][--][/work/-rf]"]
    );
}

#[test]
fn a_relative_path_is_refused_before_any_process_starts() {
    let (rig, folders) = rig("");
    assert_eq!(
        folders.add("work/a").unwrap_err(),
        "the folder path must be absolute"
    );
    assert_eq!(
        folders.remove("../a").unwrap_err(),
        RemoveError::Failed("the folder path must be absolute".to_string())
    );
    assert!(rig.argv().is_empty());
}

#[test]
fn server_app_108_remove_maps_exit_4_to_in_use_and_any_other_failure_to_its_reason() {
    let (_rig, folders) = rig("RM_EXIT=4\nRM_ERROR='3 open tasks use it'");
    assert_eq!(
        folders.remove("/w/a").unwrap_err(),
        RemoveError::InUse("3 open tasks use it".to_string())
    );
    let (_rig, folders) = rig("RM_EXIT=2\nRM_ERROR='no such directory'");
    assert_eq!(
        folders.remove("/w/a").unwrap_err(),
        RemoveError::Failed("no such directory".to_string())
    );
    let (_rig, folders) = rig("ADD_EXIT=1\nADD_ERROR='the board refused'");
    assert_eq!(folders.add("/w/a").unwrap_err(), "the board refused");
}

#[test]
fn server_app_108_remove_confirmation_holds_the_path_on_its_own_line_then_the_sentence() {
    let asked = remove_confirmation("/w/a");
    assert_eq!(asked.message, "Remove this folder?");
    assert_eq!(
        asked.detail,
        "/w/a\n\nThe worker stops taking tasks there. The folder and its files stay on this Mac."
    );
    assert_eq!(asked.confirm, "Remove");
}

#[test]
fn replies_become_one_outcome_each_and_the_view_reads_a_failed_list_as_no_folders() {
    let ok = json!({ "ok": true });
    let refused = json!({ "ok": false, "refusal": "in-use", "message": "x" });
    let failed = json!({ "ok": false, "message": "boom" });
    let kinds = [
        FolderOutcome::of_add("/p", &ok).kind,
        FolderOutcome::of_add("/p", &failed).kind,
        FolderOutcome::of_remove("/p", &ok).kind,
        FolderOutcome::of_remove("/p", &refused).kind,
        FolderOutcome::of_remove("/p", &failed).kind,
    ];
    assert_eq!(
        kinds,
        [
            FolderOutcomeKind::Added,
            FolderOutcomeKind::AddFailed,
            FolderOutcomeKind::Removed,
            FolderOutcomeKind::InUse,
            FolderOutcomeKind::RemoveFailed,
        ]
    );
    assert_eq!(
        FolderOutcome::of_add("/p", &failed).reason.as_deref(),
        Some("boom")
    );

    let view = FoldersView::of(true, Err("unreadable".to_string()), None);
    assert_eq!(
        serde_json::to_value(view).unwrap(),
        json!({ "connected": true, "folders": null, "readFailure": "unreadable", "outcome": null })
    );
}

#[test]
fn server_app_109_the_headless_runner_does_not_accept_the_folder_actions() {
    for line in ["add-folder /x", "remove-folder /x"] {
        let refused = Action::parse(line).unwrap_err();
        assert_eq!(refused["type"], "error", "{line}");
        assert!(
            refused["message"]
                .as_str()
                .unwrap()
                .starts_with("unknown action"),
            "{line}"
        );
    }
}

#[test]
fn server_app_107_an_add_plan_runs_the_cli_only_for_a_picked_path_that_is_not_listed() {
    let listed = [folder("a", "/a/b")];
    let none: Option<&[Folder]> = None;
    let cases = [
        (None, Some(&listed[..]), AddPlan::Cancelled),
        (Some("/a/b"), Some(&listed[..]), AddPlan::AlreadyListed),
        (Some("/a/b/"), Some(&listed[..]), AddPlan::AlreadyListed),
        (Some("/a/c"), Some(&listed[..]), AddPlan::Run),
        (Some("/a/b"), Some(&[][..]), AddPlan::Run),
        (Some("/a/b"), none, AddPlan::Run),
    ];
    for (picked, list, expected) in cases {
        assert_eq!(plan_add(picked, list), expected, "{picked:?} {list:?}");
    }
}

#[test]
fn server_app_109_a_remove_plan_asks_only_for_a_path_that_is_listed() {
    let listed = [folder("a", "/a/b")];
    let none: Option<&[Folder]> = None;
    let cases = [
        ("/a/b", Some(&listed[..]), RemovePlan::Confirm),
        ("/a/b/", Some(&listed[..]), RemovePlan::Confirm),
        ("/a/c", Some(&listed[..]), RemovePlan::NotListed),
        ("/a/b", Some(&[][..]), RemovePlan::NotListed),
        ("/a/b", none, RemovePlan::NotListed),
    ];
    for (path, list, expected) in cases {
        assert_eq!(plan_remove(path, list), expected, "{path} {list:?}");
    }
}
