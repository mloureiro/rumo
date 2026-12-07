use crate::alerts;
use crate::server_tabs::dispatch;
use crate::windows::{LIST_LABEL, focused_server, show_list};
#[cfg(target_os = "macos")]
use objc2::MainThreadMarker;
#[cfg(target_os = "macos")]
use objc2_app_kit::NSApplication;
use rumo_client_core::keybindings::Keybindings;
use rumo_client_core::opening::{MENU_SHOW_SERVERS, is_show_servers};
use rumo_client_core::shortcuts::{
    Action, MENU_CLOSE_PANE, MENU_CLOSE_TAB, MENU_FOCUS_NEXT_PANE, MENU_MOVE_TAB, MENU_NEXT_TAB,
    MENU_PREVIOUS_TAB, MENU_SPLIT_TAB, from_menu_id, menu_select_id,
};
use rumo_client_core::zoom::{self, VIEW_MENU};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Manager};

const VIEW_MENU_TITLE: &str = "View";

pub fn install(app: &AppHandle, keys: &Keybindings) -> tauri::Result<()> {
    let application = Submenu::with_items(
        app,
        "Rumo",
        true,
        &[
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;
    let file = Submenu::with_items(
        app,
        "File",
        true,
        &[&MenuItem::with_id(
            app,
            MENU_CLOSE_TAB,
            "Close Tab",
            true,
            keys.accelerator(MENU_CLOSE_TAB),
        )?],
    )?;
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, MENU_SHOW_SERVERS, "Servers", true, None::<&str>)?,
        ],
    )?;
    let tabs = tabs_menu(app, keys)?;
    let view = view_menu(app)?;
    app.set_menu(Menu::with_items(
        app,
        &[&application, &file, &edit, &view, &tabs, &window],
    )?)?;
    #[cfg(target_os = "macos")]
    hide_duplicate_entries();
    Ok(())
}

fn view_menu(app: &AppHandle) -> tauri::Result<Submenu<tauri::Wry>> {
    let view = Submenu::new(app, VIEW_MENU_TITLE, true)?;
    for entry in VIEW_MENU {
        view.append(&MenuItem::with_id(
            app,
            entry.id,
            entry.title,
            true,
            Some(entry.accelerator),
        )?)?;
    }
    Ok(view)
}

#[cfg(target_os = "macos")]
fn hide_duplicate_entries() {
    let Some(thread) = MainThreadMarker::new() else {
        return;
    };
    let Some(main_menu) = NSApplication::sharedApplication(thread).mainMenu() else {
        return;
    };
    let view = (0..main_menu.numberOfItems())
        .filter_map(|index| main_menu.itemAtIndex(index))
        .filter_map(|item| item.submenu())
        .find(|submenu| submenu.title().to_string() == VIEW_MENU_TITLE);
    let Some(view) = view else {
        return;
    };
    for (index, entry) in VIEW_MENU.iter().enumerate() {
        let item = isize::try_from(index)
            .ok()
            .and_then(|index| view.itemAtIndex(index));
        if let (true, Some(item)) = (entry.hidden_duplicate, item)
            && item.title().to_string() == entry.title
        {
            item.setHidden(true);
            item.setAllowsKeyEquivalentWhenHidden(true);
        }
    }
}

fn tabs_menu(app: &AppHandle, keys: &Keybindings) -> tauri::Result<Submenu<tauri::Wry>> {
    let tabs = Submenu::new(app, "Tabs", true)?;
    let item =
        |id: &str, title: &str| MenuItem::with_id(app, id, title, true, keys.accelerator(id));
    tabs.append(&item(MENU_NEXT_TAB, "Next Tab")?)?;
    tabs.append(&item(MENU_PREVIOUS_TAB, "Previous Tab")?)?;
    tabs.append(&PredefinedMenuItem::separator(app)?)?;
    for position in 1..=9 {
        tabs.append(&item(
            &menu_select_id(position),
            &format!("Select Tab {position}"),
        )?)?;
    }
    tabs.append(&PredefinedMenuItem::separator(app)?)?;
    tabs.append(&item(MENU_SPLIT_TAB, "Split Tab")?)?;
    tabs.append(&item(MENU_MOVE_TAB, "Move Tab to Next Pane")?)?;
    tabs.append(&item(MENU_FOCUS_NEXT_PANE, "Focus Next Pane")?)?;
    tabs.append(&item(MENU_CLOSE_PANE, "Close Pane")?)?;
    Ok(tabs)
}

pub fn handle(app: &AppHandle, id: &str) {
    if let Some(step) = zoom::from_menu_id(id) {
        alerts::zoom(app, step);
        return;
    }
    if is_show_servers(id) {
        let _ = show_list(app);
        return;
    }
    let Some(action) = from_menu_id(id) else {
        return;
    };
    if action == Action::CloseTab
        && let Some(list) = app.get_webview_window(LIST_LABEL)
        && list.is_focused().unwrap_or(false)
    {
        let _ = list.close();
        return;
    }
    if let Some(server) = focused_server(app) {
        dispatch(app, server, move |tabs| tabs.apply(action));
    }
}
