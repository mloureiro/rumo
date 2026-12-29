use rumo_server_core::alerts::{Alert, TITLE, alert};
use rumo_server_core::status::{Row, RowState, Status};
use rumo_server_core::worker_stop::{Reason, Stop};

fn status(row: RowState, stop: Option<(Reason, bool)>) -> Status {
    let mut status = Status::initial();
    status.worker = Row::new(row, "");
    status.worker_stop = stop.map(|(reason, refused)| Stop {
        reason,
        refused,
        detail: "/var/ines/secret abm_Secret99".to_string(),
        since: "2026-12-29T12:48:02.000Z".to_string(),
    });
    status
}

fn starting() -> Status {
    status(RowState::Starting, None)
}

fn up() -> Status {
    status(RowState::Running, None)
}

fn quitting() -> Status {
    status(RowState::Stopping, None)
}

fn stopped(reason: Reason) -> Status {
    status(RowState::Failed, Some((reason, false)))
}

fn refused() -> Status {
    status(RowState::Failed, Some((Reason::Keychain, true)))
}

fn show(body: &str) -> Option<Alert> {
    Some(Alert::Show {
        title: TITLE,
        body: body.to_string(),
    })
}

const ASKING: &str =
    "macOS is asking for access to the Keychain. Choose Always Allow and the worker starts.";
const REFUSED: &str = "macOS refused access to the Keychain. Choose Restart worker in the menu to be asked again, then Always Allow.";
const FAILS: &str = "Its credentials command fails. Rumo Server keeps trying.";
const EXITS: &str = "It exits when it starts. Rumo Server keeps trying.";
const SETUP: &str = "It could not be set up. Rumo Server keeps trying.";

#[test]
fn server_app_190_one_notification_per_stop_another_for_a_new_text_and_none_once_it_ends() {
    let mut later = stopped(Reason::Crash);
    later.worker_stop.as_mut().unwrap().detail = "another exit".to_string();
    let withdraw = Some(Alert::Withdraw);
    let cases = [
        ("the app starts", None, starting(), withdraw.clone()),
        ("a normal start", Some(starting()), up(), None),
        (
            "stopped",
            Some(starting()),
            stopped(Reason::Keychain),
            show(ASKING),
        ),
        (
            "an open dialog is refused",
            Some(stopped(Reason::Keychain)),
            refused(),
            show(REFUSED),
        ),
        (
            "credentials",
            Some(refused()),
            stopped(Reason::Credentials),
            show(FAILS),
        ),
        (
            "crash",
            Some(starting()),
            stopped(Reason::Crash),
            show(EXITS),
        ),
        (
            "setup",
            Some(stopped(Reason::Crash)),
            stopped(Reason::Setup),
            show(SETUP),
        ),
        ("the same stop", Some(stopped(Reason::Crash)), later, None),
        (
            "up again",
            Some(stopped(Reason::Crash)),
            up(),
            withdraw.clone(),
        ),
        (
            "a quit while stopped",
            Some(stopped(Reason::Crash)),
            quitting(),
            withdraw,
        ),
        ("a quit", Some(up()), quitting(), None),
    ];
    for (name, last, next, expected) in cases {
        assert_eq!(alert(last.as_ref(), &next, 0), expected, "{name}");
    }
}

#[test]
fn server_app_190_the_body_ends_with_the_number_of_tasks_that_wait() {
    for (noted, end) in [(1, " 1 task waits for it."), (3, " 3 tasks wait for it.")] {
        let next = stopped(Reason::Crash);
        assert_eq!(
            alert(Some(&starting()), &next, noted),
            show(&format!("{EXITS}{end}"))
        );
    }
}
