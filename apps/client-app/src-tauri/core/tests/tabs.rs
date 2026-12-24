use rumo_client_core::shortcuts::{
    Action, Key, MENU_CLOSE_TAB, MENU_NEXT_TAB, MENU_PREVIOUS_TAB, from_key, from_menu_id,
    menu_select_id,
};
use rumo_client_core::tabs::{
    Effect, HOME, MAX_LABEL_CHARS, MAX_TABS, OpenableKind, Page, PageKind, Route, TabId, Tabs,
    classify, label_from_title,
};

fn opened(paths: &[&str]) -> Tabs {
    let mut tabs = Tabs::new();
    for path in paths {
        tabs.open(path);
    }
    tabs
}

fn ids(tabs: &Tabs) -> Vec<TabId> {
    tabs.tabs().iter().map(|tab| tab.id).collect()
}

fn paths(tabs: &Tabs) -> Vec<String> {
    tabs.tabs().iter().map(|tab| tab.path.clone()).collect()
}

fn create(tab: TabId, path: &str) -> Effect {
    Effect::CreateWebview {
        tab,
        path: path.to_owned(),
    }
}

#[test]
fn client_app_017_home_never_closes_and_never_leaves_the_board() {
    let mut tabs = opened(&["/backlog"]);
    assert_eq!(
        tabs.select(HOME),
        vec![
            Effect::Hide(1),
            Effect::Show(HOME),
            Effect::UpdateBar,
            Effect::WriteTabFile,
        ]
    );

    assert_eq!(tabs.close(HOME), vec![]);
    assert_eq!(tabs.middle_close(HOME), vec![]);
    assert_eq!(tabs.close_selected(), vec![]);
    assert_eq!(tabs.apply(Action::CloseTab), vec![]);
    assert_eq!(tabs.selected(), HOME);
    assert_eq!(ids(&tabs), vec![HOME, 1]);

    let effects = tabs.route(HOME, "/tasks/abc");
    assert_eq!(
        effects[0],
        Effect::Navigate {
            tab: HOME,
            path: "/".to_owned(),
        }
    );
    assert!(effects.contains(&create(2, "/tasks/abc")));
    assert_eq!(tabs.tabs()[0].path, "/");
    assert_eq!(tabs.selected(), 2);

    let mut only_home = Tabs::new();
    assert_eq!(only_home.close_selected(), vec![]);
    assert_eq!(only_home.view()[0].tabs.len(), 1);
    assert!(only_home.view()[0].tabs[0].home);
}

#[test]
fn client_app_018_leaving_home_opens_a_tab_or_selects_the_existing_one() {
    let mut tabs = Tabs::new();
    for (index, path) in [
        "/backlog",
        "/automation",
        "/tasks/t-0",
        "/settings",
        "/tasks/t-1",
    ]
    .iter()
    .enumerate()
    {
        let id = index as TabId + 1;
        assert_eq!(
            tabs.open(path),
            vec![
                create(id, path),
                Effect::Hide(if index == 0 { HOME } else { id - 1 }),
                Effect::Show(id),
                Effect::UpdateBar,
                Effect::WriteTabFile,
            ]
        );
        assert_eq!(tabs.selected(), id);
    }
    assert_eq!(tabs.tabs().len(), 6);

    assert_eq!(
        tabs.open("/backlog"),
        vec![
            Effect::Hide(5),
            Effect::Show(1),
            Effect::UpdateBar,
            Effect::WriteTabFile,
        ]
    );
    assert_eq!(tabs.tabs().len(), 6);
    assert_eq!(tabs.selected(), 1);

    assert_eq!(tabs.open("/"), tabs_select_home_effects(1));
    assert_eq!(tabs.selected(), HOME);
    assert_eq!(tabs.open("/approve"), vec![]);
    assert_eq!(tabs.open("/tasks/"), vec![]);
    assert_eq!(tabs.open("/tasks/a/b"), vec![]);
    assert_eq!(tabs.open("//evil.example.test/backlog"), vec![]);
    assert_eq!(tabs.open("/backlog\n"), vec![]);
    assert_eq!(tabs.tabs().len(), 6);
}

fn tabs_select_home_effects(from: TabId) -> Vec<Effect> {
    vec![
        Effect::Hide(from),
        Effect::Show(HOME),
        Effect::UpdateBar,
        Effect::WriteTabFile,
    ]
}

