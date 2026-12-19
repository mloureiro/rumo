use std::sync::{Arc, Mutex};

use super::{confirm, pick};
use rumo_server_core::actions::Action;
use rumo_server_core::console::Console;
use rumo_server_core::enrol::FormView;
use rumo_server_core::worker_folders::FoldersView;
use serde_json::{Value, json};
use tauri::{
    AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};

const CONNECT_LABEL: &str = "connect-worker";
const FOLDERS_LABEL: &str = "folders";
const PAIR_LABEL: &str = "pair-device";
const SETUP_LABEL: &str = "set-up";
const WRONG_WINDOW: &str = "this window cannot run that command";

#[cfg(any(target_os = "macos", test))]
fn any_window_open<'a>(labels: impl IntoIterator<Item = &'a str>, closing: Option<&str>) -> bool {
    labels.into_iter().any(|label| Some(label) != closing)
}

#[cfg(target_os = "macos")]
pub fn follow_windows(app: &AppHandle, closing: Option<&str>) {
    use tauri::ActivationPolicy;

    let windows = app.webview_windows();
    let open = any_window_open(windows.keys().map(String::as_str), closing);
    let policy = if open {
        ActivationPolicy::Regular
    } else {
        ActivationPolicy::Accessory
    };
    let _ = app.set_activation_policy(policy);
}

#[cfg(not(target_os = "macos"))]
pub fn follow_windows(_: &AppHandle, _: Option<&str>) {}

#[cfg(target_os = "macos")]
fn activate(app: &AppHandle) {
    let _ = app.run_on_main_thread(|| {
        use objc2::MainThreadMarker;
        use objc2_app_kit::NSApplication;

        if let Some(thread) = MainThreadMarker::new() {
            #[allow(deprecated)]
            NSApplication::sharedApplication(thread).activateIgnoringOtherApps(true);
        }
    });
}

#[cfg(not(target_os = "macos"))]
fn activate(_: &AppHandle) {}

#[derive(Default)]
pub struct PairShown(Mutex<Option<Value>>);

fn open(
    app: &AppHandle,
    label: &str,
    page: &str,
    title: &str,
    size: (f64, f64),
    resizable: bool,
) -> tauri::Result<Option<WebviewWindow>> {
    if let Some(existing) = app.get_webview_window(label) {
        existing.show()?;
        existing.set_focus()?;
        return Ok(None);
    }
    let mut builder = WebviewWindowBuilder::new(app, label, WebviewUrl::App(page.into()))
        .title(title)
        .inner_size(size.0, size.1)
        .resizable(resizable);
    if resizable {
        builder = builder.min_inner_size(size.0, size.1);
    }
    let window = builder
        .minimizable(false)
        .maximizable(false)
        .center()
        .focused(true)
        .build()?;
    follow_windows(app, None);
    activate(app);
    window.set_focus()?;
    let handle = app.clone();
    let label = label.to_string();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            follow_windows(&handle, Some(&label));
        }
    });
    Ok(Some(window))
}

fn only_from(window: &WebviewWindow, label: &str) -> Result<(), String> {
    if window.label() == label {
        Ok(())
    } else {
        Err(WRONG_WINDOW.to_string())
    }
}

pub fn show_connect(app: &AppHandle) {
    let Ok(Some(window)) = open(
        app,
        CONNECT_LABEL,
        "connect.html",
        "Connect worker",
        (460.0, 420.0),
        false,
    ) else {
        return;
    };
    if let Some(console) = app.try_state::<Arc<Console>>() {
        let console = Arc::clone(console.inner());
        window.on_window_event(move |event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if console.form_can_close() {
                    console.form_reset();
                } else {
                    api.prevent_close();
                }
            }
        });
    }
}

pub fn show_reply(app: &AppHandle, reply: &Value) {
    let shown = reply["type"] == "pair-code" || reply["action"] == "pair-device";
    if !shown {
        return;
    }
    if let Some(state) = app.try_state::<PairShown>() {
        *state.0.lock().unwrap() = Some(reply.clone());
    }
    if let Some(existing) = app.get_webview_window(PAIR_LABEL) {
        let _ = existing.reload();
    }
    let _ = open(
        app,
        PAIR_LABEL,
        "pair.html",
        "Pair a device",
        (420.0, 330.0),
        false,
    );
}

#[tauri::command]
pub fn enrol_state(
    window: WebviewWindow,
    console: State<Arc<Console>>,
) -> Result<FormView, String> {
    only_from(&window, CONNECT_LABEL)?;
    Ok(console.form_view())
}

#[tauri::command]
pub fn enrol_set(
    window: WebviewWindow,
    console: State<Arc<Console>>,
    field: String,
    value: String,
) -> Result<FormView, String> {
    only_from(&window, CONNECT_LABEL)?;
    Ok(console.form_set(&field, &value))
}

#[tauri::command]
pub fn enrol_connect(
    window: WebviewWindow,
    console: State<Arc<Console>>,
) -> Result<FormView, String> {
    only_from(&window, CONNECT_LABEL)?;
    Ok(console.form_submit())
}

#[tauri::command]
pub fn pair_state(window: WebviewWindow, shown: State<PairShown>) -> Result<Value, String> {
    only_from(&window, PAIR_LABEL)?;
    Ok(shown
        .0
        .lock()
        .unwrap()
        .take()
        .unwrap_or_else(|| json!({ "ok": false, "message": "no pairing code was requested" })))
}

