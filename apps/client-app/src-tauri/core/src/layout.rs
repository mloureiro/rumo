pub const TAB_BAR_HEIGHT: f64 = 36.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

fn strip(height: f64) -> f64 {
    TAB_BAR_HEIGHT.min(height).max(0.0)
}

pub fn tab_bar(width: f64, height: f64) -> Bounds {
    Bounds {
        x: 0.0,
        y: 0.0,
        width,
        height: strip(height),
    }
}

pub fn page(width: f64, height: f64) -> Bounds {
    let bar = strip(height);
    Bounds {
        x: 0.0,
        y: bar,
        width,
        height: (height - bar).max(0.0),
    }
}

const PANE_GAP: f64 = 1.0;

pub fn pane_page(width: f64, height: f64, split: &[f64], pane: usize) -> Bounds {
    let full = page(width, height);
    let start = if pane == 0 {
        0.0
    } else {
        split.get(pane - 1).copied().unwrap_or(1.0)
    };
    let end = split.get(pane).copied().unwrap_or(1.0);
    let gap = if pane == 0 { 0.0 } else { PANE_GAP };
    Bounds {
        x: start * width + gap,
        width: ((end - start).max(0.0) * width - gap).max(0.0),
        ..full
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn panes_after_the_first_leave_one_pixel_before_them() {
        let split = [0.5, 0.75];
        let first = pane_page(1000.0, 800.0, &split, 0);
        let second = pane_page(1000.0, 800.0, &split, 1);
        let third = pane_page(1000.0, 800.0, &split, 2);
        assert_eq!((first.x, first.width), (0.0, 500.0));
        assert_eq!((second.x, second.width), (501.0, 249.0));
        assert_eq!((third.x, third.width), (751.0, 249.0));
    }

    #[test]
    fn the_gap_never_makes_a_width_negative() {
        let narrow = pane_page(0.5, 800.0, &[0.5], 1);
        assert_eq!(narrow.width, 0.0);
    }
}