#[test]
fn client_app_018_query_does_not_make_a_new_page() {
    let mut tabs = opened(&["/tasks/t-1"]);
    tabs.select(HOME);

    let effects = tabs.open("/tasks/t-1?transcript=1");
    assert_eq!(
        effects,
        vec![
            Effect::Hide(HOME),
            Effect::Show(1),
            Effect::UpdateBar,
            Effect::WriteTabFile,
        ]
    );
    assert_eq!(tabs.tabs().len(), 2);

    tabs.select(HOME);
    tabs.open("/tasks/t-1/");
    tabs.open("/tasks/t-1#top");
    assert_eq!(tabs.tabs().len(), 2);

    tabs.open("/tasks/t-2");
    assert_eq!(tabs.tabs().len(), 3);
}

#[test]
fn client_app_018_a_settings_tab_is_taken_to_the_requested_page() {
    let mut tabs = opened(&["/settings/account"]);
    tabs.select(HOME);

    assert_eq!(
        tabs.open("/settings/machines"),
        vec![
            Effect::Navigate {
                tab: 1,
                path: "/settings/machines".to_owned(),
            },
            Effect::Hide(HOME),
            Effect::Show(1),
            Effect::UpdateBar,
            Effect::WriteTabFile,
        ]
    );
    assert_eq!(paths(&tabs), vec!["/", "/settings/machines"]);
    assert_eq!(tabs.tabs().len(), 2);

    tabs.select(HOME);
    assert_eq!(
        tabs.open("/settings"),
        vec![
            Effect::Hide(HOME),
            Effect::Show(1),
            Effect::UpdateBar,
            Effect::WriteTabFile,
        ]
    );
    assert_eq!(paths(&tabs), vec!["/", "/settings/machines"]);

    tabs.select(HOME);
    assert_eq!(tabs.open("/settings/machines").len(), 4);
}

#[test]
fn client_app_019_navigation_in_a_tab_is_in_place_and_board_closes_the_tab() {
    let mut tabs = opened(&["/backlog", "/tasks/t-1"]);

    assert_eq!(
        tabs.route(2, "/tasks/t-1?transcript=1"),
        vec![Effect::WriteTabFile]
    );
    assert_eq!(tabs.route(2, "/tasks/t-1?transcript=1"), vec![]);
    assert_eq!(tabs.tabs().len(), 3);

    tabs.title(2, "Fix login · Rumo", None);
    assert_eq!(
        tabs.route(2, "/automation"),
        vec![Effect::UpdateBar, Effect::WriteTabFile]
    );
    assert_eq!(tabs.tabs()[2].path, "/automation");
    assert_eq!(tabs.tabs()[2].label, "Automation");
    assert_eq!(tabs.tabs().len(), 3);

    assert_eq!(
        tabs.route(2, "/"),
        vec![
            Effect::Close(2),
            Effect::Show(HOME),
            Effect::UpdateBar,
            Effect::WriteTabFile,
        ]
    );
    assert_eq!(ids(&tabs), vec![HOME, 1]);
    assert_eq!(tabs.selected(), HOME);

    assert_eq!(tabs.route(99, "/"), vec![]);
    assert_eq!(tabs.route(HOME, "/"), vec![]);
}

#[test]
fn client_app_019_cmd_click_opens_a_new_tab_from_any_tab() {
    let mut tabs = opened(&["/backlog", "/tasks/t-1"]);
    tabs.select(1);

    let effects = tabs.open("/settings");
    assert_eq!(effects[0], create(3, "/settings"));
    assert_eq!(tabs.selected(), 3);
    assert_eq!(
        paths(&tabs),
        vec!["/", "/backlog", "/tasks/t-1", "/settings"]
    );

    tabs.select(HOME);
    tabs.open("/automation");
    assert_eq!(tabs.tabs().len(), 5);
    assert_eq!(tabs.tabs()[4].path, "/automation");
}

