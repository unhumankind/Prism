//! Links of the desktop app's own scheme, which any page or program on the machine can open: what a link may name, how the app's arguments
//! carry one, and when the window shows it. Clauses are those of the app-links contract.

use prism_desktop_core::{link_place, Arguments, Effect, Event, Launch, MenuItem, Settings, Shell, LINK_SCHEME};
use serde_json::{json, Value};
use std::path::PathBuf;

const ROOT: &str = "http://127.0.0.1:47613/session/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg/";
const PLACE: &str = "w/0123456789abcdef/?artifact=roadmap";
const LAST: &str = "w/fedcba9876543210/?artifact=agents";

fn link(rest: &str) -> String {
    format!("{LINK_SCHEME}://open/{rest}")
}

fn line(value: Value) -> Event {
    Event::Line(value.to_string())
}

fn ready(shell: &mut Shell) -> Vec<Effect> {
    let effects = shell.handle(line(json!({ "type": "ready", "url": ROOT, "release": "0.42.0" })));
    effects.into_iter().filter(|effect| !matches!(effect, Effect::Send(value) if value["type"] == "desktop")).collect()
}

fn started(hidden: bool) -> Shell {
    let mut settings = Settings::default();
    settings.last_place = Some(LAST.into());
    let mut shell = Shell::new(settings, Launch { node: PathBuf::from("/node"), entry: PathBuf::from("/entry.mjs"), home: PathBuf::from("/home/person"), hidden });
    shell.handle(Event::Start);
    shell
}

fn running(hidden: bool) -> Shell {
    let mut shell = started(hidden);
    ready(&mut shell);
    shell
}

fn opened(rest: &str) -> Event {
    Event::LinkOpened { link: link(rest) }
}

fn shows(place: Option<&str>) -> Effect {
    Effect::Send(json!({ "type": "link", "place": place }))
}

fn opens(place: &str) -> Effect {
    Effect::Send(json!({ "type": "open", "place": place }))
}

fn arguments(rest: &[&str]) -> Arguments {
    Arguments::read(std::iter::once("/usr/bin/prism-desktop").chain(rest.iter().copied()).map(String::from))
}

#[test]
fn scheme_3_the_scheme_is_one_that_every_system_registers() {
    assert!(LINK_SCHEME.starts_with(|first: char| first.is_ascii_lowercase()));
    assert!(LINK_SCHEME.chars().all(|each| each.is_ascii_lowercase() || each.is_ascii_digit()));
}

#[test]
fn parse_4_a_link_names_a_workspace_a_page_and_an_item_of_attention() {
    let cases = [
        ("w/0123456789abcdef/", "w/0123456789abcdef/"),
        ("w/0123456789abcdef", "w/0123456789abcdef/"),
        ("w/0123456789abcdef/?artifact=roadmap", PLACE),
        ("w/0123456789abcdef/?artifact=docs/requirements/exports.md", "w/0123456789abcdef/?artifact=docs%2Frequirements%2Fexports.md"),
        ("w/0123456789abcdef/?artifact=attention&item=gate%3Agate-1", "w/0123456789abcdef/?artifact=attention&item=gate%3Agate-1"),
        ("w/0123456789abcdef/?item=gate:gate-1&artifact=attention", "w/0123456789abcdef/?artifact=attention&item=gate%3Agate-1"),
    ];
    for (rest, place) in cases {
        assert_eq!(link_place(&link(rest)).as_deref(), Some(place), "{rest}");
    }
    let shouted = link("w/0123456789abcdef/").replacen(LINK_SCHEME, &LINK_SCHEME.to_uppercase(), 1);
    assert_eq!(link_place(&shouted).as_deref(), Some("w/0123456789abcdef/"), "systems do not agree on the scheme's case");
}

