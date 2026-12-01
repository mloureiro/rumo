use crate::server_tabs::{bounds_rect, window_size};
use crate::tab_registry::{TabQueue, TabRegistry};
use crate::windows::{app_origin, menu_label, server_window_label, tabbar_label};
use crate::{links, webkit};
use rumo_client_core::ids::ServerId;
use rumo_client_core::layout::{menu_bounds, menu_width};
use rumo_client_core::menu::{Anchor, CloseReason, MenuSlot, Press};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::webview::WebviewBuilder;
use tauri::{
    AppHandle, Emitter, EventTarget, LogicalPosition, LogicalSize, Manager, WebviewUrl, Window,
};

const MENU_PAGE: &str = "_native/menu.html";
const MENU_CHANGED_EVENT: &str = "menu-changed";

#[derive(Default)]
pub struct MenuSlots(Mutex<HashMap<ServerId, MenuSlot>>);

impl MenuSlots {
    fn with<T>(&self, server: ServerId, act: impl FnOnce(&mut MenuSlot) -> T) -> T {
        let mut slots = self
            .0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        act(slots.entry(server).or_default())
    }

    pub fn anchor(&self, server: ServerId) -> Option<Anchor> {
        self.with(server, |slot| slot.open())
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct MenuChanged {
    pane: usize,
    open: bool,
    restore_focus: bool,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| {
            u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX)
        })
}

fn announce(app: &AppHandle, server: ServerId, change: &MenuChanged) {
    let _ = app.emit_to(
        EventTarget::Webview {
            label: tabbar_label(server),
        },
        MENU_CHANGED_EVENT,
        change,
    );
}

fn create(app: &AppHandle, window: &Window, server: ServerId, anchor: Anchor) -> tauri::Result<()> {
    let full = app
        .state::<TabRegistry>()
        .view(server)
        .is_some_and(|view| view.full);
    let size = window_size(window)?;
    let bounds = menu_bounds(
        size.width,
        size.height,
        anchor.left,
        anchor.bottom,
        menu_width(full),
        1.0,
    );
    let origin = app_origin();
    let menu = window.add_child(
        WebviewBuilder::new(menu_label(server), WebviewUrl::App(MENU_PAGE.into()))
            .on_navigation(links::guard(origin.clone()))
            .on_new_window(links::on_new_window(origin, |_| {})),
        LogicalPosition::new(bounds.x, bounds.y),
        LogicalSize::new(bounds.width, bounds.height),
    )?;
    webkit::disable_backspace_navigation(&menu);
    menu.hide()
}

fn open(app: &AppHandle, server: ServerId, anchor: Anchor) {
    let Some(window) = app.get_window(&server_window_label(server)) else {
        return;
    };
    if create(app, &window, server, anchor).is_err() {
        return;
    }
    app.state::<MenuSlots>()
        .with(server, |slot| slot.opened(anchor));
    announce(
        app,
        server,
        &MenuChanged {
            pane: anchor.pane,
            open: true,
            restore_focus: false,
        },
    );
}

pub fn close(app: &AppHandle, server: ServerId, reason: CloseReason) {
    let shown = app
        .state::<MenuSlots>()
        .with(server, |slot| slot.closed(reason, now_ms()));
    let Some(anchor) = shown else {
        return;
    };
    if let Some(menu) = app.get_webview(&menu_label(server)) {
        let _ = menu.close();
    }
    announce(
        app,
        server,
        &MenuChanged {
            pane: anchor.pane,
            open: false,
            restore_focus: reason.restores_focus(),
        },
    );
    if reason.restores_focus()
        && let Some(bar) = app.get_webview(&tabbar_label(server))
    {
        let _ = bar.set_focus();
    }
}

pub fn press_queued(app: &AppHandle, server: ServerId, anchor: Anchor) {
    let handle = app.clone();
    app.state::<TabQueue>()
        .submit(move || press(&handle, server, anchor));
}

fn press(app: &AppHandle, server: ServerId, anchor: Anchor) {
    let slots = app.state::<MenuSlots>();
    let decision = slots.with(server, |slot| slot.press(anchor.pane, now_ms()));
    match decision {
        Press::Ignore => {}
        Press::Close => close(app, server, CloseReason::Layout),
        Press::Open => {
            close(app, server, CloseReason::Layout);
            open(app, server, anchor);
        }
    }
}

fn reveal(app: &AppHandle, server: ServerId, height: f64) {
    let Some(anchor) = app.state::<MenuSlots>().anchor(server) else {
        return;
    };
    let (Some(window), Some(menu)) = (
        app.get_window(&server_window_label(server)),
        app.get_webview(&menu_label(server)),
    ) else {
        return;
    };
    let Ok(size) = window_size(&window) else {
        return;
    };
    let full = app
        .state::<TabRegistry>()
        .view(server)
        .is_some_and(|view| view.full);
    let bounds = menu_bounds(
        size.width,
        size.height,
        anchor.left,
        anchor.bottom,
        menu_width(full),
        height,
    );
    let _ = menu.set_bounds(bounds_rect(bounds));
    let _ = menu.show();
    let _ = menu.set_focus();
}

pub fn close_queued(app: &AppHandle, server: ServerId, reason: CloseReason) {
    let handle = app.clone();
    app.state::<TabQueue>()
        .submit(move || close(&handle, server, reason));
}

pub fn reveal_queued(app: &AppHandle, server: ServerId, height: f64) {
    let handle = app.clone();
    app.state::<TabQueue>()
        .submit(move || reveal(&handle, server, height));
}

pub fn forget(app: &AppHandle, server: ServerId) {
    app.state::<MenuSlots>()
        .0
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .remove(&server);
}
