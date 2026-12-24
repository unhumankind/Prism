//! The choices that the tray menu offers. Start at login is none of them: Settings has it, and the entry's `set` line carries it.
//! Clauses are those of the app-links contract.

use prism_desktop_core::MenuItem;

// The match names every choice, so it compiles only while the crate offers exactly these.
fn text(item: MenuItem) -> &'static str {
    match item {
        MenuItem::Waiting => "questions wait",
        MenuItem::Running => "sessions run",
        MenuItem::Open => "Open Prism",
        MenuItem::Settings => "Settings…",
        MenuItem::Quit => "Quit Prism",
        MenuItem::StartServer => "Start Prism's server",
    }
}

#[test]
fn menu_2_the_menu_offers_no_choice_of_start_at_login() {
    let items = [MenuItem::Waiting, MenuItem::Running, MenuItem::Open, MenuItem::Settings, MenuItem::Quit, MenuItem::StartServer];
    assert!(items.into_iter().all(|item| !text(item).contains("login")));
}
