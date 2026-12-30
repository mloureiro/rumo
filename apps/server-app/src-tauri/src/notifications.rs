use std::sync::Mutex;

use rumo_server_core::alerts::{Alert, alert};
use rumo_server_core::log_file::AppLog;
use rumo_server_core::status::Status;

#[cfg(target_os = "macos")]
mod center {
    use std::sync::{Arc, Mutex};

    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
    use objc2::{AllocAnyThread, define_class, msg_send};
    use objc2_foundation::{NSArray, NSBundle, NSError, NSString};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNMutableNotificationContent, UNNotification,
        UNNotificationPresentationOptions, UNNotificationRequest, UNNotificationSound,
        UNUserNotificationCenter, UNUserNotificationCenterDelegate,
    };
    use rumo_server_core::log_file::AppLog;
    use rumo_server_core::redact::redact;

    // One for the app, so a new reason replaces the notification of the old one.
    const IDENTIFIER: &str = "worker-stopped";

    define_class!(
        #[unsafe(super(NSObject))]
        #[name = "RumoServerNotificationDelegate"]
        struct Delegate;

        unsafe impl NSObjectProtocol for Delegate {}

        // Without this macOS shows nothing while one of the app's windows is in front.
        unsafe impl UNUserNotificationCenterDelegate for Delegate {
            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn will_present(
                &self,
                _center: &UNUserNotificationCenter,
                _notification: &UNNotification,
                completion: &block2::DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
            ) {
                completion.call((UNNotificationPresentationOptions::Banner
                    | UNNotificationPresentationOptions::List
                    | UNNotificationPresentationOptions::Sound,));
            }
        }
    );

    impl Delegate {
        fn new() -> Retained<Self> {
            let this = Self::alloc().set_ivars(());
            unsafe { msg_send![super(this), init] }
        }
    }

    struct Shared {
        center: Retained<UNUserNotificationCenter>,
        // Counts what was asked for: an answer about permission may come after the stop has ended.
        asked: Mutex<u64>,
        log: AppLog,
    }

    unsafe impl Send for Shared {}
    unsafe impl Sync for Shared {}

    pub struct Center {
        shared: Arc<Shared>,
        _delegate: Retained<Delegate>,
    }

    unsafe impl Send for Center {}
    unsafe impl Sync for Center {}

    impl Center {
        pub fn open(log: AppLog) -> Option<Center> {
            let bundle = NSBundle::mainBundle();
            // `currentNotificationCenter` aborts the process outside an app bundle.
            if bundle.bundleIdentifier().is_none()
                || !bundle.bundlePath().to_string().ends_with(".app")
            {
                return None;
            }
            let center = UNUserNotificationCenter::currentNotificationCenter();
            let delegate = Delegate::new();
            center.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
            Some(Center {
                shared: Arc::new(Shared {
                    center,
                    asked: Mutex::new(0),
                    log,
                }),
                _delegate: delegate,
            })
        }

        pub fn show(&self, title: &str, body: &str) {
            let asked = {
                let mut latest = self.shared.asked.lock().unwrap();
                *latest += 1;
                *latest
            };
            let shared = Arc::clone(&self.shared);
            let (title, body) = (title.to_owned(), body.to_owned());
            let answered = RcBlock::new(move |granted: Bool, error: *mut NSError| {
                let latest = shared.asked.lock().unwrap();
                if *latest != asked {
                    return;
                }
                if granted.as_bool() {
                    add(&shared, &title, &body);
                } else {
                    let reason =
                        why(error).unwrap_or_else(|| "notifications are not allowed".to_string());
                    refused(&shared.log, &reason);
                }
            });
            self.shared
                .center
                .requestAuthorizationWithOptions_completionHandler(
                    UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound,
                    &answered,
                );
        }

        pub fn withdraw(&self) {
            let mut latest = self.shared.asked.lock().unwrap();
            *latest += 1;
            let identifiers = NSArray::from_retained_slice(&[NSString::from_str(IDENTIFIER)]);
            self.shared
                .center
                .removePendingNotificationRequestsWithIdentifiers(&identifiers);
            self.shared
                .center
                .removeDeliveredNotificationsWithIdentifiers(&identifiers);
        }
    }

    fn why(error: *mut NSError) -> Option<String> {
        let error = unsafe { error.as_ref() }?;
        Some(redact(&error.localizedDescription().to_string()))
    }

    fn refused(log: &AppLog, reason: &str) {
        log.error(&format!("notification not shown: {reason}"));
    }

    fn add(shared: &Arc<Shared>, title: &str, body: &str) {
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(title));
        content.setBody(&NSString::from_str(body));
        content.setSound(Some(&UNNotificationSound::defaultSound()));
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &NSString::from_str(IDENTIFIER),
            &content,
            None,
        );
        let log = shared.log.clone();
        let added = RcBlock::new(move |error: *mut NSError| {
            if let Some(reason) = why(error) {
                refused(&log, &reason);
            }
        });
        shared
            .center
            .addNotificationRequest_withCompletionHandler(&request, Some(&added));
    }
}

#[cfg(not(target_os = "macos"))]
mod center {
    use rumo_server_core::log_file::AppLog;

    pub struct Center;

    impl Center {
        pub fn open(_: AppLog) -> Option<Center> {
            None
        }

        pub fn show(&self, _: &str, _: &str) {}

        pub fn withdraw(&self) {}
    }
}

pub struct Notifications {
    center: Option<center::Center>,
    last: Mutex<Option<Status>>,
}

impl Notifications {
    pub fn open(log: AppLog) -> Notifications {
        Notifications {
            center: center::Center::open(log),
            last: Mutex::new(None),
        }
    }

    pub fn follow(&self, status: Status, noted: usize) {
        let mut last = self.last.lock().unwrap();
        let next = alert(last.as_ref(), &status, noted);
        *last = Some(status);
        match (&self.center, next) {
            (Some(center), Some(Alert::Show { title, body })) => center.show(title, &body),
            (Some(center), Some(Alert::Withdraw)) => center.withdraw(),
            _ => {}
        }
    }
}
