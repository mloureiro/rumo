use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use rumo_server_core::activity::{Activity, Busy};
use rumo_server_core::log_file::{AppLog, LogFile};

fn activity() -> (tempfile::TempDir, Activity, Arc<AtomicUsize>) {
    let dir = tempfile::tempdir().unwrap();
    let log = AppLog::new(LogFile::new(dir.path().join("app.log")));
    let changes = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&changes);
    let activity = Activity::new(
        log,
        Arc::new(move || {
            counted.fetch_add(1, Ordering::SeqCst);
        }),
    );
    (dir, activity, changes)
}

#[test]
fn server_app_013_a_recovery_or_a_backup_is_refused_while_anything_else_runs() {
    let (_dir, activity, _) = activity();
    let _enrolment = activity.begin(Busy::Enrolment).unwrap();

    assert_eq!(activity.begin(Busy::Recovery).err(), Some(Busy::Enrolment));
    assert_eq!(activity.begin(Busy::Backup).err(), Some(Busy::Enrolment));
    assert_eq!(activity.active(), [Busy::Enrolment]);
}

#[test]
fn server_app_013_an_enrolment_may_start_during_a_backup_but_not_during_a_recovery_or_quit() {
    let (_dir, activity, _) = activity();
    let backup = activity.begin(Busy::Backup).unwrap();
    let enrolment = activity.begin(Busy::Enrolment).unwrap();
    assert_eq!(activity.begin(Busy::Enrolment).err(), Some(Busy::Enrolment));
    drop(enrolment);
    drop(backup);

    let recovery = activity.begin(Busy::Recovery).unwrap();
    assert_eq!(activity.begin(Busy::Enrolment).err(), Some(Busy::Recovery));
    drop(recovery);

    activity.begin(Busy::Quit).unwrap().keep();
    assert_eq!(activity.begin(Busy::Enrolment).err(), Some(Busy::Quit));
}

#[test]
fn server_app_013_quit_is_never_refused_and_a_kept_ticket_holds_the_lock() {
    let (_dir, activity, _) = activity();
    let _backup = activity.begin(Busy::Backup).unwrap();
    activity.begin(Busy::Quit).unwrap().keep();

    assert_eq!(activity.active(), [Busy::Backup, Busy::Quit]);
}

#[test]
fn server_app_013_dropping_a_ticket_lifts_the_lock_and_reports_each_change() {
    let (_dir, activity, changes) = activity();
    let ticket = activity.begin(Busy::Recovery).unwrap();
    assert!(activity.is_busy());
    drop(ticket);

    assert!(!activity.is_busy());
    assert_eq!(changes.load(Ordering::SeqCst), 2);
}

#[test]
fn server_app_159_an_update_starts_only_alone_and_keeps_every_other_action_out() {
    let (_dir, activity, _) = activity();
    for other in [Busy::Enrolment, Busy::Backup, Busy::Recovery, Busy::Quit] {
        let held = activity.begin(other).unwrap();
        assert!(activity.begin(Busy::Update).is_err(), "{other:?}");
        drop(held);
    }

    let _update = activity.begin(Busy::Update).unwrap();

    for other in [Busy::Enrolment, Busy::Backup, Busy::Recovery] {
        assert!(activity.begin(other).is_err(), "{other:?}");
    }
    assert!(activity.begin(Busy::Quit).is_ok());
}

#[test]
fn server_app_174_an_open_dialog_keeps_an_update_out_and_no_other_action() {
    let (_dir, activity, _) = activity();
    let dialog = activity.begin(Busy::Dialog).unwrap();

    assert_eq!(activity.begin(Busy::Update).err(), Some(Busy::Dialog));
    assert!(!activity.is_busy());
    for other in [Busy::Enrolment, Busy::Backup, Busy::Recovery] {
        drop(activity.begin(other).unwrap());
    }
    drop(dialog);

    let update = activity.begin(Busy::Update).unwrap();
    assert_eq!(activity.begin(Busy::Dialog).err(), Some(Busy::Update));
    drop(update);
    activity.begin(Busy::Quit).unwrap().keep();
    assert_eq!(activity.begin(Busy::Dialog).err(), Some(Busy::Quit));
}
