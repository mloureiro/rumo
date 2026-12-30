mod confirm;
mod pick;
mod windows;

use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use rumo_server_core::actions::Action;
use rumo_server_core::app::Running;
use rumo_server_core::console::{Console, Event};
use rumo_server_core::handover::SystemRunner;
use rumo_server_core::menu::{self, Entry, ItemId, LAYOUT, Menu, TITLE};
use rumo_server_core::opener::SystemOpener;
use rumo_server_core::signals;
use tauri::image::Image;
use tauri::menu::{
    Menu as NativeMenu, MenuBuilder, MenuItem, MenuItemBuilder, Submenu, SubmenuBuilder,
};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, RunEvent, Wry};

use crate::notifications::Notifications;

const TRAY_ID: &str = "main";
const MINUTE: Duration = Duration::from_secs(60);
const TRAY_ICON: &[u8] = include_bytes!("../icons/tray@2x.png");
const TRAY_ALERT_ICON: &[u8] = include_bytes!("../icons/tray-alert@2x.png");

struct Items(Vec<(ItemId, MenuItem<Wry>)>);

struct Root {
    menu: NativeMenu<Wry>,
    failure: Mutex<Option<MenuItem<Wry>>>,
    attention: Mutex<bool>,
}

fn show_attention(handle: &AppHandle, root: &Root, attention: bool) {
    let mut shown = root.attention.lock().unwrap();
    if *shown == attention {
        return;
    }
    let bytes = if attention {
        TRAY_ALERT_ICON
    } else {
        TRAY_ICON
    };
    let (Some(tray), Ok(icon)) = (handle.tray_by_id(TRAY_ID), Image::from_bytes(bytes)) else {
        return;
    };
    if tray.set_icon(Some(icon)).is_ok() {
        // macOS drops the template flag when the image changes
        let _ = tray.set_icon_as_template(true);
        *shown = attention;
    }
}

fn failure_position() -> usize {
    LAYOUT
        .iter()
        .position(|entry| matches!(entry, Entry::Item(ItemId::LastFailure)))
        .unwrap_or(LAYOUT.len())
}

fn show_failure(handle: &AppHandle, root: &Root, menu: &Menu) {
    let model = menu
        .items
        .iter()
        .find(|model| model.id == ItemId::LastFailure);
    let mut shown = root.failure.lock().unwrap();
    match (model, shown.as_ref()) {
        (Some(model), Some(item)) => {
            let _ = item.set_text(&model.label);
        }
        (Some(model), None) => {
            if let Ok(item) = MenuItemBuilder::with_id(model.id.key(), &model.label)
                .enabled(false)
                .build(handle)
                && root.menu.insert(&item, failure_position()).is_ok()
            {
                *shown = Some(item);
            }
        }
        (None, Some(item)) => {
            let _ = root.menu.remove(item);
            *shown = None;
        }
        (None, None) => {}
    }
}

fn refresh(handle: &AppHandle, console: &Console) {
    if let Some(notifications) = handle.try_state::<Notifications>() {
        notifications.follow(console.status(), console.open_tasks());
    }
    let menu = console.menu();
    if let Some(items) = handle.try_state::<Items>() {
        apply(&items.0, &menu);
    }
    if let Some(root) = handle.try_state::<Root>() {
        show_failure(handle, &root, &menu);
        show_attention(handle, &root, menu.attention);
    }
    if let Some(tray) = handle.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(menu.tooltip.as_str()));
    }
}

fn apply(items: &[(ItemId, MenuItem<Wry>)], menu: &Menu) {
    for (id, item) in items {
        let model = menu.item(*id);
        let _ = item.set_text(&model.label);
        let _ = item.set_enabled(model.enabled);
    }
}

fn build_items(app: &tauri::App, menu: &Menu) -> tauri::Result<Vec<(ItemId, MenuItem<Wry>)>> {
    menu.items
        .iter()
        .filter(|model| model.id != ItemId::LastFailure)
        .map(|model| {
            MenuItemBuilder::with_id(model.id.key(), &model.label)
                .enabled(model.enabled)
                .build(app)
                .map(|item| (model.id, item))
        })
        .collect()
}

fn native_item(items: &[(ItemId, MenuItem<Wry>)], id: ItemId) -> Option<&MenuItem<Wry>> {
    items
        .iter()
        .find(|(known, _)| *known == id)
        .map(|(_, item)| item)
}