#[test]
fn parse_5_anything_else_names_the_start_page() {
    let workspace = "w/0123456789abcdef/";
    let refused = [
        String::new(),
        // Actions, a write permission, and a gate answer.
        "?desktop=quit".into(),
        format!("{workspace}?desktop=quit"),
        format!("{workspace}?desktop=settings"),
        format!("{workspace}?artifact=roadmap&desktop=quit"),
        format!("{workspace}#write=AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg"),
        format!("{workspace}?artifact=roadmap#write=grant"),
        format!("{workspace}?write=grant"),
        format!("{workspace}?artifact=attention&item=gate%3Agate-1&option=keep"),
        format!("{workspace}?artifact=attention&item=gate%3Agate-1&answer=approve"),
        // Addresses that change what the page keeps, and names that no page has.
        format!("{workspace}?place=history"),
        format!("{workspace}?artifact=roadmap&lane=now"),
        format!("{workspace}?artifact=roadmap&scopes=exports"),
        format!("{workspace}?ARTIFACT=roadmap"),
        // An item without Attention, a name twice, and a name without a value.
        format!("{workspace}?item=gate%3Agate-1"),
        format!("{workspace}?artifact=roadmap&item=gate%3Agate-1"),
        format!("{workspace}?artifact=roadmap&artifact=attention"),
        format!("{workspace}?artifact=attention&item=a&item=b"),
        format!("{workspace}?artifact="),
        format!("{workspace}?artifact=attention&item="),
        // Values that hide something.
        format!("{workspace}?artifact=road%0Amap"),
        format!("{workspace}?artifact=roadmap%00"),
        format!("{workspace}?artifact=%FF"),
        // Paths that are no workspace's page, the server's own routes among them.
        "w/".into(),
        "w/0123456789ABCDEF/".into(),
        "w/0123456789abcde/".into(),
        "w/0123456789abcdef0/".into(),
        "w%2F0123456789abcdef/".into(),
        format!("{workspace}api/actions"),
        format!("{workspace}../../control/shutdown"),
        "p/0123456789abcdef/".into(),
        "api/desktop/quit".into(),
        "session/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg/".into(),
        "https://example.com/".into(),
        "/example.com/".into(),
        // Longer than any address of a page.
        format!("{workspace}?artifact={}", "a".repeat(2048)),
    ];
    for rest in refused {
        assert_eq!(link_place(&link(&rest)), None, "{rest}");
    }
    for whole in [
        format!("{LINK_SCHEME}:open/{workspace}"),
        format!("{LINK_SCHEME}:quit"),
        format!("{LINK_SCHEME}://quit/{workspace}"),
        format!("{LINK_SCHEME}://{workspace}"),
        format!("{LINK_SCHEME}://person@open/{workspace}"),
        format!("{LINK_SCHEME}://open:47613/{workspace}"),
        format!("https://open/{workspace}"),
        format!("{ROOT}{PLACE}"),
        "not a link".into(),
        String::new(),
    ] {
        assert_eq!(link_place(&whole), None, "{whole}");
    }
}

#[test]
fn arguments_6_a_link_among_the_arguments_leaves_every_other_one_out() {
    assert_eq!(arguments(&[]), Arguments { check: false, hidden: false, link: None });
    assert_eq!(arguments(&["--hidden"]), Arguments { check: false, hidden: true, link: None });
    assert_eq!(arguments(&["--check"]), Arguments { check: true, hidden: false, link: None });
    let named = link(PLACE);
    // A program can put a quote into a link, which on Windows ends the link's argument and starts another.
    for given in [vec![named.as_str()], vec![named.as_str(), "--check", "--hidden"], vec!["--hidden", named.as_str()]] {
        assert_eq!(arguments(&given), Arguments { check: false, hidden: false, link: Some(named.clone()) }, "{given:?}");
    }
    for refused in [format!("{LINK_SCHEME}:quit"), format!("{}://OPEN/", LINK_SCHEME.to_uppercase())] {
        assert_eq!(arguments(&[&refused]).link, Some(refused.clone()), "a link that names no page is a link still");
    }
    for other in ["https://example.com/", "/home/person/notes.md", LINK_SCHEME, "prismatic://open/"] {
        assert_eq!(arguments(&[other]).link, None, "{other}");
    }
}

