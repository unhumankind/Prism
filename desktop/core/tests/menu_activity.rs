//! What the tray menu says that Prism does now, and what its lines and its Settings item open.

use prism_desktop_core::{show_script, Activity, Effect, Event, Launch, MenuItem, Settings, Shell};
use serde_json::{json, Value};
use std::path::PathBuf;

const ROOT: &str = "http://127.0.0.1:47613/session/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg/";
const LAST: &str = "w/0123456789abcdef/?artifact=roadmap";

fn line(value: Value) -> Event {
    Event::Line(value.to_string())
}

fn started() -> Shell {
    let mut settings = Settings::default();
    settings.last_place = Some(LAST.into());
    let mut shell = Shell::new(settings, Launch { node: PathBuf::from("/node"), entry: PathBuf::from("/entry.mjs"), home: PathBuf::from("/home/person"), hidden: true });
    shell.handle(Event::Start);
    shell
}

fn ready(shell: &mut Shell) -> Vec<Effect> {
    shell.handle(line(json!({ "type": "ready", "url": ROOT, "release": "0.42.0" })))
}

fn open(place: &str) -> Vec<Effect> {
    vec![Effect::Send(json!({ "type": "open", "place": place }))]
}

fn waiting(id: &str) -> Value {
    json!({ "id": id, "title": "Keep it?", "project": "exports", "place": format!("w/fedcba9876543210/?artifact=attention&item=gate%3A{id}") })
}

fn said(shell: &Shell) -> (Option<String>, Option<String>) {
    (shell.activity().waiting(), shell.activity().running())
}

#[test]
fn the_menu_counts_what_waits_and_what_runs() {
    let mut shell = started();
    ready(&mut shell);
    assert_eq!(shell.activity(), &Activity::default());
    assert_eq!(said(&shell), (None, None), "a line with nothing to say is left out");
    shell.handle(line(json!({ "type": "attention", "waiting": [waiting("a")] })));
    shell.handle(line(json!({ "type": "running", "count": 1, "place": null })));
    assert_eq!(said(&shell), (Some("1 question waits for you".into()), Some("1 session running".into())));
    shell.handle(line(json!({ "type": "attention", "waiting": [waiting("a"), waiting("b")] })));
    shell.handle(line(json!({ "type": "running", "count": 3, "place": null })));
    assert_eq!(said(&shell), (Some("2 questions wait for you".into()), Some("3 sessions running".into())));
    shell.handle(line(json!({ "type": "stopped", "reason": "the server closed" })));
    assert_eq!(said(&shell), (None, None), "a stopped server knows of nothing");
}

#[test]
fn each_line_opens_its_page() {
    let mut shell = started();
    ready(&mut shell);
    shell.handle(line(json!({ "type": "attention", "waiting": [waiting("a"), waiting("b")] })));
    assert_eq!(shell.handle(Event::Menu(MenuItem::Waiting)), open("w/fedcba9876543210/?artifact=attention"));
    shell.handle(line(json!({ "type": "running", "count": 1, "place": "w/fedcba9876543210/?artifact=agents" })));
    assert_eq!(shell.handle(Event::Menu(MenuItem::Running)), open("w/fedcba9876543210/?artifact=agents"));
    shell.handle(line(json!({ "type": "running", "count": 1, "place": null })));
    assert_eq!(shell.handle(Event::Menu(MenuItem::Running)), open(LAST), "a session of a folder that Prism does not list opens Prism where it was");
}

#[test]
fn settings_opens_over_the_page_that_shows() {
    let mut shell = started();
    assert_eq!(shell.handle(Event::Menu(MenuItem::Settings)), vec![], "nothing opens before ready");
    assert!(ready(&mut shell).ends_with(&open("w/0123456789abcdef/?artifact=roadmap&desktop=settings")), "and it opens then");
    shell.handle(Event::WindowOpened);
    shell.handle(Event::WindowAt { url: format!("{ROOT}w/fedcba9876543210/") });
    assert_eq!(shell.handle(Event::Menu(MenuItem::Settings)), open("w/fedcba9876543210/?desktop=settings"));
}

#[test]
fn the_script_holds_the_url_as_a_string() {
    let script = show_script("http://127.0.0.1/\"+alert(1)+\"");
    assert!(script.ends_with(r#"("http://127.0.0.1/\"+alert(1)+\"")"#), "{script}");
}