fn submenu(
    app: &tauri::App,
    title: &str,
    children: &[Entry],
    items: &[(ItemId, MenuItem<Wry>)],
) -> tauri::Result<Submenu<Wry>> {
    let mut builder = SubmenuBuilder::new(app, title);
    for entry in children {
        match entry {
            Entry::Item(id) => {
                if let Some(item) = native_item(items, *id) {
                    builder = builder.item(item);
                }
            }
            Entry::Separator => builder = builder.separator(),
            Entry::Submenu(inner, deeper) => {
                builder = builder.item(&submenu(app, inner, deeper, items)?);
            }
        }
    }
    builder.build()
}

// The default macOS menu binds Cmd+Q to NSApplication terminate:, which exits the process without
// RunEvent::ExitRequested and would stop the API; this menu has no Quit and keeps clipboard shortcuts.
#[cfg(target_os = "macos")]
fn with_app_menu(builder: tauri::Builder<Wry>) -> tauri::Builder<Wry> {
    use tauri::menu::PredefinedMenuItem;

    builder.menu(|handle| {
        let app = SubmenuBuilder::new(handle, TITLE)
            .item(&PredefinedMenuItem::hide(handle, None)?)
            .build()?;
        let edit = SubmenuBuilder::new(handle, "Edit")
            .item(&PredefinedMenuItem::undo(handle, None)?)
            .item(&PredefinedMenuItem::redo(handle, None)?)
            .separator()
            .item(&PredefinedMenuItem::cut(handle, None)?)
            .item(&PredefinedMenuItem::copy(handle, None)?)
            .item(&PredefinedMenuItem::paste(handle, None)?)
            .item(&PredefinedMenuItem::select_all(handle, None)?)
            .build()?;
        let window = SubmenuBuilder::new(handle, "Window")
            .item(&PredefinedMenuItem::close_window(handle, None)?)
            .build()?;
        MenuBuilder::new(handle)
            .item(&app)
            .item(&edit)
            .item(&window)
            .build()
    })
}

#[cfg(not(target_os = "macos"))]
fn with_app_menu(builder: tauri::Builder<Wry>) -> tauri::Builder<Wry> {
    builder
}

fn build_native_menu(
    app: &tauri::App,
    items: &[(ItemId, MenuItem<Wry>)],
) -> tauri::Result<NativeMenu<Wry>> {
    let mut builder = MenuBuilder::new(app);
    for entry in LAYOUT {
        match entry {
            Entry::Item(id) => {
                if let Some(item) = native_item(items, *id) {
                    builder = builder.item(item);
                }
            }
            Entry::Separator => builder = builder.separator(),
            Entry::Submenu(title, children) => {
                builder = builder.item(&submenu(app, title, children, items)?);
            }
        }
    }
    builder.build()
}

fn action_of(id: ItemId) -> Option<Action> {
    match id {
        ItemId::OpenBoard => Some(Action::OpenBoard),
        ItemId::RestartServer => Some(Action::RestartServer),
        ItemId::BackUpNow => Some(Action::BackUpNow),
        ItemId::RestartWorker => Some(Action::RestartWorker),
        ItemId::DisconnectWorker => Some(Action::DisconnectWorker),
        ItemId::CheckWorker => Some(Action::CheckWorker),
        ItemId::OpenLogs => Some(Action::OpenLogs),
        ItemId::OpenSettings => Some(Action::OpenSettings),
        ItemId::PairDevice => Some(Action::PairDevice),
        ItemId::ApiStatus
        | ItemId::WorkerStatus
        | ItemId::LastBackup
        | ItemId::LastFailure
        | ItemId::Versions
        | ItemId::ConnectWorker
        | ItemId::Folders
        | ItemId::SetUp
        | ItemId::Update
        | ItemId::Quit => None,
    }
}

