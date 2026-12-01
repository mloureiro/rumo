use crate::menus::{self, MenuSlots};
use crate::tab_registry::TabRegistry;
use crate::windows;
use rumo_client_core::ids::ServerId;
use rumo_client_core::menu::Anchor;
use rumo_client_core::page_input;
use rumo_client_core::tabs::LayoutView;
use serde::Serialize;
use tauri::{AppHandle, State, Webview};

const UNKNOWN: &str = "unknown server";

#[derive(Serialize)]
pub struct MenuContext {
    pane: usize,
    layout: LayoutView,
}

fn server_of(webview: &Webview) -> Result<ServerId, String> {
    windows::server_of_label(webview.label()).ok_or_else(|| UNKNOWN.to_owned())
}

#[tauri::command]
pub async fn menu_open(
    app: AppHandle,
    webview: Webview,
    pane: usize,
    left: f64,
    bottom: f64,
) -> Result<(), String> {
    let server = windows::server_of_bar_label(webview.label()).ok_or_else(|| UNKNOWN.to_owned())?;
    menus::press_queued(&app, server, Anchor { pane, left, bottom });
    Ok(())
}

#[tauri::command]
pub async fn menu_context(
    webview: Webview,
    registry: State<'_, TabRegistry>,
    slots: State<'_, MenuSlots>,
) -> Result<MenuContext, String> {
    let server = server_of(&webview)?;
    let anchor = slots.anchor(server).ok_or_else(|| UNKNOWN.to_owned())?;
    let layout = registry.view(server).ok_or_else(|| UNKNOWN.to_owned())?;
    Ok(MenuContext {
        pane: anchor.pane,
        layout,
    })
}

#[tauri::command]
pub async fn menu_ready(app: AppHandle, webview: Webview, height: f64) -> Result<(), String> {
    menus::reveal_queued(&app, server_of(&webview)?, height);
    Ok(())
}

#[tauri::command]
pub async fn menu_close(app: AppHandle, webview: Webview, reason: String) -> Result<(), String> {
    let reason =
        page_input::menu_close_reason(&reason).map_err(|error| error.message().to_owned())?;
    menus::close_queued(&app, server_of(&webview)?, reason);
    Ok(())
}