#[test]
fn client_app_020_sign_in_and_expiry_pages_stay_in_their_tab() {
    for path in [
        "/approve",
        "/approve?code=1",
        "/auth/login",
        "/auth/expired",
        "/unknown",
        "/backlogs",
    ] {
        assert_eq!(classify(path), Route::Stay, "{path}");
        let mut tabs = opened(&["/tasks/t-1"]);
        assert_eq!(tabs.route(1, path), vec![], "{path}");
        assert_eq!(tabs.tabs().len(), 2);
        assert_eq!(tabs.tabs()[1].path, "/tasks/t-1");
        assert_eq!(tabs.selected(), 1);

        assert_eq!(tabs.route(HOME, path), vec![], "{path}");
        assert_eq!(tabs.tabs()[0].path, "/");
        assert_eq!(tabs.tabs().len(), 2);
    }
    assert_eq!(classify("/"), Route::Home);
    assert_eq!(classify("/?x=1"), Route::Home);
    assert_eq!(classify("/tasks/a_b-9"), Route::Page(Page::Task));
    assert_eq!(classify("/settings/"), Route::Page(Page::Settings));
    assert_eq!(
        classify("/settings/machines/x"),
        Route::Page(Page::Settings)
    );
    assert_eq!(classify("/settingsx"), Route::Stay);
}

#[test]
fn client_app_021_a_twenty_first_tab_does_not_open() {
    let mut tabs = Tabs::new();
    for number in 0..MAX_TABS {
        let effects = tabs.open(&format!("/tasks/t-{number}"));
        assert!(effects.contains(&Effect::WriteTabFile));
    }
    assert_eq!(tabs.tabs().len(), MAX_TABS + 1);
    let selected = tabs.selected();

    assert_eq!(tabs.open("/tasks/one-more"), vec![Effect::LimitReached]);
    assert_eq!(tabs.tabs().len(), MAX_TABS + 1);
    assert_eq!(tabs.selected(), selected);

    assert_eq!(tabs.open("/tasks/t-0")[0], Effect::Hide(selected));
    assert_eq!(tabs.tabs().len(), MAX_TABS + 1);

    tabs.close(selected);
    assert!(tabs.open("/tasks/one-more").contains(&Effect::WriteTabFile));
    assert_eq!(tabs.open("/tasks/another"), vec![Effect::LimitReached]);
}

#[test]
fn client_app_023_label_strips_the_suffix_caps_at_200_and_falls_back_to_a_path_label() {
    assert_eq!(
        label_from_title("Fix login · Rumo").as_deref(),
        Some("Fix login")
    );
    assert_eq!(
        label_from_title("  Fix login  ").as_deref(),
        Some("Fix login")
    );
    assert_eq!(label_from_title("Rumo"), None);
    assert_eq!(label_from_title(" · Rumo"), None);
    assert_eq!(label_from_title("   "), None);

    let exact = "x".repeat(MAX_LABEL_CHARS);
    assert_eq!(label_from_title(&exact).as_deref(), Some(exact.as_str()));
    let long = format!("{} · Rumo", "é".repeat(MAX_LABEL_CHARS + 50));
    let capped = label_from_title(&long).unwrap();
    assert_eq!(capped.chars().count(), MAX_LABEL_CHARS);
    assert!(capped.ends_with('…'));

    let mut tabs = opened(&["/backlog", "/tasks/t-1"]);
    assert_eq!(tabs.tabs()[1].label, "List");
    assert_eq!(tabs.tabs()[2].label, "Task");
    assert_eq!(
        tabs.title(2, "Fix login · Rumo", None),
        vec![Effect::UpdateBar]
    );
    assert_eq!(tabs.tabs()[2].label, "Fix login");
    assert_eq!(tabs.title(2, "Fix login · Rumo", None), vec![]);
    assert_eq!(tabs.title(2, "Rumo", None), vec![Effect::UpdateBar]);
    assert_eq!(tabs.tabs()[2].label, "Task");
    assert_eq!(tabs.title(HOME, "Anything", None), vec![]);
    assert_eq!(tabs.title(99, "Anything", None), vec![]);
    assert_eq!(tabs.view()[0].tabs[0].label, "Board");
}

