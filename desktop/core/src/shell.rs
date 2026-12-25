//! The desktop shell's behavior as a driver: platform events and the entry's lines go in, and what the platform must do comes out.
//! No effect ends a process, because the server stops only when it is asked to close.

use crate::{link_place, place_of, Notice, Notifier, Settings, Waiting};
use serde::Deserialize;
use serde_json::{json, Value};
use std::ffi::OsString;
use std::path::PathBuf;

pub(crate) const HIDDEN: &str = "--hidden";

/// The bundled programs and how the app was started.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Launch {
    pub node: PathBuf,
    pub entry: PathBuf,
    pub home: PathBuf,
    /// The app started with `--hidden`, as the system starts it at login, so it opens no window by itself.
    pub hidden: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    Start,
    /// The person started the app while it runs.
    SecondInstance,
    /// The system hands the app a link of its scheme, whose text any web page or program can write.
    LinkOpened { link: String },
    /// One line of the entry's standard output.
    Line(String),
    EntryExited,
    Menu(MenuItem),
    /// The platform asks the app to quit, as the macOS application menu does.
    PlatformQuit,
    WindowOpened,
    /// The URL that the open window shows, told right before each of the entry's lines, because the page changes its address without a load.
    WindowAt { url: String },
    WindowClosed { url: String },
    /// Whether any window of the app has focus.
    Focus(bool),
    NoticeChosen { place: String },
    /// The start-at-login state that the system reports after a registration.
    LoginState(bool),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MenuItem {
    Open,
    Quit,
    StartServer,
    /// The line that says how many questions wait.
    Waiting,
    /// The line that says how many launched sessions run.
    Running,
    Settings,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Effect {
    /// Starts the entry with the shell's own environment.
    Spawn { program: PathBuf, args: Vec<OsString>, cwd: PathBuf },
    /// Writes one line to the entry's standard input.
    Send(Value),
    ShowWindow { url: String },
    FocusWindow,
    Menu(MenuState),
    /// Registers or unregisters the app's start at login, and reports the state that then holds as [`Event::LoginState`].
    RegisterLogin { enabled: bool, args: Vec<String> },
    SaveSettings(Settings),
    Notify(Notice),
    Exit,
}

/// What the tray menu shows besides its fixed items.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MenuState {
    pub status: Option<String>,
    pub start_server: bool,
    pub open_at_login: bool,
}

/// What Prism does now, which the tray menu says in lines above its fixed items; a line without text is left out.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Activity {
    waiting: usize,
    waiting_place: Option<String>,
    running: usize,
    running_place: Option<String>,
}

impl Activity {
    pub fn waiting(&self) -> Option<String> {
        match self.waiting {
            0 => None,
            1 => Some("1 question waits for you".into()),
            count => Some(format!("{count} questions wait for you")),
        }
    }

    pub fn running(&self) -> Option<String> {
        match self.running {
            0 => None,
            1 => Some("1 session running".into()),
            count => Some(format!("{count} sessions running")),
        }
    }
}

/// The entry's lines that the shell acts on; it ignores every other one.
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Line {
    Ready { url: String },
    Open { url: String },
    Show {
        url: String,
        /// A session of a harness started, which needs a window to be there and no page in particular.
        #[serde(default, rename = "sessionStart")]
        session_start: bool,
    },
    Confirm { url: String },
    Attention { waiting: Vec<Waiting> },
    Running { count: usize, place: Option<String> },
    Set {
        #[serde(rename = "openAtLogin")]
        open_at_login: bool,
    },
    Stopped { reason: String },
}

