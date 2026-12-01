pub const DISMISS_CLICK_MS: u64 = 300;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Anchor {
    pub pane: usize,
    pub left: f64,
    pub bottom: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CloseReason {
    Choice,
    Escape,
    Dismiss,
    Layout,
}

impl CloseReason {
    pub fn restores_focus(self) -> bool {
        self == Self::Escape
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Press {
    Open,
    Close,
    Ignore,
}

#[derive(Default)]
pub struct MenuSlot {
    open: Option<Anchor>,
    dismissed: Option<(usize, u64)>,
}

impl MenuSlot {
    pub fn open(&self) -> Option<Anchor> {
        self.open
    }

    pub fn press(&self, pane: usize, now_ms: u64) -> Press {
        match (self.open, self.dismissed) {
            (Some(shown), _) if shown.pane == pane => Press::Close,
            (Some(_), _) => Press::Open,
            (None, Some((dismissed, at)))
                if dismissed == pane && now_ms.saturating_sub(at) < DISMISS_CLICK_MS =>
            {
                Press::Ignore
            }
            (None, _) => Press::Open,
        }
    }

    pub fn opened(&mut self, anchor: Anchor) {
        self.open = Some(anchor);
        self.dismissed = None;
    }

    pub fn closed(&mut self, reason: CloseReason, now_ms: u64) -> Option<Anchor> {
        let shown = self.open.take()?;
        if reason == CloseReason::Dismiss {
            self.dismissed = Some((shown.pane, now_ms));
        }
        Some(shown)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn anchor(pane: usize) -> Anchor {
        Anchor {
            pane,
            left: 10.0,
            bottom: 30.0,
        }
    }

    #[test]
    fn a_press_on_the_add_button_of_the_shown_menu_closes_it() {
        let mut slot = MenuSlot::default();
        assert_eq!(slot.press(0, 0), Press::Open);
        slot.opened(anchor(0));
        assert_eq!(slot.press(0, 10), Press::Close);
    }

    #[test]
    fn a_press_on_another_pane_replaces_the_menu() {
        let mut slot = MenuSlot::default();
        slot.opened(anchor(0));
        assert_eq!(slot.press(1, 10), Press::Open);
    }

    #[test]
    fn the_click_that_dismissed_the_menu_by_blur_does_not_reopen_it() {
        let mut slot = MenuSlot::default();
        slot.opened(anchor(1));
        assert_eq!(slot.closed(CloseReason::Dismiss, 1_000), Some(anchor(1)));
        assert_eq!(slot.press(1, 1_000 + DISMISS_CLICK_MS - 1), Press::Ignore);
        assert_eq!(slot.press(1, 1_000 + DISMISS_CLICK_MS), Press::Open);
        assert_eq!(slot.press(0, 1_050), Press::Open);
    }

    #[test]
    fn opening_again_forgets_an_earlier_dismissal() {
        let mut slot = MenuSlot::default();
        slot.opened(anchor(0));
        slot.closed(CloseReason::Dismiss, 1_000);
        slot.opened(anchor(0));
        slot.closed(CloseReason::Escape, 1_020);
        assert_eq!(slot.press(0, 1_030), Press::Open);
    }

    #[test]
    fn only_a_dismissal_by_blur_blocks_the_next_press() {
        for reason in [
            CloseReason::Choice,
            CloseReason::Escape,
            CloseReason::Layout,
        ] {
            let mut slot = MenuSlot::default();
            slot.opened(anchor(0));
            slot.closed(reason, 1_000);
            assert_eq!(slot.press(0, 1_001), Press::Open, "{reason:?}");
        }
    }

    #[test]
    fn closing_a_menu_that_is_not_shown_reports_nothing() {
        let mut slot = MenuSlot::default();
        assert_eq!(slot.closed(CloseReason::Dismiss, 5), None);
        assert_eq!(slot.press(0, 6), Press::Open);
    }

    #[test]
    fn only_escape_returns_focus_to_the_add_button() {
        assert!(CloseReason::Escape.restores_focus());
        for reason in [
            CloseReason::Choice,
            CloseReason::Dismiss,
            CloseReason::Layout,
        ] {
            assert!(!reason.restores_focus(), "{reason:?}");
        }
    }
}
