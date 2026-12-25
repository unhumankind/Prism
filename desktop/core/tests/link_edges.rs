//! The edges of reading a link and of holding one, beside the cases of `links.rs`.

use prism_desktop_core::{link_place, Arguments, Effect, Event, Launch, MenuItem, Settings, Shell, LINK_SCHEME};
use serde_json::{json, Value};
use std::path::PathBuf;

/// The link of a workspace.
fn workspace() -> String {
    format!("{LINK_SCHEME}://open/w/0123456789abcdef/")
}

fn line(value: Value) -> Event {
    Event::Line(value.to_string())
}

#[test]
fn a_value_is_decoded_once_and_encoded_again() {
    let workspace = workspace();
    let cases = [
        // The review app writes a space as a plus sign.
        ("docs/a+b.md", "docs%2Fa+b.md"),
        ("docs/a%20b.md", "docs%2Fa+b.md"),
        ("a%2Bb", "a%2Bb"),
        ("%C3%A9", "%C3%A9"),
        ("é", "%C3%A9"),
        // Text that would add a parameter or a fragment stays inside its value.
        ("a%26desktop%3Dquit", "a%26desktop%3Dquit"),
        ("a%23write%3Dgrant", "a%23write%3Dgrant"),
        ("a=b?c", "a%3Db%3Fc"),
        ("%2523", "%2523"),
    ];
    for (given, kept) in cases {
        let place = format!("w/0123456789abcdef/?artifact={kept}");
        assert_eq!(link_place(&format!("{workspace}?artifact={given}")), Some(place), "{given}");
    }
    let no_slash = format!("{}?artifact=roadmap", workspace.trim_end_matches('/'));
    assert_eq!(link_place(&no_slash).as_deref(), Some("w/0123456789abcdef/?artifact=roadmap"));
}

#[test]
fn a_text_that_a_url_parser_would_repair_is_refused() {
    let workspace = workspace();
    for link in [
        format!("{workspace}?"),
        format!("{workspace}?artifact"),
        format!("{workspace}?artifact=roadmap&"),
        format!("{workspace}?&artifact=roadmap"),
        format!("{workspace}?%61rtifact=roadmap"),
        format!("{workspace}?artifact=a%"),
        format!("{workspace}?artifact=a%2"),
        format!("{workspace}?artifact=a%+1"),
        format!("{workspace}?artifact=a%C2%85"),
        format!("{workspace}?artifact=road\nmap"),
        format!("{workspace}#"),
        format!("{workspace}/"),
        format!("{workspace}\n"),
        format!(" {workspace}"),
        workspace.replace("open", "OPEN"),
        workspace.replace("w/", "./w/"),
        workspace.replace("//open/", "\\\\open\\"),
        workspace.replace("0123", "０123"),
    ] {
        assert_eq!(link_place(&link), None, "{link:?}");
    }
}

#[test]
fn a_link_may_have_2048_bytes_and_no_more() {
    let workspace = workspace();
    let start = format!("{workspace}?artifact=");
    let longest = format!("{start}{}", "a".repeat(2048 - start.len()));
    assert!(link_place(&longest).is_some());
    assert_eq!(link_place(&format!("{longest}a")), None);
}

#[cfg(unix)]
#[test]
fn a_link_argument_that_is_not_utf_8_is_a_link_that_names_no_page() {
    let workspace = workspace();
    use std::os::unix::ffi::OsStringExt;
    let mut bytes = format!("{workspace}?artifact=a").into_bytes();
    bytes.push(0xff);
    let given = ["prism-desktop".into(), std::ffi::OsString::from_vec(bytes), "--check".into()];
    let read = Arguments::read(given);
    assert!(!read.check);
    assert_eq!(link_place(&read.link.expect("it is a link")), None);
}

#[test]
fn a_reason_that_comes_after_the_exit_keeps_the_link_that_came_between() {
    let launch = Launch { node: PathBuf::from("/node"), entry: PathBuf::from("/entry.mjs"), home: PathBuf::from("/home/person"), hidden: true };
    let mut shell = Shell::new(Settings::default(), launch);
    shell.handle(Event::Start);
    shell.handle(Event::EntryExited);
    shell.handle(Event::LinkOpened { link: workspace() });
    shell.handle(line(json!({ "type": "stopped", "reason": "the server closed" })));
    shell.handle(Event::Menu(MenuItem::StartServer));
    let ready = shell.handle(line(json!({ "type": "ready", "url": "http://127.0.0.1:47613/session/token/" })));
    assert_eq!(ready.last(), Some(&Effect::Send(json!({ "type": "link", "place": "w/0123456789abcdef/" }))));
}
