// The desktop shell's behavior as a driver with no window and no process: events go in, effects come out, and the Tauri glue only
// turns platform events into events and effects into platform calls. A fake entry here is the JSON lines the real entry sends.
// Clauses are those of the local-alpha contract.

use prism_desktop_core::{Effect, Event, Launch, MenuItem, MenuState, Notice, Settings, Shell};
use serde_json::{json, Value};
use std::path::PathBuf;

const ROOT: &str = "http://127.0.0.1:47613/session/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg/";

fn launch(hidden: bool) -> Launch {
    Launch { node: PathBuf::from("/app/node/bin/node"), entry: PathBuf::from("/app/server/dist/server/desktop-entry.mjs"), home: PathBuf::from("/home/person"), hidden }
}

fn settings(open_at_login: bool, last_place: Option<&str>) -> Settings {
    let mut settings = Settings::default();
    settings.open_at_login = open_at_login;
    settings.last_place = last_place.map(String::from);
    settings
}

fn line(value: Value) -> Event {
    Event::Line(value.to_string())
}

fn ready() -> Event {
    line(json!({ "type": "ready", "url": ROOT, "release": "0.42.0" }))
}

fn sent(effects: &[Effect]) -> Vec<Value> {
    effects.iter().filter_map(|effect| if let Effect::Send(value) = effect { Some(value.clone()) } else { None }).collect()
}

fn shown(effects: &[Effect]) -> Vec<String> {
    effects.iter().filter_map(|effect| if let Effect::ShowWindow { url } = effect { Some(url.clone()) } else { None }).collect()
}

fn menus(effects: &[Effect]) -> Vec<MenuState> {
    effects.iter().filter_map(|effect| if let Effect::Menu(state) = effect { Some(state.clone()) } else { None }).collect()
}

fn exits(effects: &[Effect]) -> bool {
    effects.iter().any(|effect| matches!(effect, Effect::Exit))
}

// Every effect the shell can ask for; a new kind of effect, such as one that ends a process, must be added to the contract first.
fn known(effect: &Effect) {
    match effect {
        Effect::Spawn { .. } | Effect::Send(_) | Effect::ShowWindow { .. } | Effect::FocusWindow | Effect::Menu(_) | Effect::RegisterLogin { .. } | Effect::SaveSettings(_) | Effect::Notify(_) | Effect::Exit => {}
    }
}

fn started(hidden: bool, settings: Settings) -> (Shell, Vec<Effect>) {
    let mut shell = Shell::new(settings, launch(hidden));
    let mut effects = shell.handle(Event::Start);
    effects.extend(shell.handle(ready()));
    effects.iter().for_each(known);
    (shell, effects)
}

#[test]
fn start_30_spawns_the_bundled_entry_with_the_home_folder_and_opens_the_last_place_once_ready() {
    let mut shell = Shell::new(settings(false, Some("w/0123456789abcdef/?artifact=roadmap")), launch(false));
    let start = shell.handle(Event::Start);
    assert!(start.contains(&Effect::Spawn { program: PathBuf::from("/app/node/bin/node"), args: vec!["/app/server/dist/server/desktop-entry.mjs".into()], cwd: PathBuf::from("/home/person") }));
    assert_eq!(menus(&start), vec![MenuState { status: None, start_server: false, open_at_login: false }]);
    assert!(start.contains(&Effect::RegisterLogin { enabled: false, args: vec!["--hidden".into()] }), "the registration follows desktop.json");
    assert!(sent(&start).is_empty(), "nothing is sent before ready");
    assert!(shown(&start).is_empty());
    let on_ready = shell.handle(ready());
    assert_eq!(sent(&on_ready), vec![json!({ "type": "desktop", "openAtLogin": false }), json!({ "type": "open", "place": "w/0123456789abcdef/?artifact=roadmap" })]);
    let url = format!("{ROOT}w/0123456789abcdef/?artifact=roadmap#write=grant");
    assert_eq!(shown(&shell.handle(line(json!({ "type": "open", "url": url })))), vec![url]);
}

#[test]
fn start_30_hidden_opens_no_window_and_a_missing_last_place_opens_the_root() {
    let (_, effects) = started(true, settings(true, Some("w/0123456789abcdef/")));
    assert_eq!(sent(&effects), vec![json!({ "type": "desktop", "openAtLogin": true })]);
    let (_, effects) = started(false, settings(false, None));
    assert_eq!(sent(&effects)[1], json!({ "type": "open", "place": null }));
}