#[test]
fn arguments_6_a_second_start_hands_over_its_link_and_otherwise_asks_for_the_window() {
    assert_eq!(arguments(&[&link(PLACE)]).second_start(), Event::LinkOpened { link: link(PLACE) });
    assert_eq!(arguments(&[]).second_start(), Event::SecondInstance);
    assert_eq!(arguments(&["--hidden"]).second_start(), Event::SecondInstance);
}

#[test]
fn show_7_a_link_shows_in_the_running_app_and_starts_nothing() {
    for window in [false, true] {
        let mut shell = running(true);
        if window {
            shell.handle(Event::WindowOpened);
        }
        assert_eq!(shell.handle(opened(PLACE)), vec![shows(Some(PLACE))], "a window is open: {window}");
        assert_eq!(shell.handle(line(json!({ "type": "open", "url": format!("{ROOT}{PLACE}") }))), vec![Effect::ShowWindow { url: format!("{ROOT}{PLACE}") }]);
    }
}

#[test]
fn show_7_a_link_that_names_no_page_shows_the_start_page_and_does_nothing_else() {
    let mut shell = running(true);
    for rest in ["", "?desktop=quit", "w/0123456789abcdef/#write=grant", "api/desktop/quit"] {
        assert_eq!(shell.handle(opened(rest)), vec![shows(None)], "{rest}");
    }
}

#[test]
fn start_8_an_app_that_a_link_starts_shows_only_the_link() {
    let mut shell = started(false);
    assert_eq!(shell.handle(opened("w/0123456789abcdef/")), vec![]);
    assert_eq!(shell.handle(opened(PLACE)), vec![], "the last link stands");
    assert_eq!(ready(&mut shell), vec![shows(Some(PLACE))], "no open, which would bring a write permission");
    assert_eq!(shell.handle(Event::Menu(MenuItem::Open)), vec![opens(LAST)], "the person's own choice opens as before");
}

#[test]
fn start_8_a_link_shows_after_what_the_person_asked_for() {
    let mut shell = started(true);
    shell.handle(opened(PLACE));
    shell.handle(Event::Menu(MenuItem::Open));
    assert_eq!(ready(&mut shell), vec![opens(LAST), shows(Some(PLACE))]);

    let mut shell = started(true);
    shell.handle(opened(PLACE));
    shell.handle(Event::NoticeChosen { place: "w/fedcba9876543210/?artifact=attention".into() });
    assert_eq!(ready(&mut shell), vec![opens("w/fedcba9876543210/?artifact=attention"), shows(Some(PLACE))]);
}

#[test]
fn start_8_a_quit_before_ready_drops_the_link() {
    let mut shell = started(false);
    shell.handle(opened(PLACE));
    shell.handle(Event::Menu(MenuItem::Quit));
    assert_eq!(ready(&mut shell), vec![]);
}

#[test]
fn stopped_9_a_link_waits_for_the_person_to_start_the_server() {
    let mut shell = running(true);
    shell.handle(line(json!({ "type": "stopped", "reason": "another Prism server did not close" })));
    assert_eq!(shell.handle(opened(PLACE)), vec![], "a link starts no server that stopped");
    shell.handle(Event::Menu(MenuItem::StartServer));
    assert_eq!(ready(&mut shell), vec![shows(Some(PLACE))]);

    let mut shell = running(true);
    shell.handle(Event::WindowOpened);
    shell.handle(Event::EntryExited);
    assert_eq!(shell.handle(opened(PLACE)), vec![Effect::FocusWindow], "the window that is open comes to the front");
    shell.handle(Event::Menu(MenuItem::StartServer));
    assert_eq!(ready(&mut shell), vec![opens(LAST), shows(Some(PLACE))], "the open window moves to the new server first");
}

#[test]
fn stopped_9_a_stop_drops_a_link_that_came_before_it() {
    let mut shell = started(true);
    shell.handle(opened(PLACE));
    shell.handle(Event::EntryExited);
    shell.handle(Event::Menu(MenuItem::StartServer));
    assert_eq!(ready(&mut shell), vec![]);
}
