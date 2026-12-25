//! The desktop shell's policy and behavior, which need no window and no process: the shell's own settings file, where a URL opens, the
//! place a window shows, which waiting items notify, and in [`Shell`] what each platform event asks of the platform.

mod links;
mod quit;
mod shell;

pub use links::{link_place, Arguments, LINK_SCHEME};
pub use quit::{PendingQuit, QuitAnswer};
pub use shell::{Activity, Effect, Event, Launch, MenuItem, MenuState, Shell};

use serde::Deserialize;
use serde_json::{Map, Value};
use std::collections::HashSet;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::{fs, io};
use url::Url;

const OPEN_AT_LOGIN: &str = "openAtLogin";
const LAST_PLACE: &str = "lastPlace";

/// What `desktop.json` holds: the keys that this version knows, and every other key as it was read.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Settings {
    pub open_at_login: bool,
    pub last_place: Option<String>,
    others: Map<String, Value>,
}

impl Settings {
    /// Reads the file; one that is missing, unreadable, or no JSON object, and a field of the wrong type, read as the default.
    pub fn load(file: &Path) -> Settings {
        let read = fs::read(file).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok());
        let Some(Value::Object(mut others)) = read else { return Settings::default() };
        let open_at_login = others.remove(OPEN_AT_LOGIN).and_then(|value| value.as_bool()).unwrap_or_default();
        let last_place = others.remove(LAST_PLACE).and_then(|value| value.as_str().map(String::from));
        Settings { open_at_login, last_place, others }
    }

    /// Writes the whole object, creating the folder. The file is replaced in one step, so a write that fails leaves the earlier one whole.
    pub fn save(&self, file: &Path) -> io::Result<()> {
        let mut object = self.others.clone();
        object.insert(OPEN_AT_LOGIN.into(), self.open_at_login.into());
        object.insert(LAST_PLACE.into(), self.last_place.clone().into());
        if let Some(folder) = file.parent() {
            fs::create_dir_all(folder)?;
        }
        let mut name = OsString::from(file);
        name.push(".tmp");
        let written = PathBuf::from(name);
        fs::write(&written, format!("{:#}\n", Value::Object(object)))?;
        fs::rename(&written, file)
    }
}

/// Where a URL that the window is asked to show opens.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Route {
    /// In the window, because it is a page of the server that the shell runs.
    Window,
    /// In the person's default browser.
    Browser,
    /// Nowhere.
    Refuse,
}

/// Routes a URL, given the URL of the entry's `ready` line.
pub fn route(url: &str, root: &str) -> Route {
    let Ok(url) = Url::parse(url) else { return Route::Refuse };
    if !matches!(url.scheme(), "http" | "https") {
        return Route::Refuse;
    }
    match Url::parse(root) {
        Ok(root) if inside(&url, &root) => Route::Window,
        _ => Route::Browser,
    }
}

/// The place that a window's URL shows: what follows the `ready` URL, without the fragment, which can hold a write grant.
/// A URL outside the server and the quit dialog's have none, so the shell never opens a window at them again.
pub fn place_of(url: &str, root: &str) -> Option<String> {
    let (url, root) = (Url::parse(url).ok()?, Url::parse(root).ok()?);
    if !inside(&url, &root) || is_quit_place(&url) {
        return None;
    }
    let path = &url.path()[root.path().len()..];
    Some(match url.query() {
        Some(query) => format!("{path}?{query}"),
        None => path.into(),
    })
}

/// Whether a URL of the server shows the quit dialog, which asks about running sessions.
pub fn asks_to_quit(url: &str) -> bool {
    Url::parse(url).is_ok_and(|url| is_quit_place(&url))
}

// The server moves `?desktop=quit` below the workspace it opens, so the quit place is known by its query and not by its path.
fn is_quit_place(url: &Url) -> bool {
    url.query_pairs().any(|(name, value)| name == "desktop" && value == "quit")
}

/// The script that shows a URL of the server in an open window: a page that can show it without loading again takes the event that it
/// dispatches, and any other page, one of another workspace among them, loads the URL.
pub fn show_script(url: &str) -> String {
    let url = Value::from(url);
    format!(
        "(url => {{ if (document.dispatchEvent(new CustomEvent('prism-desktop-open', {{ cancelable: true, detail: {{ url }} }}))) location.href = url; }})({url})"
    )
}

/// Creates a folder that only its owner can enter, and makes one that is there already such a folder.
#[cfg(unix)]
pub fn private_folder(folder: &Path) -> io::Result<()> {
    use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
    const OWNER: u32 = 0o700;
    fs::DirBuilder::new().recursive(true).mode(OWNER).create(folder)?;
    fs::set_permissions(folder, fs::Permissions::from_mode(OWNER))
}

// Parsing has resolved the dot segments of both paths, also percent-encoded ones, so a path cannot leave the root it starts with.
fn inside(url: &Url, root: &Url) -> bool {
    url.scheme() == root.scheme()
        && url.host() == root.host()
        && url.port_or_known_default() == root.port_or_known_default()
        && url.path().starts_with(root.path())
}

/// A gate or run question that waits on the person, as the entry's `attention` line lists it.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Waiting {
    pub id: String,
    pub title: String,
    pub project: String,
    pub place: String,
}

/// An operating-system notification, which opens a window at its place when the person chooses it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Notice {
    pub id: String,
    pub title: String,
    pub body: String,
    pub place: String,
}

/// Decides which waiting items notify: each one once for as long as it waits, and none that the person saw waiting in a focused window.
/// Items that arrive together share one notice, as every item does that waits already when the app starts.
#[derive(Debug, Clone, Default)]
pub struct Notifier {
    listed: HashSet<String>,
}

impl Notifier {
    pub fn new() -> Notifier {
        Notifier::default()
    }

    /// Takes the items that wait now, and answers at most one notice, for those that the update before did not list while no window has focus.
    pub fn update(&mut self, waiting: &[Waiting], focused: bool) -> Vec<Notice> {
        let before = std::mem::replace(&mut self.listed, waiting.iter().map(|item| item.id.clone()).collect());
        if focused {
            return Vec::new();
        }
        let new: Vec<&Waiting> = waiting.iter().filter(|item| !before.contains(&item.id)).collect();
        let Some(first) = new.first() else {
            return Vec::new();
        };
        let (title, more) = match new.len() {
            1 => ("A question waits for you".into(), String::new()),
            count => (format!("{count} questions wait for you"), format!(", and {} more", count - 1)),
        };
        vec![Notice { id: first.id.clone(), title, body: format!("{} · {}{more}", first.title, first.project), place: first.place.clone() }]
    }
}