impl Line {
    fn parse(text: &str) -> Option<Line> {
        // An array would also read as a tagged message, so only an object goes on.
        let value: Value = serde_json::from_str(text).ok().filter(Value::is_object)?;
        serde_json::from_value(value).ok()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Server {
    /// `Start` has not come.
    Unstarted,
    /// The entry runs and has not sent `ready`.
    Starting,
    Ready,
    Stopped { reason: String },
}

pub struct Shell {
    settings: Settings,
    launch: Launch,
    notifier: Notifier,
    activity: Activity,
    server: Server,
    /// The URL of the last `ready` line, kept while the server is stopped, because its window can still close then.
    root: Option<String>,
    window_open: bool,
    /// The place of the last [`Event::WindowAt`] since the window opened, read when it came, while `root` was still its server's.
    window_place: Option<String>,
    focused: bool,
    /// A quit was sent to the entry that started last. Its dialog comes after `ready`, so `ready` then sends no open that would replace it.
    quit_sent: bool,
    /// An open and a chosen notice's place that came before `ready`, sent once it comes unless a quit was sent.
    held_open: bool,
    held_place: Option<String>,
    /// The last link that came while no entry was ready, sent as the others are, also when it came while the server was stopped.
    held_link: Option<String>,
    /// Entries that sent `stopped` and whose exit has not come: it says nothing new, also after another entry started.
    exits_due: usize,
}

impl Shell {
    pub fn new(settings: Settings, launch: Launch) -> Shell {
        Shell {
            settings,
            launch,
            notifier: Notifier::new(),
            activity: Activity::default(),
            server: Server::Unstarted,
            root: None,
            window_open: false,
            window_place: None,
            focused: false,
            quit_sent: false,
            held_open: false,
            held_place: None,
            held_link: None,
            exits_due: 0,
        }
    }

    /// The URL of the last `ready` line, against which the app gives each URL that its window is asked to show to [`crate::route`].
    pub fn root(&self) -> Option<&str> {
        self.root.as_deref()
    }

    /// What the tray menu says that Prism does now, which the app reads after each event and draws when it changed.
    pub fn activity(&self) -> &Activity {
        &self.activity
    }

    pub fn handle(&mut self, event: Event) -> Vec<Effect> {
        match event {
            Event::Start => {
                let mut effects = self.spawn();
                effects.push(register_login(self.settings.open_at_login));
                effects
            }
            Event::SecondInstance | Event::Menu(MenuItem::Open) => self.open(),
            Event::LinkOpened { link } => self.open_link(link),
            Event::Line(text) => Line::parse(&text).map(|line| self.line(line)).unwrap_or_default(),
            Event::EntryExited => {
                if self.exits_due > 0 {
                    self.exits_due -= 1;
                    return Vec::new();
                }
                self.stopped("it exited unexpectedly".into())
            }
            Event::Menu(MenuItem::Quit) | Event::PlatformQuit => match self.server {
                Server::Starting | Server::Ready => {
                    self.quit_sent = true;
                    vec![Effect::Send(json!({ "type": "quit" }))]
                }
                Server::Unstarted | Server::Stopped { .. } => vec![Effect::Exit],
            },
            Event::Menu(MenuItem::StartServer) => match self.server {
                Server::Stopped { .. } => self.spawn(),
                _ => Vec::new(),
            },
            Event::WindowOpened => {
                self.window_open = true;
                self.window_place = None;
                Vec::new()
            }
            Event::WindowAt { url } => {
                self.window_place = self.place(&url);
                Vec::new()
            }
            Event::WindowClosed { url } => self.window_closed(&url),
            Event::Focus(focused) => {
                self.focused = focused;
                Vec::new()
            }
            Event::NoticeChosen { place } => self.open_place(place),
            Event::Menu(MenuItem::Waiting) => self.open_listed(self.activity.waiting_place.clone()),
            Event::Menu(MenuItem::Running) => self.open_listed(self.activity.running_place.clone()),
            Event::Menu(MenuItem::Settings) => {
                let shown = self.window_place.as_deref().filter(|_| self.window_open).or(self.settings.last_place.as_deref());
                self.open_place(settings_place(shown.unwrap_or_default()))
            }
            Event::LoginState(enabled) => self.login_state(enabled),
        }
    }

    fn line(&mut self, line: Line) -> Vec<Effect> {
        if let Line::Stopped { reason } = line {
            if matches!(self.server, Server::Starting | Server::Ready) {
                self.exits_due += 1;
            }
            let quit = reason == "quit";
            let effects = self.stopped(reason);
            return if quit { vec![Effect::Exit] } else { effects };
        }
        // Any other line of an entry that has stopped is stale.
        if matches!(self.server, Server::Stopped { .. }) {
            return Vec::new();
        }
        match line {
            Line::Ready { url } => self.ready(url),
            // The page that the person reads in the open window stays.
            Line::Show { session_start: true, .. } if self.window_open => Vec::new(),
            Line::Open { url } | Line::Show { url, .. } | Line::Confirm { url } => vec![Effect::ShowWindow { url }],
            Line::Attention { waiting } => {
                self.activity.waiting = waiting.len();
                self.activity.waiting_place = waiting.first().map(|item| list_place(&item.place));
                self.notifier.update(&waiting, self.focused).into_iter().map(Effect::Notify).collect()
            }
            Line::Running { count, place } => {
                self.activity.running = count;
                self.activity.running_place = place;
                Vec::new()
            }
            Line::Set { open_at_login } => vec![register_login(open_at_login)],
            Line::Stopped { .. } => Vec::new(),
        }
    }

    fn spawn(&mut self) -> Vec<Effect> {
        self.server = Server::Starting;
        self.quit_sent = false;
        let Launch { node, entry, home, .. } = &self.launch;
        vec![Effect::Spawn { program: node.clone(), args: vec![entry.into()], cwd: home.clone() }, self.menu()]
    }

    fn ready(&mut self, url: String) -> Vec<Effect> {
        self.server = Server::Ready;
        self.root = Some(url);
        let (held_open, held_place, held_link) = (std::mem::take(&mut self.held_open), self.held_place.take(), self.held_link.take());
        let mut effects = vec![self.desktop()];
        if self.quit_sent {
            return effects;
        }
        // A window that is open already shows a page of the server before, so it moves to this one.
        // An app that a link starts sends no open of its own, because the window shows the link's page.
        if self.window_open || held_open || (!self.launch.hidden && held_link.is_none()) {
            let shown = self.window_place.as_deref().filter(|_| self.window_open);
            effects.push(open_at(shown.or(self.settings.last_place.as_deref())));
        }
        if let Some(place) = held_place {
            effects.push(open_at(Some(&place)));
        }
        if let Some(link) = held_link {
            effects.push(show_link(&link));
        }
        effects
    }

    fn open(&mut self) -> Vec<Effect> {
        if self.window_open {
            return vec![Effect::FocusWindow];
        }
        match self.server {
            Server::Ready => vec![open_at(self.settings.last_place.as_deref())],
            Server::Unstarted | Server::Starting => {
                self.held_open = true;
                Vec::new()
            }
            Server::Stopped { .. } => Vec::new(),
        }
    }

    fn open_place(&mut self, place: String) -> Vec<Effect> {
        match self.server {
            Server::Ready => vec![open_at(Some(&place))],
            Server::Unstarted | Server::Starting => {
                self.held_place = Some(place);
                Vec::new()
            }
            Server::Stopped { .. } => Vec::new(),
        }
    }

    /// Shows a link's page while an entry is ready, and otherwise holds the link: it starts no server.
    fn open_link(&mut self, link: String) -> Vec<Effect> {
        if self.server == Server::Ready {
            return vec![show_link(&link)];
        }
        self.held_link = Some(link);
        match self.server {
            Server::Stopped { .. } if self.window_open => vec![Effect::FocusWindow],
            _ => Vec::new(),
        }
    }

    /// Opens the place that a line of the menu names, or the app where it was when the line has none.
    fn open_listed(&mut self, place: Option<String>) -> Vec<Effect> {
        match place {
            Some(place) => self.open_place(place),
            None => self.open(),
        }
    }

    fn place(&self, url: &str) -> Option<String> {
        place_of(url, self.root.as_deref()?)
    }

    fn window_closed(&mut self, url: &str) -> Vec<Effect> {
        self.window_open = false;
        match self.place(url) {
            Some(place) => {
                self.settings.last_place = Some(place);
                vec![Effect::SaveSettings(self.settings.clone())]
            }
            None => Vec::new(),
        }
    }

    fn stopped(&mut self, reason: String) -> Vec<Effect> {
        // The reason can come after the exit, and a link that came between the two came after the stop.
        if !matches!(self.server, Server::Stopped { .. }) {
            self.held_link = None;
        }
        self.server = Server::Stopped { reason };
        self.activity = Activity::default();
        self.held_open = false;
        self.held_place = None;
        vec![self.menu()]
    }

    fn login_state(&mut self, enabled: bool) -> Vec<Effect> {
        let mut effects = Vec::new();
        if self.settings.open_at_login != enabled {
            self.settings.open_at_login = enabled;
            effects.push(Effect::SaveSettings(self.settings.clone()));
        }
        effects.push(self.menu());
        if self.server == Server::Ready {
            effects.push(self.desktop());
        }
        effects
    }

    fn menu(&self) -> Effect {
        let status = match &self.server {
            Server::Stopped { reason } => Some(format!("Prism's server stopped: {reason}")),
            _ => None,
        };
        Effect::Menu(MenuState { start_server: status.is_some(), status, open_at_login: self.settings.open_at_login })
    }

    fn desktop(&self) -> Effect {
        Effect::Send(json!({ "type": "desktop", "openAtLogin": self.settings.open_at_login }))
    }
}

/// The place of the list that a waiting item is in, without the item.
fn list_place(place: &str) -> String {
    let (path, query) = place.split_once('?').unwrap_or((place, ""));
    let kept: Vec<&str> = query.split('&').filter(|part| !part.is_empty() && !part.starts_with("item=")).collect();
    with_query(path, &kept)
}

/// The place with Settings open over it.
fn settings_place(place: &str) -> String {
    let (path, query) = place.split_once('?').unwrap_or((place, ""));
    let mut parts: Vec<&str> = query.split('&').filter(|part| !part.is_empty() && !part.starts_with("desktop=")).collect();
    parts.push("desktop=settings");
    with_query(path, &parts)
}

fn with_query(path: &str, parts: &[&str]) -> String {
    if parts.is_empty() {
        return path.into();
    }
    format!("{path}?{}", parts.join("&"))
}

fn open_at(place: Option<&str>) -> Effect {
    Effect::Send(json!({ "type": "open", "place": place }))
}

fn show_link(link: &str) -> Effect {
    Effect::Send(json!({ "type": "link", "place": link_place(link) }))
}

fn register_login(enabled: bool) -> Effect {
    Effect::RegisterLogin { enabled, args: vec![HIDDEN.into()] }
}
