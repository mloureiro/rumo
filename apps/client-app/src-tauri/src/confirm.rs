use objc2::MainThreadMarker;
use objc2_app_kit::{NSAlert, NSAlertFirstButtonReturn};
use objc2_foundation::NSString;
use rumo_client_core::ports::{Confirm, ConfirmRequest};
use std::sync::mpsc;
use tauri::AppHandle;

pub struct NativeConfirm {
    app: AppHandle,
}

impl NativeConfirm {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

fn ask(request: &ConfirmRequest) -> bool {
    let Some(thread) = MainThreadMarker::new() else {
        return false;
    };
    let alert = NSAlert::new(thread);
    alert.setMessageText(&NSString::from_str(&request.message));
    if let Some(detail) = &request.detail {
        alert.setInformativeText(&NSString::from_str(detail));
    }
    let confirm = alert.addButtonWithTitle(&NSString::from_str(&request.confirm_label));
    confirm.setHasDestructiveAction(request.destructive);
    alert.addButtonWithTitle(&NSString::from_str("Cancel"));
    alert.runModal() == NSAlertFirstButtonReturn
}

impl Confirm for NativeConfirm {
    fn confirm(&self, request: &ConfirmRequest) -> bool {
        let (sender, receiver) = mpsc::channel();
        let request = request.clone();
        let scheduled = self.app.run_on_main_thread(move || {
            let _ = sender.send(ask(&request));
        });
        scheduled.is_ok() && receiver.recv().unwrap_or(false)
    }
}
