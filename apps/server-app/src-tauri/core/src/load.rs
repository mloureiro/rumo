use std::thread;

pub fn is_high(limit: u64) -> bool {
    let mut load = 0.0;
    let read = unsafe { libc::getloadavg(&mut load, 1) } == 1;
    let cores = thread::available_parallelism();
    read && cores.is_ok_and(|cores| reaches(load, cores.get(), limit))
}

fn reaches(load: f64, cores: usize, limit: u64) -> bool {
    load * 100.0 >= limit as f64 * cores as f64
}

#[cfg(test)]
mod tests {
    use super::reaches;

    #[test]
    fn server_app_259_a_load_of_two_per_core_is_high_at_a_limit_of_200() {
        assert!(reaches(22.0, 11, 200));
        assert!(!reaches(21.9, 11, 200));
    }
}