#[tauri::command]
pub fn close_self(window: WebviewWindow) {
    let _ = window.close();
}

pub fn show_setup(app: &AppHandle) {
    let _ = open(
        app,
        SETUP_LABEL,
        "setup.html",
        "Set up",
        (620.0, 720.0),
        true,
    );
}

fn setup_view(console: &Console, extra: Value) -> Result<Value, String> {
    let mut status = serde_json::to_value(console.setup_status()?).map_err(|e| e.to_string())?;
    if let Some(status) = status.as_object_mut() {
        status.insert("workerFailure".to_string(), json!(console.worker_failure()));
    }
    let mut view = json!({ "status": status });
    if let (Some(view), Value::Object(extra)) = (view.as_object_mut(), extra) {
        view.extend(extra);
    }
    Ok(view)
}

fn restart(console: &Arc<Console>) -> Value {
    console
        .dispatch(Action::RestartServer)
        .unwrap_or_else(|| json!({ "ok": true }))
}

pub fn show_folders(app: &AppHandle) {
    let _ = open(
        app,
        FOLDERS_LABEL,
        "folders.html",
        "Folders",
        (560.0, 460.0),
        true,
    );
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn folders_state(
    window: WebviewWindow,
    console: State<'_, Arc<Console>>,
) -> Result<FoldersView, String> {
    only_from(&window, FOLDERS_LABEL)?;
    let console = Arc::clone(console.inner());
    blocking(move || console.folders_view()).await
}

#[tauri::command]
pub async fn folders_add(
    app: AppHandle,
    window: WebviewWindow,
    console: State<'_, Arc<Console>>,
) -> Result<FoldersView, String> {
    only_from(&window, FOLDERS_LABEL)?;
    let console = Arc::clone(console.inner());
    blocking(move || console.folders_add(pick::folder(&app))).await
}

#[tauri::command]
pub async fn folders_remove(
    app: AppHandle,
    window: WebviewWindow,
    console: State<'_, Arc<Console>>,
    path: String,
) -> Result<FoldersView, String> {
    only_from(&window, FOLDERS_LABEL)?;
    let console = Arc::clone(console.inner());
    blocking(move || console.folders_remove(&path, |confirmation| confirm::ask(&app, confirmation)))
        .await
}

#[tauri::command]
pub fn setup_state(window: WebviewWindow, console: State<Arc<Console>>) -> Result<Value, String> {
    only_from(&window, SETUP_LABEL)?;
    setup_view(&console, json!({}))
}

#[tauri::command]
pub fn setup_remote(
    window: WebviewWindow,
    console: State<Arc<Console>>,
    public_url: Option<String>,
) -> Result<Value, String> {
    only_from(&window, SETUP_LABEL)?;
    match public_url {
        Some(public_url) => console.setup().remote_on(&public_url)?,
        None => console.setup().remote_off()?,
    };
    let restarted = restart(&console);
    setup_view(&console, json!({ "restart": restarted }))
}

#[tauri::command]
pub fn setup_first_passkey(
    window: WebviewWindow,
    console: State<Arc<Console>>,
) -> Result<Value, String> {
    only_from(&window, SETUP_LABEL)?;
    let opened = console.setup().first_passkey_open()?;
    let restarted = restart(&console);
    let browser = console.open_in_browser(&opened.sign_up_url).err();
    setup_view(
        &console,
        json!({
            "restart": restarted,
            "signUpUrl": opened.sign_up_url,
            "userName": opened.user_name,
            "token": opened.token,
            "browserFailure": browser,
        }),
    )
}

#[tauri::command]
pub fn setup_first_passkey_done(
    window: WebviewWindow,
    console: State<Arc<Console>>,
) -> Result<Value, String> {
    only_from(&window, SETUP_LABEL)?;
    console.setup().first_passkey_done()?;
    let restarted = restart(&console);
    setup_view(&console, json!({ "restart": restarted }))
}

#[tauri::command]
pub fn setup_open_board(window: WebviewWindow, console: State<Arc<Console>>) -> Result<(), String> {
    only_from(&window, SETUP_LABEL)?;
    let reply = console
        .dispatch(Action::OpenBoard)
        .ok_or_else(|| "the board could not be opened".to_string())?;
    if reply["ok"].as_bool() == Some(true) {
        Ok(())
    } else {
        Err(reply["message"]
            .as_str()
            .unwrap_or("the board could not be opened")
            .to_string())
    }
}

#[tauri::command]
pub fn setup_connect_worker(
    app: AppHandle,
    window: WebviewWindow,
    console: State<Arc<Console>>,
) -> Result<(), String> {
    only_from(&window, SETUP_LABEL)?;
    if console.may_open_connect() {
        show_connect(&app);
        Ok(())
    } else {
        Err("Connect worker needs the API running".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::any_window_open;

    #[test]
    fn no_window_is_closed() {
        assert!(!any_window_open([], None));
    }

    #[test]
    fn a_window_other_than_the_closing_one_keeps_it_open() {
        assert!(any_window_open(
            ["set-up", "pair-device"],
            Some("pair-device")
        ));
    }

    #[test]
    fn the_closing_window_alone_does_not_count() {
        assert!(!any_window_open(["set-up"], Some("set-up")));
    }

    #[test]
    fn a_window_counts_when_nothing_is_closing() {
        assert!(any_window_open(["set-up"], None));
    }
}