#[test]
fn open_30_the_menu_and_a_second_start_focus_an_open_window_and_otherwise_open_the_last_place() {
    let (mut shell, _) = started(true, settings(false, Some("w/0123456789abcdef/")));
    for event in [Event::Menu(MenuItem::Open), Event::SecondInstance] {
        assert_eq!(sent(&shell.handle(event)), vec![json!({ "type": "open", "place": "w/0123456789abcdef/" })]);
    }
    shell.handle(Event::WindowOpened);
    assert_eq!(shell.handle(Event::Menu(MenuItem::Open)), vec![Effect::FocusWindow]);
    assert_eq!(shell.handle(Event::SecondInstance), vec![Effect::FocusWindow]);
}

#[test]
fn open_30_an_open_chosen_before_ready_is_sent_once_ready() {
    let mut shell = Shell::new(settings(false, None), launch(true));
    shell.handle(Event::Start);
    assert!(sent(&shell.handle(Event::Menu(MenuItem::Open))).is_empty());
    assert_eq!(sent(&shell.handle(ready())), vec![json!({ "type": "desktop", "openAtLogin": false }), json!({ "type": "open", "place": null })]);
}

#[test]
fn quit_30_a_quit_sent_before_ready_is_not_replaced_by_an_open_at_ready() {
    let place = "w/0123456789abcdef/?artifact=attention&item=a";
    // What the person chose before or after the quit does not matter: no open may follow the entry's confirmation.
    let chosen: [&[Event]; 5] = [
        &[Event::Menu(MenuItem::Quit)],
        &[Event::PlatformQuit],
        &[Event::Menu(MenuItem::Open), Event::Menu(MenuItem::Quit)],
        &[Event::NoticeChosen { place: place.into() }, Event::Menu(MenuItem::Quit)],
        &[Event::Menu(MenuItem::Quit), Event::Menu(MenuItem::Open), Event::NoticeChosen { place: place.into() }],
    ];
    for hidden in [false, true] {
        for events in chosen {
            let mut shell = Shell::new(settings(false, Some("w/0123456789abcdef/")), launch(hidden));
            shell.handle(Event::Start);
            let asked: Vec<Value> = events.iter().flat_map(|event| sent(&shell.handle(event.clone()))).collect();
            assert_eq!(asked, vec![json!({ "type": "quit" })], "{events:?}");
            assert_eq!(shell.handle(ready()), vec![Effect::Send(json!({ "type": "desktop", "openAtLogin": false }))], "hidden {hidden}, {events:?}");
            let url = format!("{ROOT}?desktop=quit#write=grant");
            let confirm = shell.handle(line(json!({ "type": "confirm", "url": url, "running": [{ "id": "launch-0123456789abcdef", "title": "export-retries", "project": "/work/exports" }] })));
            assert_eq!(shown(&confirm), vec![url], "the quit dialog is the last page shown");
            // The person kept Prism running: the answered quit holds back no later choice.
            assert_eq!(sent(&shell.handle(Event::Menu(MenuItem::Open))), vec![json!({ "type": "open", "place": "w/0123456789abcdef/" })]);
        }
    }
}

#[test]
fn quit_30_a_quit_lost_with_an_entry_that_stopped_does_not_hold_back_the_next_start() {
    let mut shell = Shell::new(settings(false, None), launch(false));
    shell.handle(Event::Start);
    shell.handle(Event::Menu(MenuItem::Quit));
    shell.handle(Event::EntryExited);
    shell.handle(Event::Menu(MenuItem::StartServer));
    assert_eq!(sent(&shell.handle(ready())), vec![json!({ "type": "desktop", "openAtLogin": false }), json!({ "type": "open", "place": null })]);
}

#[test]
fn notify_30_a_notice_chosen_before_ready_is_the_last_open_sent_at_ready() {
    let first = "w/0123456789abcdef/?artifact=attention&item=a";
    let last = "w/0123456789abcdef/?artifact=attention&item=b";
    for hidden in [false, true] {
        let mut shell = Shell::new(settings(false, Some("w/0123456789abcdef/")), launch(hidden));
        shell.handle(Event::Start);
        for place in [first, last] {
            assert!(sent(&shell.handle(Event::NoticeChosen { place: place.into() })).is_empty(), "nothing is sent before ready");
        }
        assert_eq!(sent(&shell.handle(ready())).last(), Some(&json!({ "type": "open", "place": last })), "hidden {hidden}");
    }
}

