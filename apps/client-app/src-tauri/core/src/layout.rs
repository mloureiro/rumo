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

pub const MENU_WIDTH: f64 = 220.0;
pub const MENU_WIDTH_FULL: f64 = 240.0;
const MENU_EDGE_GAP: f64 = 4.0;
const MENU_ANCHOR_GAP: f64 = 2.0;

pub fn menu_width(full: bool) -> f64 {
    if full { MENU_WIDTH_FULL } else { MENU_WIDTH }
}

pub fn menu_bounds(
    window_width: f64,
    window_height: f64,
    anchor_left: f64,
    anchor_bottom: f64,
    width: f64,
    height: f64,
) -> Bounds {
    let furthest = (window_width - width - MENU_EDGE_GAP).max(MENU_EDGE_GAP);
    let top = anchor_bottom + MENU_ANCHOR_GAP;
    Bounds {
        x: anchor_left.clamp(MENU_EDGE_GAP, furthest),
        y: top,
        width,
        height: height.min(window_height - top - MENU_EDGE_GAP).max(0.0),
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

    #[test]
    fn the_menu_hangs_two_pixels_under_the_anchor_and_starts_at_its_left_edge() {
        let menu = menu_bounds(1280.0, 860.0, 300.0, 30.0, menu_width(false), 180.0);
        assert_eq!(
            menu,
            Bounds {
                x: 300.0,
                y: 32.0,
                width: 220.0,
                height: 180.0
            }
        );
    }

    #[test]
    fn the_menu_is_wider_at_the_tab_limit() {
        assert_eq!(menu_width(false), 220.0);
        assert_eq!(menu_width(true), 240.0);
    }

    #[test]
    fn the_menu_stays_four_pixels_inside_the_window_on_both_sides() {
        let right = menu_bounds(500.0, 600.0, 450.0, 30.0, 220.0, 100.0);
        assert_eq!(right.x, 276.0);
        let left = menu_bounds(500.0, 600.0, -10.0, 30.0, 220.0, 100.0);
        assert_eq!(left.x, 4.0);
        let narrow = menu_bounds(200.0, 600.0, 50.0, 30.0, 220.0, 100.0);
        assert_eq!(narrow.x, 4.0);
    }

    #[test]
    fn the_menu_is_cut_to_the_room_under_the_anchor() {
        let short = menu_bounds(1280.0, 100.0, 10.0, 30.0, 220.0, 300.0);
        assert_eq!(short.height, 64.0);
        let none = menu_bounds(1280.0, 20.0, 10.0, 30.0, 220.0, 300.0);
        assert_eq!(none.height, 0.0);
    }
}
