use std::sync::Mutex;
use std::time::{Duration, Instant};

const CALL_LIMIT: Duration = Duration::from_millis(500);
const WRITE_LIMIT: Duration = Duration::from_secs(5);

#[derive(Debug, Default)]
struct State {
    since: Option<Instant>,
    writing: usize,
}

#[derive(Debug, Default)]
pub struct Quitting(Mutex<State>);

// Held while several items that belong together are written.
pub struct Writing<'a>(&'a Quitting);

impl Drop for Writing<'_> {
    fn drop(&mut self) {
        self.0.0.lock().unwrap().writing -= 1;
    }
}

impl Quitting {
    pub fn request(&self) {
        self.0
            .lock()
            .unwrap()
            .since
            .get_or_insert_with(Instant::now);
    }

    pub fn reset(&self) {
        self.0.lock().unwrap().since = None;
    }

    pub fn requested(&self) -> bool {
        self.0.lock().unwrap().since.is_some()
    }

    pub fn start_writing(&self) -> Option<Writing<'_>> {
        let mut state = self.0.lock().unwrap();
        if state.since.is_some() {
            return None;
        }
        state.writing += 1;
        Some(Writing(self))
    }

    // One limit for the whole quit, so that the next Keychain call does not get a new one.
    pub fn out_of_time(&self) -> bool {
        let state = self.0.lock().unwrap();
        let limit = if state.writing > 0 {
            WRITE_LIMIT
        } else {
            CALL_LIMIT
        };
        state.since.is_some_and(|since| since.elapsed() >= limit)
    }
}