#[test]
fn restart_30_a_window_open_when_the_server_starts_again_moves_to_the_new_server() {
    for hidden in [true, false] {
        let (mut shell, _) = started(hidden, settings(false, Some("w/0123456789abcdef/")));
        shell.handle(Event::Menu(MenuItem::Open));
        shell.handle(line(json!({ "type": "open", "url": format!("{ROOT}w/0123456789abcdef/#write=grant") })));
        shell.handle(Event::WindowOpened);
        shell.handle(Event::EntryExited);
        shell.handle(Event::Menu(MenuItem::StartServer));
        let root = "http://127.0.0.1:50211/session/zyxwvutsrqponmlkjihgfedcba9876543210ZYXWVUTS/";
        let again = shell.handle(line(json!({ "type": "ready", "url": root, "release": "0.42.0" })));
        assert_eq!(sent(&again), vec![json!({ "type": "desktop", "openAtLogin": false }), json!({ "type": "open", "place": "w/0123456789abcdef/" })], "hidden {hidden}");
        let url = format!("{root}w/0123456789abcdef/#write=grant");
        assert_eq!(shown(&shell.handle(line(json!({ "type": "open", "url": url })))), vec![url]);
    }
}

#[test]
fn restart_30_a_hidden_start_whose_window_closed_opens_none_when_the_server_starts_again() {
    let (mut shell, _) = started(true, settings(false, None));
    shell.handle(Event::WindowOpened);
    shell.handle(Event::EntryExited);
    shell.handle(Event::WindowClosed { url: format!("{ROOT}w/0123456789abcdef/") });
    shell.handle(Event::Menu(MenuItem::StartServer));
    assert_eq!(sent(&shell.handle(ready())), vec![json!({ "type": "desktop", "openAtLogin": false })]);
}

#[test]
fn close_30_closing_the_last_window_remembers_its_place_and_keeps_running() {
    let (mut shell, _) = started(false, settings(false, None));
    shell.handle(Event::WindowOpened);
    let closed = shell.handle(Event::WindowClosed { url: format!("{ROOT}w/0123456789abcdef/?artifact=attention#write=x") });
    assert!(!exits(&closed));
    assert!(sent(&closed).is_empty(), "closing the window does not stop the server");
    let saved: Vec<&Settings> = closed.iter().filter_map(|effect| if let Effect::SaveSettings(settings) = effect { Some(settings) } else { None }).collect();
    assert_eq!(saved.len(), 1);
    assert_eq!(saved[0].last_place.as_deref(), Some("w/0123456789abcdef/?artifact=attention"));
    assert_eq!(sent(&shell.handle(Event::Menu(MenuItem::Open))), vec![json!({ "type": "open", "place": "w/0123456789abcdef/?artifact=attention" })]);
    shell.handle(Event::WindowOpened);
    let quit_page = shell.handle(Event::WindowClosed { url: format!("{ROOT}?desktop=quit") });
    assert!(!quit_page.iter().any(|effect| matches!(effect, Effect::SaveSettings(_))), "the quit place is never remembered");
}

#[test]
fn show_30_a_show_line_opens_its_url() {
    let (mut shell, _) = started(true, settings(false, None));
    let url = format!("{ROOT}w/0123456789abcdef/?artifact=roadmap#write=grant");
    assert_eq!(shown(&shell.handle(line(json!({ "type": "show", "url": url })))), vec![url]);
}

#[test]
fn notify_30_waiting_items_notify_while_no_window_has_focus_and_a_chosen_notice_opens_its_place() {
    let (mut shell, _) = started(true, settings(false, None));
    let place = "w/0123456789abcdef/?artifact=attention&item=a";
    let attention = || line(json!({ "type": "attention", "waiting": [{ "id": "a", "title": "Ship it?", "project": "exports", "place": place }] }));
    shell.handle(Event::Focus(false));
    let notified = shell.handle(attention());
    assert_eq!(notified, vec![Effect::Notify(Notice { id: "a".into(), title: "A question waits for you".into(), body: "Ship it? · exports".into(), place: place.into() })]);
    assert!(shell.handle(attention()).is_empty());
    assert_eq!(sent(&shell.handle(Event::NoticeChosen { place: place.into() })), vec![json!({ "type": "open", "place": place })]);
    let (mut focused, _) = started(false, settings(false, None));
    focused.handle(Event::Focus(true));
    assert!(focused.handle(attention()).is_empty(), "a focused window shows the item itself");
}

#[test]
fn quit_31_quit_asks_the_entry_shows_the_confirmation_and_exits_only_on_a_quit_stop() {
    for quit in [Event::Menu(MenuItem::Quit), Event::PlatformQuit] {
        let (mut shell, _) = started(true, settings(false, None));
        let asked = shell.handle(quit);
        asked.iter().for_each(known);
        assert_eq!(sent(&asked), vec![json!({ "type": "quit" })]);
        assert!(!exits(&asked), "nothing stops before the entry answers");
        let url = format!("{ROOT}?desktop=quit#write=grant");
        let confirm = shell.handle(line(json!({ "type": "confirm", "url": url, "running": [{ "id": "launch-0123456789abcdef", "title": "export-retries", "project": "/work/exports" }] })));
        assert_eq!(shown(&confirm), vec![url]);
        assert!(!exits(&confirm));
        let stopped = shell.handle(line(json!({ "type": "stopped", "reason": "quit" })));
        assert!(exits(&stopped));
        assert!(sent(&stopped).is_empty());
    }
}