fn clicked(app: &AppHandle, console: &Arc<Console>, id: ItemId) {
    match id {
        ItemId::Quit => {
            console.request_quit();
            app.exit(0);
        }
        ItemId::ConnectWorker => {
            if console.may_open_connect() {
                windows::show_connect(app);
            }
        }
        ItemId::Folders => windows::show_folders(app),
        ItemId::SetUp => windows::show_setup(app),
        other => {
            let Some(action) = action_of(other) else {
                return;
            };
            let app = app.clone();
            let console = Arc::clone(console);
            thread::spawn(move || {
                if let Some(confirmation) = menu::confirmation(other)
                    && !confirm::ask(&app, &confirmation)
                {
                    return;
                }
                if let Some(reply) = console.dispatch(action) {
                    windows::show_reply(&app, &reply);
                }
            });
        }
    }
}

fn watch_signals(handle: AppHandle) {
    thread::spawn(move || {
        loop {
            if let Some(signal) = signals::received() {
                if let Some(running) = handle.try_state::<Running>() {
                    running
                        .app_log
                        .info(&format!("{} received, quitting", signals::name(signal)));
                }
                handle.exit(0);
                return;
            }
            thread::sleep(Duration::from_millis(100));
        }
    });
}

pub fn run(running: Running) {
    signals::install();
    let result = with_app_menu(tauri::Builder::default())
        .invoke_handler(tauri::generate_handler![
            windows::enrol_state,
            windows::enrol_set,
            windows::enrol_connect,
            windows::pair_state,
            windows::setup_state,
            windows::setup_remote,
            windows::setup_first_passkey,
            windows::setup_first_passkey_done,
            windows::setup_open_board,
            windows::setup_connect_worker,
            windows::folders_state,
            windows::folders_add,
            windows::folders_remove,
            windows::close_self
        ])
        .setup(move |app| {
            windows::follow_windows(app.handle(), None);
            let (changes, changed) = mpsc::channel::<()>();
            let tick = changes.clone();
            let changes = Mutex::new(changes);
            let quit = app.handle().clone();
            let console = Console::start(
                &running,
                Arc::new(SystemOpener::new(running.open_program.clone())),
                Arc::new(SystemRunner::new(running.open_program.clone())),
                Arc::new(move |event| match event {
                    Event::Changed | Event::Menu => {
                        let _ = changes.lock().unwrap().send(());
                    }
                    Event::Quit => quit.exit(0),
                    Event::Reply(_) => {}
                }),
            );

            let menu = console.menu();
            let items = build_items(app, &menu)?;
            let native_menu = build_native_menu(app, &items)?;
            let mut tray = TrayIconBuilder::with_id(TRAY_ID)
                .menu(&native_menu)
                .tooltip(TITLE)
                .on_menu_event(|app, event| {
                    let console = app
                        .try_state::<Arc<Console>>()
                        .map(|state| state.inner().clone());
                    if let (Some(console), Some(id)) =
                        (console, ItemId::from_key(event.id().as_ref()))
                    {
                        clicked(app, &console, id);
                    }
                });
            if let Ok(icon) = Image::from_bytes(TRAY_ICON) {
                tray = tray.icon(icon).icon_as_template(true);
            } else if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;
            running.app_log.info("tray ready");

            let first_run = running.first_run;
            app.manage(Notifications::open(running.app_log.clone()));
            app.manage(Items(items));
            app.manage(Root {
                menu: native_menu,
                failure: Mutex::new(None),
                attention: Mutex::new(false),
            });
            app.manage(Arc::clone(&console));
            app.manage(windows::PairShown::default());
            app.manage(running);
            let handle = app.handle().clone();
            let measured = Arc::clone(&console);
            refresh(&handle, &console);
            thread::spawn(move || {
                while changed.recv().is_ok() {
                    while changed.try_recv().is_ok() {}
                    refresh(&handle, &console);
                }
            });
            thread::spawn(move || {
                loop {
                    thread::sleep(MINUTE);
                    measured.refresh_load();
                    if tick.send(()).is_err() {
                        return;
                    }
                }
            });
            watch_signals(app.handle().clone());
            if first_run {
                windows::show_setup(app.handle());
            }
            Ok(())
        })
        .build(tauri::generate_context!());
    match result {
        Ok(app) => app.run(|handle, event| match event {
            RunEvent::ExitRequested { api, code, .. } if code.is_none() => api.prevent_exit(),
            RunEvent::Exit => {
                if let Some(console) = handle.try_state::<Arc<Console>>() {
                    console.stop();
                }
            }
            _ => {}
        }),
        Err(error) => eprintln!("{error}"),
    }
}
