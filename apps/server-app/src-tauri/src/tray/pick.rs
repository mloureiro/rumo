#[cfg(target_os = "macos")]
use std::sync::Arc;

#[cfg(target_os = "macos")]
use rumo_server_core::console::Console;
use tauri::AppHandle;
#[cfg(target_os = "macos")]
use tauri::Manager;

#[cfg(target_os = "macos")]
fn panel() -> Option<String> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApplication, NSModalResponseOK, NSOpenPanel};

    let thread = MainThreadMarker::new()?;
    // An accessory app has no Dock icon, so the panel would open behind other windows.
    #[allow(deprecated)]
    NSApplication::sharedApplication(thread).activateIgnoringOtherApps(true);
    let panel = NSOpenPanel::openPanel(thread);
    panel.setCanChooseDirectories(true);
    panel.setCanChooseFiles(false);
    panel.setAllowsMultipleSelection(false);
    if panel.runModal() != NSModalResponseOK {
        return None;
    }
    let path = panel.URL()?.path()?;
    Some(path.to_string())
}

#[cfg(target_os = "macos")]
pub fn folder(app: &AppHandle) -> Option<String> {
    let _held = app.state::<Arc<Console>>().hold_for_dialog()?;
    let (sender, receiver) = std::sync::mpsc::channel();
    let scheduled = app.run_on_main_thread(move || {
        let _ = sender.send(panel());
    });
    scheduled.ok()?;
    receiver.recv().ok().flatten()
}

#[cfg(not(target_os = "macos"))]
pub fn folder(_: &AppHandle) -> Option<String> {
    None
}
