//! A harness's session that starts asks the server for a window, and the app leaves the page of a window that is open.
//! Clauses are those of the app-links contract.

use prism_desktop_core::{Effect, Event, Launch, Settings, Shell};
use serde_json::{json, Value};
use std::path::PathBuf;

const ROOT: &str = "http://127.0.0.1:47613/session/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg/";

fn line(value: Value) -> Event {
    Event::Line(value.to_string())
}

fn running() -> Shell {
    let mut shell = Shell::new(Settings::default(), Launch { node: PathBuf::from("/node"), entry: PathBuf::from("/entry.mjs"), home: PathBuf::from("/home/person"), hidden: true });
    shell.handle(Event::Start);
    shell.handle(line(json!({ "type": "ready", "url": ROOT, "release": "0.42.0" })));
    shell
}

fn session_starts(shell: &mut Shell) -> Vec<Effect> {
    shell.handle(line(json!({ "type": "show", "url": ROOT, "sessionStart": true })))
}

#[test]
fn session_14_a_session_that_starts_opens_a_window_only_when_none_is_open() {
    let mut shell = running();
    assert_eq!(session_starts(&mut shell), vec![Effect::ShowWindow { url: ROOT.into() }], "no window is open");
    shell.handle(Event::WindowOpened);
    assert_eq!(session_starts(&mut shell), vec![], "the open window keeps its page");
    shell.handle(Event::WindowClosed { url: ROOT.into() });
    assert_eq!(session_starts(&mut shell), vec![Effect::ShowWindow { url: ROOT.into() }], "the window closed");
}

#[test]
fn session_14_a_page_that_a_session_presents_still_shows_in_the_open_window() {
    let mut shell = running();
    shell.handle(Event::WindowOpened);
    for show in [json!({ "type": "show", "url": ROOT }), json!({ "type": "show", "url": ROOT, "sessionStart": false })] {
        assert_eq!(shell.handle(line(show)), vec![Effect::ShowWindow { url: ROOT.into() }]);
    }
}