#[test]
fn quit_31_a_quit_confirmed_in_the_page_exits_and_a_quit_while_stopped_exits_at_once() {
    let (mut shell, _) = started(false, settings(false, None));
    assert!(exits(&shell.handle(line(json!({ "type": "stopped", "reason": "quit" })))));
    let (mut shell, _) = started(false, settings(false, None));
    shell.handle(Event::EntryExited);
    let quit = shell.handle(Event::Menu(MenuItem::Quit));
    assert!(exits(&quit));
    assert!(sent(&quit).is_empty(), "nothing is sent to an entry that has exited");
}

#[test]
fn stopped_31_a_server_that_stops_unasked_is_named_and_can_start_again() {
    let (mut shell, _) = started(false, settings(true, None));
    shell.handle(Event::WindowOpened);
    let stopped = shell.handle(line(json!({ "type": "stopped", "reason": "another Prism server did not close" })));
    assert!(!exits(&stopped));
    assert_eq!(menus(&stopped), vec![MenuState { status: Some("Prism's server stopped: another Prism server did not close".into()), start_server: true, open_at_login: true }]);
    assert!(shell.handle(Event::EntryExited).iter().all(|effect| !matches!(effect, Effect::Menu(_) | Effect::Exit)), "the exit after stopped changes nothing more");
    let open = shell.handle(Event::Menu(MenuItem::Open));
    assert!(sent(&open).is_empty() && shown(&open).is_empty(), "no window shows another page while stopped");
    let again = shell.handle(Event::Menu(MenuItem::StartServer));
    assert!(again.iter().any(|effect| matches!(effect, Effect::Spawn { .. })));
    assert_eq!(menus(&again), vec![MenuState { status: None, start_server: false, open_at_login: true }]);
}

#[test]
fn stopped_31_an_entry_that_exits_without_stopped_is_named_as_exiting_unexpectedly() {
    let (mut shell, _) = started(true, settings(false, None));
    let exited = shell.handle(Event::EntryExited);
    assert!(!exits(&exited));
    assert_eq!(menus(&exited), vec![MenuState { status: Some("Prism's server stopped: it exited unexpectedly".into()), start_server: true, open_at_login: false }]);
    assert!(sent(&shell.handle(Event::Menu(MenuItem::Open))).is_empty());
    assert!(shell.handle(line(json!({ "type": "show", "url": ROOT }))).is_empty(), "a stale line opens nothing while stopped");
}

#[test]
fn login_32_the_check_item_and_set_register_first_and_commit_what_the_system_reports() {
    let (mut shell, _) = started(true, settings(false, Some("w/0123456789abcdef/")));
    let chosen = shell.handle(Event::Menu(MenuItem::StartAtLogin));
    assert_eq!(chosen, vec![Effect::RegisterLogin { enabled: true, args: vec!["--hidden".into()] }]);
    let committed = shell.handle(Event::LoginState(true));
    let saved: Vec<&Settings> = committed.iter().filter_map(|effect| if let Effect::SaveSettings(settings) = effect { Some(settings) } else { None }).collect();
    assert_eq!(saved.len(), 1);
    assert!(saved[0].open_at_login);
    assert_eq!(saved[0].last_place.as_deref(), Some("w/0123456789abcdef/"), "the rest of desktop.json is kept");
    assert_eq!(menus(&committed), vec![MenuState { status: None, start_server: false, open_at_login: true }]);
    assert_eq!(sent(&committed), vec![json!({ "type": "desktop", "openAtLogin": true })]);

    assert_eq!(shell.handle(line(json!({ "type": "set", "openAtLogin": false }))), vec![Effect::RegisterLogin { enabled: false, args: vec!["--hidden".into()] }]);
    let refused = shell.handle(Event::LoginState(true));
    assert!(!refused.iter().any(|effect| matches!(effect, Effect::SaveSettings(_))), "a registration the system did not change leaves desktop.json as it was");
    assert_eq!(menus(&refused), vec![MenuState { status: None, start_server: false, open_at_login: true }]);
    assert_eq!(sent(&refused), vec![json!({ "type": "desktop", "openAtLogin": true })], "the page learns the value that holds");
}

#[test]
fn lines_29_a_line_that_is_not_a_message_changes_nothing() {
    let (mut shell, _) = started(true, settings(false, None));
    for text in ["not json", "[1]", "{\"type\":\"environment\",\"source\":\"inherited\"}", "{\"type\":\"error\",\"message\":\"unknown message type x\"}", "{\"type\":\"later-type\"}"] {
        assert!(shell.handle(Event::Line(text.into())).is_empty(), "{text}");
    }
}
