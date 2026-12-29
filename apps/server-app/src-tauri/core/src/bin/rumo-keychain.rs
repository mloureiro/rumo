use std::io;
use std::process::ExitCode;

use rumo_server_core::keychain_protocol::{
    EXIT_FAILED, EXIT_USAGE, Items, PROMPTS_ENV, PROMPTS_OFF, refuse_prompts_in_this_process, run,
};

struct Keychain;

#[cfg(target_os = "macos")]
mod items {
    use security_framework::passwords::{
        delete_generic_password, get_generic_password, set_generic_password,
    };

    use super::{Items, Keychain, refuse_prompts_in_this_process};

    const ITEM_NOT_FOUND: i32 = -25300;

    impl Items for Keychain {
        fn get(&mut self, service: &str, account: &str) -> Result<Option<Vec<u8>>, i32> {
            match get_generic_password(service, account) {
                Ok(value) => Ok(Some(value)),
                Err(error) if error.code() == ITEM_NOT_FOUND => Ok(None),
                Err(error) => Err(error.code()),
            }
        }

        fn set(&mut self, service: &str, account: &str, value: &[u8]) -> Result<(), i32> {
            set_generic_password(service, account, value).map_err(|error| error.code())
        }

        fn delete(&mut self, service: &str, account: &str) -> Result<(), i32> {
            match delete_generic_password(service, account) {
                Err(error) if error.code() != ITEM_NOT_FOUND => Err(error.code()),
                _ => Ok(()),
            }
        }

        fn refuse_prompts(&mut self) -> Result<(), i32> {
            refuse_prompts_in_this_process()
        }
    }
}

#[cfg(not(target_os = "macos"))]
impl Items for Keychain {
    fn get(&mut self, _: &str, _: &str) -> Result<Option<Vec<u8>>, i32> {
        Err(-4)
    }

    fn set(&mut self, _: &str, _: &str, _: &[u8]) -> Result<(), i32> {
        Err(-4)
    }

    fn delete(&mut self, _: &str, _: &str) -> Result<(), i32> {
        Err(-4)
    }

    fn refuse_prompts(&mut self) -> Result<(), i32> {
        refuse_prompts_in_this_process()
    }
}

fn exit(code: i32) -> ExitCode {
    ExitCode::from(u8::try_from(code).unwrap_or(1))
}

fn main() -> ExitCode {
    let Ok(args) = std::env::args_os()
        .skip(1)
        .map(|arg| arg.into_string())
        .collect::<Result<Vec<_>, _>>()
    else {
        return exit(EXIT_USAGE);
    };
    if std::env::var(PROMPTS_ENV).as_deref() == Ok(PROMPTS_OFF)
        && refuse_prompts_in_this_process().is_err()
    {
        return exit(EXIT_FAILED);
    }
    exit(run(
        &args,
        &mut io::stdin().lock(),
        &mut io::stdout().lock(),
        &mut io::stderr().lock(),
        &mut Keychain,
    ))
}