#[test]
fn client_app_025_shortcuts_close_select_and_cycle_one_tab_per_press() {
    let mut tabs = opened(&["/backlog", "/automation", "/settings"]);
    assert_eq!(tabs.selected(), 3);

    assert_eq!(
        tabs.apply(Action::Next),
        vec![
            Effect::Hide(3),
            Effect::Show(HOME),
            Effect::UpdateBar,
            Effect::WriteTabFile,
        ]
    );
    assert_eq!(tabs.selected(), HOME);
    tabs.apply(Action::Previous);
    assert_eq!(tabs.selected(), 3);
    tabs.apply(Action::Previous);
    assert_eq!(tabs.selected(), 2);
    tabs.apply(Action::Next);
    tabs.apply(Action::Next);
    assert_eq!(tabs.selected(), HOME);

    tabs.apply(Action::Select(3));
    assert_eq!(tabs.selected(), 2);
    tabs.apply(Action::Select(1));
    assert_eq!(tabs.selected(), HOME);
    assert_eq!(tabs.apply(Action::Select(9)), vec![]);
    assert_eq!(tabs.apply(Action::Select(5)), vec![]);
    assert_eq!(tabs.apply(Action::Select(0)), vec![]);
    assert_eq!(tabs.selected(), HOME);

    tabs.select(2);
    let effects = tabs.apply(Action::CloseTab);
    assert_eq!(
        effects,
        vec![
            Effect::Close(2),
            Effect::Show(3),
            Effect::UpdateBar,
            Effect::WriteTabFile,
        ]
    );
    assert_eq!(tabs.selected(), 3);
    tabs.apply(Action::CloseTab);
    assert_eq!(tabs.selected(), 1);
    tabs.apply(Action::CloseTab);
    assert_eq!(tabs.selected(), HOME);
    assert_eq!(tabs.apply(Action::CloseTab), vec![]);
    assert_eq!(tabs.apply(Action::Next), vec![]);
    assert_eq!(tabs.apply(Action::Previous), vec![]);

    let mut tabs = opened(&["/backlog", "/settings"]);
    assert_eq!(
        tabs.middle_close(1),
        vec![Effect::Close(1), Effect::UpdateBar, Effect::WriteTabFile,]
    );
    assert_eq!(tabs.selected(), 2);

    let key = |text| Key {
        key: text,
        ..Key::default()
    };
    assert_eq!(
        from_key(&Key {
            meta: true,
            ..key("w")
        }),
        Some(Action::CloseTab)
    );
    assert_eq!(
        from_key(&Key {
            meta: true,
            ..key("W")
        }),
        Some(Action::CloseTab)
    );
    assert_eq!(
        from_key(&Key {
            meta: true,
            ..key("1")
        }),
        Some(Action::Select(1))
    );
    assert_eq!(
        from_key(&Key {
            meta: true,
            ..key("9")
        }),
        Some(Action::Select(9))
    );
    assert_eq!(
        from_key(&Key {
            meta: true,
            ..key("0")
        }),
        None
    );
    assert_eq!(
        from_key(&Key {
            meta: true,
            ..key("12")
        }),
        None
    );
    assert_eq!(
        from_key(&Key {
            ctrl: true,
            ..key("Tab")
        }),
        Some(Action::Next)
    );
    assert_eq!(
        from_key(&Key {
            ctrl: true,
            shift: true,
            ..key("Tab")
        }),
        Some(Action::Previous)
    );
    assert_eq!(
        from_key(&Key {
            ctrl: true,
            repeat: true,
            ..key("Tab")
        }),
        None
    );
    assert_eq!(
        from_key(&Key {
            meta: true,
            repeat: true,
            ..key("w")
        }),
        None
    );
    assert_eq!(
        from_key(&Key {
            meta: true,
            shift: true,
            ..key("w")
        }),
        None
    );
    assert_eq!(
        from_key(&Key {
            meta: true,
            alt: true,
            ..key("1")
        }),
        None
    );
    assert_eq!(from_key(&key("Tab")), None);
    assert_eq!(from_key(&key("w")), None);
    assert_eq!(
        from_key(&Key {
            meta: true,
            ..key("Tab")
        }),
        None
    );

    assert_eq!(from_menu_id(MENU_CLOSE_TAB), Some(Action::CloseTab));
    assert_eq!(from_menu_id(MENU_NEXT_TAB), Some(Action::Next));
    assert_eq!(from_menu_id(MENU_PREVIOUS_TAB), Some(Action::Previous));
    for position in 1..=9 {
        assert_eq!(
            from_menu_id(&menu_select_id(position)),
            Some(Action::Select(position))
        );
    }
    assert_eq!(from_menu_id(&menu_select_id(10)), None);
    assert_eq!(from_menu_id(&menu_select_id(0)), None);
    assert_eq!(from_menu_id("tab-select-x"), None);
    assert_eq!(from_menu_id("quit"), None);
}

