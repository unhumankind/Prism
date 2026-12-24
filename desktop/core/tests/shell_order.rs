// The order in which the entry's lines, its exit, and the person's choices can meet around a start and a stop.

use prism_desktop_core::{place_of, route, Effect, Event, Launch, MenuItem, MenuState, Route, Settings, Shell};
use serde_json::{json, Value};
use std::path::PathBuf;

const ROOT: &str = "http://127.0.0.1:47613/session/token/";

fn shell(hidden: bool) -> Shell {
    let mut shell = Shell::new(Settings::default(), Launch { node: PathBuf::from("/node"), entry: PathBuf::from("/entry.mjs"), home: PathBuf::from("/home/person"), hidden });
    shell.handle(Event::Start);
    shell
}

fn line(value: Value) -> Event {
    Event::Line(value.to_string())
}

fn ready() -> Event {
    line(json!({ "type": "ready", "url": ROOT, "release": "0.42.0" }))
}

fn stopped(reason: &str) -> Event {
    line(json!({ "type": "stopped", "reason": reason }))
}

fn status(status: &str) -> Vec<Effect> {
    vec![Effect::Menu(MenuState { status: Some(status.into()), start_server: true, open_at_login: false })]
}

#[test]
fn the_exit_of_a_stopped_entry_does_not_stop_the_one_started_after_it() {
    let mut shell = shell(true);
    shell.handle(ready());
    shell.handle(stopped("the server closed"));
    shell.handle(Event::Menu(MenuItem::StartServer));
    assert_eq!(shell.handle(Event::EntryExited), vec![], "the first entry's exit");
    assert_eq!(shell.handle(ready()), vec![Effect::Send(json!({ "type": "desktop", "openAtLogin": false }))]);
    assert_eq!(shell.handle(Event::EntryExited), status("Prism's server stopped: it exited unexpectedly"), "the second entry's exit");
}

#[test]
fn a_stopped_line_read_after_the_exit_still_gives_its_reason_or_exits() {
    let mut named = shell(true);
    named.handle(Event::EntryExited);
    assert_eq!(named.handle(stopped("the server closed")), status("Prism's server stopped: the server closed"));
    named.handle(Event::Menu(MenuItem::StartServer));
    assert_eq!(named.handle(Event::EntryExited), status("Prism's server stopped: it exited unexpectedly"), "that line leaves no exit to wait for");
    let mut quit = shell(true);
    quit.handle(Event::EntryExited);
    assert_eq!(quit.handle(stopped("quit")), vec![Effect::Exit]);
}

#[test]
fn an_open_and_a_notice_chosen_before_ready_are_sent_once_after_it() {
    let mut shell = shell(false);
    assert_eq!(shell.handle(Event::Menu(MenuItem::Open)), vec![]);
    assert_eq!(shell.handle(Event::NoticeChosen { place: "w/a/".into() }), vec![]);
    let desktop = Effect::Send(json!({ "type": "desktop", "openAtLogin": false }));
    let open = |place: Value| Effect::Send(json!({ "type": "open", "place": place }));
    assert_eq!(shell.handle(ready()), vec![desktop.clone(), open(Value::Null), open("w/a/".into())]);
    assert_eq!(shell.handle(ready()), vec![desktop, open(Value::Null)]);
}

#[test]
fn a_stop_drops_a_held_open_and_a_held_notice() {
    let desktop = Effect::Send(json!({ "type": "desktop", "openAtLogin": false }));
    for stop in [stopped("the server closed"), Event::EntryExited] {
        let mut shell = shell(true);
        shell.handle(Event::Menu(MenuItem::Open));
        shell.handle(Event::NoticeChosen { place: "w/a/".into() });
        shell.handle(stop);
        shell.handle(Event::Menu(MenuItem::StartServer));
        assert_eq!(shell.handle(ready()), vec![desktop.clone()]);
    }
}

#[test]
fn a_window_closed_after_the_server_stopped_is_still_remembered() {
    let mut shell = shell(false);
    shell.handle(ready());
    shell.handle(Event::WindowOpened);
    shell.handle(stopped("the server closed"));
    let closed = shell.handle(Event::WindowClosed { url: format!("{ROOT}w/a/?artifact=roadmap") });
    assert!(matches!(&closed[..], [Effect::SaveSettings(settings)] if settings.last_place.as_deref() == Some("w/a/?artifact=roadmap")));
}

#[test]
fn a_window_moves_again_at_each_restart_to_the_place_it_shows_on_the_server_before() {
    let mut shell = shell(true);
    shell.handle(ready());
    shell.handle(Event::WindowOpened);
    shell.handle(Event::WindowAt { url: format!("{ROOT}w/a/") });
    let mut place = "w/a/";
    for (root, next) in [("http://127.0.0.1:50211/session/second/", "w/b/"), ("http://127.0.0.1:50212/session/third/", "w/c/")] {
        shell.handle(Event::EntryExited);
        shell.handle(Event::Menu(MenuItem::StartServer));
        let desktop = Effect::Send(json!({ "type": "desktop", "openAtLogin": false }));
        let moved = Effect::Send(json!({ "type": "open", "place": place }));
        assert_eq!(shell.handle(line(json!({ "type": "ready", "url": root }))), vec![desktop, moved]);
        shell.handle(Event::WindowAt { url: format!("{root}{next}") });
        place = next;
    }
}

#[test]
fn a_quit_kept_running_does_not_hold_back_the_window_after_a_restart() {
    let mut shell = shell(true);
    shell.handle(Event::Menu(MenuItem::Quit));
    shell.handle(ready());
    shell.handle(Event::WindowOpened);
    shell.handle(Event::WindowAt { url: format!("{ROOT}w/a/") });
    shell.handle(stopped("the server closed"));
    shell.handle(Event::Menu(MenuItem::StartServer));
    let open = Effect::Send(json!({ "type": "open", "place": "w/a/" }));
    assert_eq!(shell.handle(ready()).last(), Some(&open));
}

#[test]
fn a_start_at_login_change_while_stopped_keeps_the_status_and_sends_nothing() {
    let mut shell = shell(true);
    shell.handle(stopped("the server closed"));
    assert_eq!(shell.handle(Event::LoginState(false)), status("Prism's server stopped: the server closed"));
}

#[test]
fn a_message_written_as_an_array_or_without_its_field_changes_nothing() {
    let mut shell = shell(false);
    for text in [r#"["ready","http://127.0.0.1:1/"]"#, r#"{"type":"ready"}"#, r#"{"type":"set","openAtLogin":"yes"}"#, r#"{"type":"stopped"}"#] {
        assert_eq!(shell.handle(Event::Line(text.into())), vec![], "{text}");
    }
}

#[test]
fn an_encoded_way_out_of_the_server_opens_in_the_browser_and_is_no_place() {
    for url in [format!("{ROOT}%2e%2e/other/"), format!("{ROOT}w\\..\\..\\other/")] {
        assert_eq!(route(&url, ROOT), Route::Browser, "{url}");
        assert_eq!(place_of(&url, ROOT), None, "{url}");
    }
}

#[test]
fn the_quit_place_is_not_remembered_below_a_workspace_either() {
    assert_eq!(place_of(&format!("{ROOT}w/a/?artifact=roadmap&desktop=quit"), ROOT), None);
}
