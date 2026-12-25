// What the glue asks the policy crate about the platform: the answer to a request to quit that the platform waits on, and the private folder.

use prism_desktop_core::{Effect, Event, Launch, MenuItem, PendingQuit, QuitAnswer, Settings, Shell};
use serde_json::{json, Value};

const ROOT: &str = "http://127.0.0.1:47613/session/token/";

fn line(value: Value) -> Event {
    Event::Line(value.to_string())
}

fn running() -> Shell {
    let mut shell = Shell::new(Settings::default(), Launch { node: "/node".into(), entry: "/entry.mjs".into(), home: "/home/person".into(), hidden: false });
    shell.handle(Event::Start);
    shell.handle(line(json!({ "type": "ready", "url": ROOT, "release": "0.42.0" })));
    shell
}

fn ask(shell: &mut Shell, pending: &mut PendingQuit) -> Vec<QuitAnswer> {
    pending.asked();
    tell(shell, pending, Event::PlatformQuit)
}

fn tell(shell: &mut Shell, pending: &mut PendingQuit, event: Event) -> Vec<QuitAnswer> {
    shell.handle(event).iter().filter_map(|effect| pending.answer(effect)).collect()
}

#[test]
fn a_log_out_waits_for_the_server_and_goes_on_once_the_shell_exits() {
    let (mut shell, mut pending) = (running(), PendingQuit::default());
    assert_eq!(ask(&mut shell, &mut pending), vec![], "the server closes first");
    assert_eq!(tell(&mut shell, &mut pending, line(json!({ "type": "open", "url": ROOT }))), vec![], "a page that opens meanwhile answers nothing");
    assert_eq!(tell(&mut shell, &mut pending, line(json!({ "type": "stopped", "reason": "quit" }))), vec![QuitAnswer::Go]);
}

#[test]
fn only_the_question_about_running_sessions_calls_a_log_out_off_and_a_later_exit_is_the_apps_own() {
    let (mut shell, mut pending) = (running(), PendingQuit::default());
    ask(&mut shell, &mut pending);
    let confirm = json!({ "type": "confirm", "url": format!("{ROOT}w/a/?desktop=quit#write=grant"), "running": [] });
    assert_eq!(tell(&mut shell, &mut pending, line(confirm)), vec![QuitAnswer::Stay]);
    assert_eq!(tell(&mut shell, &mut pending, line(json!({ "type": "stopped", "reason": "quit" }))), vec![], "nothing waits any more");
}

#[test]
fn a_server_that_stops_by_itself_while_a_log_out_waits_gets_the_shell_asked_again_and_then_exits() {
    let (mut shell, mut pending) = (running(), PendingQuit::default());
    ask(&mut shell, &mut pending);
    assert_eq!(tell(&mut shell, &mut pending, Event::EntryExited), vec![QuitAnswer::AskAgain]);
    assert_eq!(ask(&mut shell, &mut pending), vec![QuitAnswer::Go]);
}

#[test]
fn a_quit_from_the_tray_answers_no_platform() {
    let (mut shell, mut pending) = (running(), PendingQuit::default());
    assert_eq!(tell(&mut shell, &mut pending, Event::Menu(MenuItem::Quit)), vec![]);
    assert!(shell.handle(line(json!({ "type": "stopped", "reason": "quit" }))).contains(&Effect::Exit));
    assert_eq!(pending.answer(&Effect::Exit), None);
}

#[cfg(unix)]
#[test]
fn a_private_folder_is_the_owners_alone_also_when_it_was_there_with_a_wider_mode() {
    use std::fs;
    use std::os::unix::fs::PermissionsExt;
    let base = std::env::temp_dir().join(format!("prism-private-{}", std::process::id()));
    let mode = |folder: &std::path::Path| fs::metadata(folder).unwrap().permissions().mode() & 0o777;
    let new = base.join("share").join("app");
    prism_desktop_core::private_folder(&new).unwrap();
    assert_eq!(mode(&new), 0o700);
    let wide = base.join("wide");
    fs::create_dir(&wide).unwrap();
    fs::write(wide.join("kept"), "kept").unwrap();
    fs::set_permissions(&wide, fs::Permissions::from_mode(0o755)).unwrap();
    prism_desktop_core::private_folder(&wide).unwrap();
    assert_eq!(mode(&wide), 0o700);
    assert_eq!(fs::read_to_string(wide.join("kept")).unwrap(), "kept");
    fs::remove_dir_all(base).unwrap();
}