#[test]
fn client_app_025_closing_a_tab_loads_an_unloaded_neighbour_only() {
    let mut tabs = Tabs::restore(["/backlog", "/automation", "/settings"], 0);
    assert_eq!(tabs.selected(), HOME);
    assert_eq!(
        tabs.select(2),
        vec![
            create(2, "/automation"),
            Effect::Hide(HOME),
            Effect::Show(2),
            Effect::UpdateBar,
            Effect::WriteTabFile,
        ]
    );
    assert_eq!(
        tabs.close(2),
        vec![
            Effect::Close(2),
            create(3, "/settings"),
            Effect::Show(3),
            Effect::UpdateBar,
            Effect::WriteTabFile,
        ]
    );
    assert_eq!(tabs.close(1), vec![Effect::UpdateBar, Effect::WriteTabFile]);
    assert_eq!(tabs.selected(), 3);
}

#[test]
fn client_app_019_a_background_tab_reaching_the_board_closes_without_moving_the_selection() {
    let mut tabs = opened(&["/backlog", "/tasks/t-1"]);
    tabs.select(1);

    assert_eq!(
        tabs.route(2, "/"),
        vec![Effect::Close(2), Effect::UpdateBar, Effect::WriteTabFile]
    );
    assert_eq!(tabs.selected(), 1);
    assert_eq!(ids(&tabs), vec![HOME, 1]);
}

#[test]
fn client_app_017_every_settings_path_is_one_settings_tab_and_tasks_stay_per_path() {
    let mut tabs = opened(&["/settings", "/backlog"]);
    assert_eq!(tabs.open("/settings/machines")[1], Effect::Hide(2));
    assert_eq!(tabs.selected(), 1);
    tabs.select(2);
    assert_eq!(tabs.open("/settings/machines/x")[1], Effect::Hide(2));
    assert_eq!(ids(&tabs), vec![HOME, 1, 2]);
    assert_eq!(tabs.tabs()[1].path, "/settings/machines/x");

    tabs.open("/tasks/a");
    tabs.open("/tasks/b");
    assert_eq!(ids(&tabs), vec![HOME, 1, 2, 3, 4]);
    assert_eq!(tabs.open("/tasks/a?x=1")[0], Effect::Hide(4));
    assert_eq!(tabs.selected(), 3);
    assert_eq!(ids(&tabs), vec![HOME, 1, 2, 3, 4]);
}

#[test]
fn client_app_017_a_tab_moving_within_settings_keeps_its_identity() {
    let mut tabs = opened(&["/settings"]);
    assert_eq!(
        tabs.route(1, "/settings/machines"),
        vec![Effect::WriteTabFile]
    );
    assert_eq!(tabs.tabs()[1].path, "/settings/machines");
    assert_eq!(tabs.tabs()[1].kind, PageKind::Settings);
}

#[test]
fn client_app_017_the_view_names_the_kind_of_each_tab() {
    let tabs = opened(&["/list", "/automation", "/settings", "/tasks/t-1"]);
    let kinds: Vec<PageKind> = tabs.view()[0].tabs.iter().map(|tab| tab.kind).collect();
    assert_eq!(
        kinds,
        vec![
            PageKind::Board,
            PageKind::List,
            PageKind::Automation,
            PageKind::Settings,
            PageKind::Task,
        ]
    );
    assert_eq!(
        serde_json::to_value(PageKind::Automation).unwrap(),
        serde_json::json!("automation")
    );
}

#[test]
fn client_app_053_a_saved_schedules_path_is_the_automation_tab() {
    let mut tabs = opened(&["/schedules"]);
    assert_eq!(tabs.tabs()[1].kind, PageKind::Automation);
    assert_eq!(tabs.tabs()[1].label, "Automation");

    tabs.route(1, "/automation");
    assert_eq!(tabs.tabs().len(), 2);
    assert_eq!(tabs.tabs()[1].kind, PageKind::Automation);
}

