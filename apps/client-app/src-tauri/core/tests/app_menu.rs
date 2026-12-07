use rumo_client_core::opening::{MENU_SHOW_SERVERS, is_show_servers};
use rumo_client_core::shortcuts;
use rumo_client_core::zoom::{self, MenuEntry, VIEW_MENU};

fn visible() -> Vec<&'static MenuEntry> {
    VIEW_MENU
        .iter()
        .filter(|entry| !entry.hidden_duplicate)
        .collect()
}

#[test]
fn client_app_058_view_lists_each_visible_title_once_in_order() {
    let titles: Vec<&str> = visible().iter().map(|entry| entry.title).collect();
    assert_eq!(titles, ["Zoom In", "Zoom Out", "Actual Size"]);
}

#[test]
fn client_app_058_the_hidden_duplicate_zooms_like_a_visible_entry_on_its_own_key() {
    let hidden: Vec<&MenuEntry> = VIEW_MENU
        .iter()
        .filter(|entry| entry.hidden_duplicate)
        .collect();
    assert_eq!(hidden.len(), 1);
    let duplicate = hidden[0];

    let twin = visible()
        .into_iter()
        .find(|entry| entry.title == duplicate.title)
        .expect("a visible entry carries the duplicate's title");
    assert_eq!(
        zoom::from_menu_id(duplicate.id),
        zoom::from_menu_id(twin.id)
    );
    assert!(
        VIEW_MENU
            .iter()
            .filter(|entry| entry.accelerator == duplicate.accelerator)
            .count()
            == 1
    );

    for entry in VIEW_MENU {
        assert!(
            zoom::from_menu_id(entry.id).is_some(),
            "{} maps to a zoom step",
            entry.id
        );
    }
}

#[test]
fn client_app_059_the_servers_item_shows_the_server_list_and_is_no_zoom_or_tab_action() {
    assert!(is_show_servers(MENU_SHOW_SERVERS));
    assert!(!is_show_servers("close-tab"));
    assert_eq!(zoom::from_menu_id(MENU_SHOW_SERVERS), None);
    assert_eq!(shortcuts::from_menu_id(MENU_SHOW_SERVERS), None);
    assert!(VIEW_MENU.iter().all(|entry| entry.id != MENU_SHOW_SERVERS));
}
