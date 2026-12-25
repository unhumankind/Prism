// The desktop shell's policy, which the Tauri shell calls and which needs no window to test: its own settings file, where a URL opens,
// the place a window shows, and which waiting items notify. Clauses are those of the local-alpha contract.

use prism_desktop_core::{place_of, route, Notice, Notifier, Route, Settings, Waiting};
use std::fs;
use std::path::PathBuf;

const ROOT: &str = "http://127.0.0.1:47613/session/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg/";

fn folder(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("prism-desktop-core-{}-{}", name, std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    dir
}

#[test]
fn settings_25_missing_unreadable_or_not_an_object_reads_as_defaults() {
    let dir = folder("defaults");
    let file = dir.join("desktop.json");
    let missing = Settings::load(&file);
    assert!(!missing.open_at_login);
    assert_eq!(missing.last_place, None);
    fs::create_dir_all(&dir).unwrap();
    for text in ["not json", "[1,2]", "null", "{\"openAtLogin\":\"yes\",\"lastPlace\":7}"] {
        fs::write(&file, text).unwrap();
        let read = Settings::load(&file);
        assert!(!read.open_at_login, "{text}");
        assert_eq!(read.last_place, None, "{text}");
    }
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn settings_25_saving_writes_the_whole_object_and_keeps_unknown_keys() {
    let dir = folder("keep");
    let file = dir.join("nested").join("desktop.json");
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    fs::write(&file, r#"{"openAtLogin":false,"lastPlace":"w/0123456789abcdef/","channel":"nightly","window":{"width":1200}}"#).unwrap();
    let mut settings = Settings::load(&file);
    assert_eq!(settings.last_place.as_deref(), Some("w/0123456789abcdef/"));
    settings.open_at_login = true;
    settings.last_place = Some("w/0123456789abcdef/?artifact=roadmap".into());
    settings.save(&file).unwrap();
    let written: serde_json::Value = serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
    assert_eq!(written["openAtLogin"], serde_json::json!(true));
    assert_eq!(written["lastPlace"], serde_json::json!("w/0123456789abcdef/?artifact=roadmap"));
    assert_eq!(written["channel"], serde_json::json!("nightly"));
    assert_eq!(written["window"]["width"], serde_json::json!(1200));
    let fresh = folder("fresh").join("a").join("desktop.json");
    Settings::load(&fresh).save(&fresh).unwrap();
    let written: serde_json::Value = serde_json::from_str(&fs::read_to_string(&fresh).unwrap()).unwrap();
    assert_eq!(written, serde_json::json!({ "openAtLogin": false, "lastPlace": null }));
    let _ = fs::remove_dir_all(&dir);
    let _ = fs::remove_dir_all(folder("fresh"));
}

#[test]
fn route_26_only_the_servers_own_pages_open_in_the_window() {
    assert_eq!(route(ROOT, ROOT), Route::Window);
    assert_eq!(route(&format!("{ROOT}w/0123456789abcdef/?artifact=attention#write=x"), ROOT), Route::Window);
    assert_eq!(route("http://127.0.0.1:47613/session/another-token/", ROOT), Route::Browser);
    assert_eq!(route("http://127.0.0.1:47613/control/health", ROOT), Route::Browser);
    assert_eq!(route("http://127.0.0.1:47614/session/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg/", ROOT), Route::Browser);
    assert_eq!(route("http://localhost:47613/session/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg/", ROOT), Route::Browser);
    assert_eq!(route("https://github.com/RumyantsevMichael/Prism", ROOT), Route::Browser);
    assert_eq!(route("http://127.0.0.1:47613/session/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg/../../control/health", ROOT), Route::Browser);
    for refused in ["file:///etc/passwd", "javascript:alert(1)", "data:text/html,hi", "vscode://open", "not a url"] {
        assert_eq!(route(refused, ROOT), Route::Refuse, "{refused}");
    }
}

#[test]
fn place_27_a_window_url_inside_the_server_is_its_place_without_the_fragment() {
    assert_eq!(place_of(&format!("{ROOT}w/0123456789abcdef/?artifact=roadmap#write=secret"), ROOT).as_deref(), Some("w/0123456789abcdef/?artifact=roadmap"));
    assert_eq!(place_of(ROOT, ROOT).as_deref(), Some(""));
    assert_eq!(place_of(&format!("{ROOT}?desktop=quit"), ROOT), None, "the quit place is never remembered");
    assert_eq!(place_of("https://example.com/", ROOT), None);
    assert_eq!(place_of("http://127.0.0.1:47613/session/old-token/w/0123456789abcdef/", ROOT), None);
}

fn waiting(id: &str) -> Waiting {
    Waiting { id: id.into(), title: format!("Question {id}"), project: "exports".into(), place: format!("w/0123456789abcdef/?artifact=attention&item={id}") }
}

#[test]
fn notify_28_each_new_waiting_item_notifies_once_while_no_window_has_focus() {
    let mut notifier = Notifier::new();
    let first = notifier.update(&[waiting("a")], false);
    assert_eq!(first, vec![Notice { id: "a".into(), title: "A question waits for you".into(), body: "Question a · exports".into(), place: "w/0123456789abcdef/?artifact=attention&item=a".into() }]);
    assert_eq!(notifier.update(&[waiting("a")], false), vec![], "an item notifies once");
    assert_eq!(notifier.update(&[waiting("a"), waiting("b")], true), vec![], "a focused window shows the item itself");
    assert_eq!(notifier.update(&[waiting("a"), waiting("b")], false), vec![], "an item seen while a window had focus does not notify later");
    let next = notifier.update(&[waiting("c")], false);
    assert_eq!(next.iter().map(|notice| notice.id.as_str()).collect::<Vec<_>>(), vec!["c"]);
    assert_eq!(notifier.update(&[], false), vec![]);
    assert_eq!(notifier.update(&[waiting("a")], false).len(), 1, "an item that left and waits again notifies again");
}