#[test]
fn client_app_021_the_layout_reports_full_exactly_when_a_page_would_not_open() {
    let mut tabs = Tabs::new();
    for number in 0..MAX_TABS - 1 {
        tabs.open(&format!("/tasks/t-{number}"));
    }
    assert!(!tabs.layout().full);
    assert_ne!(tabs.open("/backlog"), vec![Effect::LimitReached]);

    let mut tabs = Tabs::new();
    for number in 0..MAX_TABS {
        tabs.open(&format!("/tasks/t-{number}"));
    }
    assert!(tabs.layout().full);
    assert_eq!(
        tabs.open_kind(OpenableKind::List),
        vec![Effect::LimitReached]
    );
}

#[test]
fn client_app_023_the_attention_mark_follows_the_page_report_and_not_the_other_paths() {
    let mut tabs = opened(&["/tasks/t-1", "/backlog"]);
    let marked = |tabs: &Tabs| {
        tabs.view()[0]
            .tabs
            .iter()
            .map(|tab| tab.attention)
            .collect::<Vec<_>>()
    };
    assert_eq!(marked(&tabs), vec![false, false, false]);

    assert_eq!(
        tabs.title(1, "Fix login · Rumo", Some(true)),
        vec![Effect::UpdateBar]
    );
    assert_eq!(marked(&tabs), vec![false, true, false]);
    assert_eq!(tabs.title(1, "Fix login · Rumo", Some(true)), vec![]);

    assert_eq!(tabs.title(1, "Fix login · Rumo", None), vec![]);
    assert_eq!(marked(&tabs), vec![false, true, false]);

    assert_eq!(
        tabs.title(1, "Fix login · Rumo", Some(false)),
        vec![Effect::UpdateBar]
    );
    assert_eq!(marked(&tabs), vec![false, false, false]);

    assert_eq!(tabs.title(HOME, "Anything", Some(true)), vec![]);
    assert_eq!(marked(&tabs), vec![false, false, false]);

    tabs.title(1, "Fix login · Rumo", Some(true));
    tabs.route(1, "/tasks/t-1?transcript=1");
    assert_eq!(marked(&tabs), vec![false, true, false]);
    tabs.route(1, "/tasks/t-2");
    assert_eq!(marked(&tabs), vec![false, false, false]);
}

#[test]
fn client_app_060_the_list_page_and_the_two_it_replaces_are_one_kind_of_tab() {
    for path in ["/list", "/list?status=closed", "/backlog", "/closed"] {
        assert_eq!(classify(path), Route::Page(Page::List), "{path}");
    }
    assert_eq!(classify("/lists"), Route::Stay);
    let tabs = opened(&["/closed"]);
    assert_eq!(tabs.tabs()[1].label, "List");
    assert_eq!(tabs.tabs()[1].kind, PageKind::List);
}

#[test]
fn client_app_061_a_saved_backlog_tab_and_closed_tab_come_back_as_two_list_tabs() {
    let tabs = Tabs::restore(["/backlog", "/closed"], 0);

    assert_eq!(paths(&tabs), vec!["/", "/backlog", "/closed"]);
    assert_eq!(tabs.tabs()[1].kind, PageKind::List);
    assert_eq!(tabs.tabs()[2].kind, PageKind::List);
}

#[test]
fn client_app_062_a_link_to_a_filtered_list_takes_the_list_tab_there() {
    let mut tabs = opened(&["/list", "/automation"]);
    let effects = tabs.open("/list?status=proposals");

    assert_eq!(
        effects[0],
        Effect::Navigate {
            tab: 1,
            path: "/list?status=proposals".to_owned()
        }
    );
    assert_eq!(tabs.selected(), 1);
    assert_eq!(tabs.tabs().len(), 3);
}

#[test]
fn client_app_062_the_menu_and_the_bare_list_keep_the_filter_of_the_list_tab() {
    let mut tabs = opened(&["/list?status=todo", "/automation"]);
    tabs.open_kind(OpenableKind::List);
    assert_eq!(tabs.selected(), 1);
    tabs.open("/automation");
    tabs.open("/list");

    assert_eq!(tabs.selected(), 1);
    assert_eq!(tabs.tabs()[1].path, "/list?status=todo");
}

#[test]
fn client_app_062_with_two_list_tabs_the_one_already_there_is_selected() {
    let mut tabs = Tabs::restore(["/backlog", "/closed"], 0);
    let effects = tabs.open("/closed");

    assert_eq!(tabs.selected(), 2);
    assert!(
        effects
            .iter()
            .all(|effect| !matches!(effect, Effect::Navigate { .. }))
    );
}
