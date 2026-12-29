use std::io::{Read, Write};

pub const VERSION: u32 = 1;
pub const SERVICE: &str = "dev.mloureiro.rumo-server.v2";
pub const PROMPTS_ENV: &str = "RUMO_KEYCHAIN_PROMPTS";
pub const PROMPTS_OFF: &str = "off";
pub const MAX_VALUE_BYTES: usize = 16 * 1024;

pub const EXIT_OK: i32 = 0;
pub const EXIT_REFUSED: i32 = 2;
pub const EXIT_ABSENT: i32 = 3;
pub const EXIT_WOULD_ASK: i32 = 4;
pub const EXIT_FAILED: i32 = 5;
pub const EXIT_USAGE: i32 = 64;

pub const WORKER_TOKEN: &str = "worker-token";
pub const WORKER_DATA_KEY: &str = "worker-data-key";
pub const PENDING_WORKER_TOKEN: &str = "worker-token.pending";
pub const PENDING_WORKER_DATA_KEY: &str = "worker-data-key.pending";
pub const SIGNUP_TOKEN: &str = "signup-token";
pub const FIRST_PASSKEY_ADDED: &str = "first-passkey-added";
pub const ACCOUNTS: [&str; 6] = [
    WORKER_TOKEN,
    WORKER_DATA_KEY,
    PENDING_WORKER_TOKEN,
    PENDING_WORKER_DATA_KEY,
    SIGNUP_TOKEN,
    FIRST_PASSKEY_ADDED,
];

const INTERACTION_NOT_ALLOWED: i32 = -25308;
// An item made by another program answers this instead of -25308 when prompts are off.
const AUTHORIZATION_FAILED: i32 = -25293;

// A debug aid for the test builds, which must never reach the items of an installed app.
pub fn refuse_the_real_service(service: &str) {
    assert!(
        !cfg!(all(debug_assertions, feature = "forbid-real-keychain"))
            || (service != SERVICE && Some(service) != SERVICE.strip_suffix(".v2")),
        "a test build would open the Keychain service of the installed app: {service}"
    );
}

// The value of `set` is sent behind its length, so that a caller which dies half way stores nothing.
pub fn frame(value: &[u8]) -> Vec<u8> {
    let mut framed = format!("{}\n", value.len()).into_bytes();
    framed.extend_from_slice(value);
    framed
}

fn framed_value(input: &[u8]) -> Option<&[u8]> {
    let end = input.iter().position(|byte| *byte == b'\n')?;
    let length: usize = std::str::from_utf8(&input[..end]).ok()?.parse().ok()?;
    let value = &input[end + 1..];
    ((1..=MAX_VALUE_BYTES).contains(&length) && value.len() == length).then_some(value)
}

pub trait Items {
    fn get(&mut self, service: &str, account: &str) -> Result<Option<Vec<u8>>, i32>;
    fn set(&mut self, service: &str, account: &str, value: &[u8]) -> Result<(), i32>;
    fn delete(&mut self, service: &str, account: &str) -> Result<(), i32>;
    fn refuse_prompts(&mut self) -> Result<(), i32>;
}

pub fn is_our_service(service: &str) -> bool {
    service == SERVICE
        || service
            .strip_prefix(SERVICE)
            .is_some_and(|rest| rest.starts_with(".root:/"))
}

fn failed(err: &mut dyn Write, status: i32) -> i32 {
    let _ = writeln!(err, "Keychain status {status}");
    EXIT_FAILED
}

fn refused(err: &mut dyn Write, reason: &str) -> i32 {
    let _ = writeln!(err, "{reason}");
    EXIT_REFUSED
}

pub fn run(
    args: &[String],
    input: &mut dyn Read,
    out: &mut dyn Write,
    err: &mut dyn Write,
    items: &mut dyn Items,
) -> i32 {
    let words: Vec<&str> = args.iter().map(String::as_str).collect();
    let (command, service, account) = match words[..] {
        ["version"] => {
            let _ = writeln!(out, "{VERSION}");
            return EXIT_OK;
        }
        [
            command @ ("get" | "set" | "delete" | "check"),
            service,
            account,
        ] => (command, service, account),
        _ => {
            let _ = writeln!(
                err,
                "usage: rumo-keychain get|set|delete|check <service> <account> | version"
            );
            return EXIT_USAGE;
        }
    };
    if !is_our_service(service) {
        return refused(err, "that is not a service of Rumo Server");
    }
    if !ACCOUNTS.contains(&account) {
        return refused(err, "that is not an account of Rumo Server");
    }
    match command {
        "get" => match items.get(service, account) {
            Ok(Some(value)) => match out.write_all(&value).and_then(|()| out.flush()) {
                Ok(()) => EXIT_OK,
                Err(_) => EXIT_FAILED,
            },
            Ok(None) => EXIT_ABSENT,
            Err(status) => failed(err, status),
        },
        "set" => {
            let mut received = Vec::new();
            let limit = MAX_VALUE_BYTES as u64 + 16;
            if input.take(limit).read_to_end(&mut received).is_err() {
                return refused(err, "the value could not be read");
            }
            let Some(value) = framed_value(&received) else {
                return refused(err, "the value is empty, too long or incomplete");
            };
            match items.set(service, account, value) {
                Ok(()) => EXIT_OK,
                Err(status) => failed(err, status),
            }
        }
        "delete" => match items.delete(service, account) {
            Ok(()) => EXIT_OK,
            Err(status) => failed(err, status),
        },
        _ => match items
            .refuse_prompts()
            .and_then(|()| items.get(service, account))
        {
            Ok(Some(_)) => EXIT_OK,
            Ok(None) => EXIT_ABSENT,
            Err(INTERACTION_NOT_ALLOWED | AUTHORIZATION_FAILED) => EXIT_WOULD_ASK,
            Err(status) => failed(err, status),
        },
    }
}

#[cfg(target_os = "macos")]
pub fn refuse_prompts_in_this_process() -> Result<(), i32> {
    use security_framework::os::macos::keychain::SecKeychain;

    let lock = SecKeychain::disable_user_interaction().map_err(|error| error.code())?;
    std::mem::forget(lock);
    Ok(())
}

#[cfg(not(target_os = "macos"))]
pub fn refuse_prompts_in_this_process() -> Result<(), i32> {
    Ok(())
}
