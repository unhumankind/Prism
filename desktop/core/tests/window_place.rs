// A window that is open when Prism's server starts again moves to the new server at the place it showed. The review app changes its
// address without loading a page, so the glue tells the shell what the window shows with WindowAt before each of the entry's lines.
// Clauses are those of the local-alpha contract.

use prism_desktop_core::{Effect, Event, Launch, MenuItem, Settings, Shell};
use serde_json::{json, Value};
use std::path::PathBuf;

const OLD: &str = "http://127.0.0.1:47613/session/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg/";
const NEW: &str = "http://127.0.0.1:50211/session/zyxwvutsrqponmlkjihgfedcba9876543210ZYXWVUTS/";
const LAST: &str = "w/0123456789abcdef/";

fn line(value: Value) -> Event {
    Event::Line(value.to_string())
}

fn ready(root: &str) -> Event {
    line(json!({ "type": "ready", "url": root, "release": "0.42.0" }))
}

fn at(url: String) -> Event {
    Event::WindowAt { url }
}

fn desktop() -> Effect {
    Effect::Send(json!({ "type": "desktop", "openAtLogin": false }))
}

fn open(place: &str) -> Effect {
    Effect::Send(json!({ "type": "open", "place": place }))
}

/// A shell whose server is ready at OLD, whose lastPlace is LAST, and whose window is open.
fn with_window(hidden: bool) -> Shell {
    let mut settings = Settings::default();
    settings.last_place = Some(LAST.into());
    let mut shell = Shell::new(settings, Launch { node: PathBuf::from("/node"), entry: PathBuf::from("/entry.mjs"), home: PathBuf::from("/home/person"), hidden });
    shell.handle(Event::Start);
    shell.handle(ready(OLD));
    shell.handle(Event::Menu(MenuItem::Open));
    shell.handle(line(json!({ "type": "open", "url": format!("{OLD}{LAST}#write=grant") })));
    shell.handle(Event::WindowOpened);
    shell
}

fn restart(shell: &mut Shell) {
    shell.handle(line(json!({ "type": "stopped", "reason": "the server closed" })));
    shell.handle(Event::EntryExited);
    shell.handle(Event::Menu(MenuItem::StartServer));
}

#[test]
fn restart_30_the_open_window_moves_to_the_place_it_showed_last() {
    for hidden in [true, false] {
        let mut shell = with_window(hidden);
        for place in ["w/0123456789abcdef/?artifact=attention", "w/0123456789abcdef/?artifact=roadmap"] {
            assert_eq!(shell.handle(at(format!("{OLD}{place}#section"))), vec![], "what the window shows asks for nothing");
        }
        restart(&mut shell);
        assert_eq!(shell.handle(ready(NEW)), vec![desktop(), open("w/0123456789abcdef/?artifact=roadmap")], "hidden {hidden}");
    }
}

#[test]
fn restart_30_a_place_told_just_before_the_new_ready_line_is_one_of_the_stopped_server() {
    let mut shell = with_window(true);
    restart(&mut shell);
    shell.handle(at(format!("{OLD}w/0123456789abcdef/?artifact=roadmap")));
    assert_eq!(shell.handle(ready(NEW)), vec![desktop(), open("w/0123456789abcdef/?artifact=roadmap")]);
}

#[test]
fn restart_30_a_window_at_the_quit_dialog_or_outside_the_server_moves_to_the_last_place() {
    for url in [format!("{OLD}w/0123456789abcdef/?desktop=quit"), "https://example.com/".into()] {
        let mut shell = with_window(true);
        shell.handle(at(format!("{OLD}w/0123456789abcdef/?artifact=roadmap")));
        shell.handle(at(url.clone()));
        restart(&mut shell);
        assert_eq!(shell.handle(ready(NEW)), vec![desktop(), open(LAST)], "{url}");
    }
}

#[test]
fn restart_30_a_notice_or_a_quit_chosen_before_ready_wins_over_the_place_the_window_showed() {
    let notice = "w/0123456789abcdef/?artifact=attention&item=a";
    let mut chosen = with_window(true);
    chosen.handle(at(format!("{OLD}w/0123456789abcdef/?artifact=roadmap")));
    restart(&mut chosen);
    chosen.handle(Event::NoticeChosen { place: notice.into() });
    assert_eq!(chosen.handle(ready(NEW)).last(), Some(&open(notice)));
    let mut quit = with_window(true);
    quit.handle(at(format!("{OLD}w/0123456789abcdef/?artifact=roadmap")));
    restart(&mut quit);
    quit.handle(Event::Menu(MenuItem::Quit));
    assert_eq!(quit.handle(ready(NEW)), vec![desktop()], "the quit dialog moves the window to the new server");
}

#[test]
fn restart_30_a_window_opened_later_does_not_take_the_place_of_one_that_closed() {
    let mut shell = with_window(true);
    shell.handle(at(format!("{OLD}w/0123456789abcdef/?artifact=roadmap")));
    shell.handle(Event::WindowClosed { url: format!("{OLD}w/0123456789abcdef/?artifact=attention") });
    shell.handle(Event::WindowOpened);
    restart(&mut shell);
    assert_eq!(shell.handle(ready(NEW)), vec![desktop(), open("w/0123456789abcdef/?artifact=attention")]);
}
