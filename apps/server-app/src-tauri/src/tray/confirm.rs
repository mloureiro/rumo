#[cfg(target_os = "macos")]
use std::sync::Arc;

#[cfg(target_os = "macos")]
use rumo_server_core::console::Console;
use rumo_server_core::menu::Confirmation;
use tauri::AppHandle;
#[cfg(target_os = "macos")]
use tauri::Manager;

#[cfg(target_os = "macos")]
fn alert(confirmation: &Confirmation) -> bool {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSAlert, NSAlertFirstButtonReturn, NSApplication};
    use objc2_foundation::NSString;

    let Some(thread) = MainThreadMarker::new() else {
        return false;
    };
    // An accessory app has no Dock icon, so the alert would open behind other windows.
    #[allow(deprecated)]
    NSApplication::sharedApplication(thread).activateIgnoringOtherApps(true);
    let alert = NSAlert::new(thread);
    alert.setMessageText(&NSString::from_str(confirmation.message));
    alert.setInformativeText(&NSString::from_str(&confirmation.detail));
    let confirm = alert.addButtonWithTitle(&NSString::from_str(confirmation.confirm));
    confirm.setHasDestructiveAction(true);
    alert.addButtonWithTitle(&NSString::from_str("Cancel"));
    alert.runModal() == NSAlertFirstButtonReturn
}

#[cfg(target_os = "macos")]
pub fn ask(app: &AppHandle, confirmation: &Confirmation) -> bool {
    let Some(_held) = app.state::<Arc<Console>>().hold_for_dialog() else {
        return false;
    };
    let (sender, receiver) = std::sync::mpsc::channel();
    let confirmation = confirmation.clone();
    let scheduled = app.run_on_main_thread(move || {
        let _ = sender.send(alert(&confirmation));
    });
    scheduled.is_ok() && receiver.recv().unwrap_or(false)
}

#[cfg(not(target_os = "macos"))]
pub fn ask(_: &AppHandle, _: &Confirmation) -> bool {
    true
}
