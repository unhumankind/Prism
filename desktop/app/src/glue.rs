//! Carries out the shell's effects, on a thread of its own: Tauri hands each call to the main thread, which must not wait for itself.

use prism_desktop_core::{route, show_script, Activity, Effect, Event, MenuItem, MenuState, Notice, PendingQuit, QuitAnswer, Route, Settings, Shell};
use serde_json::Value;
use std::collections::VecDeque;
use std::ffi::OsString;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{ChildStdin, Command, Stdio};
use std::sync::mpsc::{Receiver, Sender};
use std::sync::{Arc, Mutex, PoisonError};
#[cfg(target_os = "macos")]
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem as Item, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_autostart::{AutoLaunchManager, ManagerExt};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

pub const WINDOW: &str = "main";
const TRAY: &str = "tray";
const PLACE: &str = "place";
const MENU: [(&str, MenuItem); 6] = [
    ("waiting", MenuItem::Waiting),
    ("running", MenuItem::Running),
    ("open", MenuItem::Open),
    ("settings", MenuItem::Settings),
    ("quit", MenuItem::Quit),
    ("start-server", MenuItem::StartServer),
];

#[cfg(target_os = "macos")]
const DOCK_ICON_SETTLES: Duration = Duration::from_millis(1200);

type Failure = Box<dyn std::error::Error>;

/// What reaches the glue's thread.
pub enum Input {
    Event(Event),
    /// One line of the entry's standard output.
    Line(String),
    /// The person closes the window, which stays open until its URL is read.
    CloseWindow,
    WindowGone,
    /// A page of the server that the window's page asked to open in another window.
    Show(String),
    /// The Dock icon can go now, unless a window has opened since.
    #[cfg(target_os = "macos")]
    HideDockIcon,
}

/// The tray menu's choice with this id.
pub fn menu_item(id: &str) -> Option<MenuItem> {
    MENU.iter().find(|(name, _)| *name == id).map(|(_, item)| *item)
}

fn menu_id(item: MenuItem) -> &'static str {
    MENU.iter().find(|(_, listed)| *listed == item).map_or("", |(name, _)| name)
}

/// Keeps Windows from opening a console window for a child of an app that has none.
pub fn without_console(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = command;
}

pub struct Glue {
    app: AppHandle,
    shell: Shell,
    settings: PathBuf,
    sender: Sender<Input>,
    receiver: Receiver<Input>,
    /// Inputs that came while the glue waited for the window to go.
    waiting: VecDeque<Input>,
    /// The shell's root, which the window's handlers read on the main thread.
    root: Arc<Mutex<String>>,
    /// The open window's URL when it was last read, for a window that goes without being asked.
    window_url: Option<String>,
    entry: Option<ChildStdin>,
    /// What the tray menu shows now.
    menu: Option<(MenuState, Activity)>,
    /// The platform's request to quit, which macOS holds a log-out for until it is answered.
    pending: PendingQuit,
    exiting: bool,
    /// When the window last brought the Dock icon back.
    #[cfg(target_os = "macos")]
    dock_shown: Option<Instant>,
}

impl Glue {
    pub fn new(app: AppHandle, shell: Shell, settings: PathBuf, sender: Sender<Input>, receiver: Receiver<Input>) -> Glue {
        Glue {
            app,
            shell,
            settings,
            sender,
            receiver,
            waiting: VecDeque::new(),
            root: Arc::default(),
            window_url: None,
            entry: None,
            menu: None,
            pending: PendingQuit::default(),
            exiting: false,
            #[cfg(target_os = "macos")]
            dock_shown: None,
        }
    }

    pub fn run(mut self) {
        let chosen = self.sender.clone();
        let _ = self.app.notification().on_action(move |performed| {
            let place = performed.notification().and_then(|notification| notification.extra().get(PLACE)).and_then(Value::as_str);
            if let Some(place) = place {
                let _ = chosen.send(Input::Event(Event::NoticeChosen { place: place.into() }));
            }
        });
        // Those of a process that ended without its exit effect.
        clear_notifications();
        self.handle(Event::Start);
        while !self.exiting {
            let Some(input) = self.waiting.pop_front().or_else(|| self.receiver.recv().ok()) else { return };
            self.take(input);
        }
    }

    fn take(&mut self, input: Input) {
        match input {
            Input::Event(event) => {
                if event == Event::PlatformQuit {
                    self.pending.asked();
                }
                // Settings opens over the page that the window shows now.
                if event == Event::Menu(MenuItem::Settings) {
                    if let Some(url) = self.read_window_url() {
                        self.handle(Event::WindowAt { url });
                    }
                }
                self.handle(event);
            }
            Input::Line(line) => {
                if let Some(url) = self.read_window_url() {
                    self.handle(Event::WindowAt { url });
                }
                self.handle(Event::Line(line));
            }
            Input::CloseWindow => self.close_window(),
            Input::WindowGone => self.window_gone(),
            Input::Show(url) => self.carry_out(Effect::ShowWindow { url }),
            #[cfg(target_os = "macos")]
            Input::HideDockIcon => self.hide_dock_icon(),
        }
    }

    fn handle(&mut self, event: Event) {
        let effects = self.shell.handle(event);
        if let Some(root) = self.shell.root() {
            let mut shared = self.root.lock().unwrap_or_else(PoisonError::into_inner);
            if *shared != root {
                *shared = root.into();
            }
        }
        for effect in effects {
            self.carry_out(effect);
        }
        if let Some((state, _)) = self.menu.as_ref().filter(|(_, activity)| activity != self.shell.activity()) {
            let state = state.clone();
            self.carry_out(Effect::Menu(state));
        }
    }

    fn carry_out(&mut self, effect: Effect) {
        let answer = self.pending.answer(&effect);
        match answer {
            Some(QuitAnswer::Stay) => answer_platform(false),
            Some(QuitAnswer::AskAgain) => self.waiting.push_back(Input::Event(Event::PlatformQuit)),
            Some(QuitAnswer::Go) | None => {}
        }
        let done = match effect {
            Effect::Spawn { program, args, cwd } => self.spawn(&program, &args, &cwd),
            Effect::Send(message) => self.send(&message),
            Effect::ShowWindow { url } => self.show_window(&url),
            Effect::FocusWindow => self.window().map_or(Ok(()), |window| focus(&window)),
            Effect::Menu(state) => self.show_menu(state),
            Effect::RegisterLogin { enabled, args } => self.register_login(enabled, args),
            Effect::SaveSettings(settings) => self.save(&settings),
            Effect::Notify(notice) => self.notify(notice),
            Effect::Exit => {
                self.exiting = true;
                clear_notifications();
                // The platform that asked ends the app itself once it hears the answer, and then goes on with what it asked for.
                if answer == Some(QuitAnswer::Go) {
                    answer_platform(true);
                } else {
                    self.app.exit(0);
                }
                Ok(())
            }
        };
        if let Err(error) = done {
            eprintln!("prism-desktop: {error}");
        }
    }

    /// Starts the entry with the app's own environment. Its lines come in order, and its exit after the last of them.
    fn spawn(&mut self, program: &Path, args: &[OsString], cwd: &Path) -> Result<(), Failure> {
        let mut command = Command::new(program);
        command.args(args).current_dir(cwd).stdin(Stdio::piped()).stdout(Stdio::piped());
        without_console(&mut command);
        let sender = self.sender.clone();
        let exited = move || {
            let _ = sender.send(Input::Event(Event::EntryExited));
        };
        let mut child = match command.spawn() {
            Ok(child) => child,
            Err(error) => {
                exited();
                return Err(format!("the server's entry did not start: {error}").into());
            }
        };
        self.entry = child.stdin.take();
        let output = child.stdout.take();
        let sender = self.sender.clone();
        std::thread::Builder::new().name("entry".into()).spawn(move || {
            let mut output = output.map(BufReader::new);
            let mut line = Vec::new();
            while let Some(Ok(1..)) = output.as_mut().map(|output| output.read_until(b'\n', &mut line)) {
                let _ = sender.send(Input::Line(String::from_utf8_lossy(&line).trim_end().into()));
                line.clear();
            }
            let _ = child.wait();
            exited();
        })?;
        Ok(())
    }

    fn send(&mut self, message: &Value) -> Result<(), Failure> {
        // An entry that is gone reads nothing, and its exit tells the shell so.
        if let Some(entry) = &mut self.entry {
            entry.write_all(format!("{message}\n").as_bytes())?;
        }
        Ok(())
    }

    fn window(&self) -> Option<WebviewWindow> {
        self.app.get_webview_window(WINDOW)
    }

    fn read_window_url(&mut self) -> Option<String> {
        let url = self.window()?.url().ok()?.to_string();
        self.window_url = Some(url.clone());
        Some(url)
    }

    /// Shows a page of the server in the one window; any other URL goes where `route` says.
    fn show_window(&mut self, url: &str) -> Result<(), Failure> {
        if !stays(&self.app, url, &self.root) {
            return Ok(());
        }
        let url = Url::parse(url)?;
        if let Some(window) = self.window() {
            window.eval(show_script(url.as_str()))?;
            return focus(&window);
        }
        let (app, root) = (self.app.clone(), self.root.clone());
        let in_window = move |url: &Url| stays(&app, url.as_str(), &root);
        let (sender, new_window) = (self.sender.clone(), in_window.clone());
        self.window_url = Some(url.to_string());
        let data = self.app.path().app_local_data_dir()?;
        // The web view keeps each address it loads there, the server's secret one among them, in files that other accounts can read.
        #[cfg(target_os = "linux")]
        prism_desktop_core::private_folder(&data).map_err(|error| format!("{}: {error}", data.display()))?;
        #[cfg(target_os = "macos")]
        self.show_dock_icon()?;
        let window = WebviewWindowBuilder::new(&self.app, WINDOW, WebviewUrl::External(url))
            .title("Prism")
            .data_directory(data)
            .inner_size(1280.0, 860.0)
            .min_inner_size(480.0, 360.0)
            // The page takes dropped files and moves items itself, as it does in a browser.
            .disable_drag_drop_handler()
            .on_navigation(in_window)
            .on_new_window(move |url, _| {
                if new_window(&url) {
                    let _ = sender.send(Input::Show(url.into()));
                }
                NewWindowResponse::Deny
            })
            .build()?;
        self.handle(Event::WindowOpened);
        // An app that had no Dock icon is not the active one, so its window would open behind the others.
        if cfg!(target_os = "macos") {
            focus(&window)?;
        }
        Ok(())
    }

    /// Reads where the window is, closes it, and waits until it is gone, so that the next window can take its name.
    fn close_window(&mut self) {
        let Some(window) = self.window() else { return };
        self.read_window_url();
        if window.destroy().is_err() {
            return;
        }
        while let Ok(input) = self.receiver.recv() {
            if matches!(input, Input::WindowGone) {
                return self.window_gone();
            }
            self.waiting.push_back(input);
        }
    }

    fn window_gone(&mut self) {
        if let Some(url) = self.window_url.take() {
            self.handle(Event::WindowClosed { url });
        }
        #[cfg(target_os = "macos")]
        self.hide_dock_icon();
    }

    #[cfg(target_os = "macos")]
    fn show_dock_icon(&mut self) -> Result<(), Failure> {
        self.dock_shown = Some(Instant::now());
        self.app.set_dock_visibility(true)?;
        Ok(())
    }

    /// Leaves only the menu bar item while no window is open. Tauri ignores a request to hide the icon in the second after it was shown,
    /// because macOS can then keep two of them, so an earlier one waits.
    #[cfg(target_os = "macos")]
    fn hide_dock_icon(&self) {
        if self.window().is_some() {
            return;
        }
        let wait = self.dock_shown.map_or(Duration::ZERO, |shown| DOCK_ICON_SETTLES.saturating_sub(shown.elapsed()));
        if !wait.is_zero() {
            let sender = self.sender.clone();
            std::thread::spawn(move || {
                std::thread::sleep(wait);
                let _ = sender.send(Input::HideDockIcon);
            });
        } else if let Err(error) = self.app.set_dock_visibility(false) {
            eprintln!("prism-desktop: the Dock icon: {error}");
        }
    }

    fn show_menu(&mut self, state: MenuState) -> Result<(), Failure> {
        let (app, activity) = (self.app.clone(), self.shell.activity().clone());
        self.menu = Some((state.clone(), activity.clone()));
        self.app.run_on_main_thread(move || {
            if let Err(error) = draw_menu(&app, &state, &activity) {
                eprintln!("prism-desktop: the tray menu: {error}");
            }
        })?;
        Ok(())
    }

    /// Registers start at login, and tells the shell the state that the system then reports.
    fn register_login(&mut self, enabled: bool, args: Vec<String>) -> Result<(), Failure> {
        if self.app.try_state::<AutoLaunchManager>().is_none() {
            self.app.plugin(tauri_plugin_autostart::Builder::new().args(args).build())?;
        }
        let login = self.app.autolaunch();
        let registered = if enabled { login.enable() } else { login.disable() };
        let state = login.is_enabled();
        self.waiting.push_back(Input::Event(Event::LoginState(state.as_ref().is_ok_and(|state| *state))));
        registered.and(state.map(|_| ())).map_err(|error| format!("start at login: {error}").into())
    }

    fn save(&self, settings: &Settings) -> Result<(), Failure> {
        settings.save(&self.settings).map_err(|error| format!("{}: {error}", self.settings.display()).into())
    }

    fn notify(&self, notice: Notice) -> Result<(), Failure> {
        self.app.notification().builder().title(notice.title).body(notice.body).extra(PLACE, notice.place).show()?;
        Ok(())
    }
}

/// Removes the notifications whose choice nobody would hear, on macOS, where they outlive the app that showed them.
fn clear_notifications() {
    #[cfg(target_os = "macos")]
    crate::macos::clear_notifications();
}

/// Answers the platform's request to quit. Only macOS waits for an answer.
fn answer_platform(quits: bool) {
    #[cfg(target_os = "macos")]
    crate::macos::answer_termination(quits);
    #[cfg(not(target_os = "macos"))]
    let _ = quits;
}

fn focus(window: &WebviewWindow) -> Result<(), Failure> {
    window.unminimize()?;
    window.show()?;
    window.set_focus()?;
    Ok(())
}

/// Whether the window shows the URL; one that belongs in the person's browser opens there.
fn stays(app: &AppHandle, url: &str, root: &Mutex<String>) -> bool {
    let root = root.lock().unwrap_or_else(PoisonError::into_inner).clone();
    match route(url, &root) {
        Route::Window => return true,
        Route::Browser => {
            if let Err(error) = app.opener().open_url(url, None::<&str>) {
                eprintln!("prism-desktop: the browser did not open: {error}");
            }
        }
        Route::Refuse => {}
    }
    false
}

/// Draws the tray item's menu, and the item itself the first time.
fn draw_menu(app: &AppHandle, state: &MenuState, activity: &Activity) -> tauri::Result<()> {
    let item = |choice, text: &str| Item::with_id(app, menu_id(choice), text, true, None::<&str>);
    let menu = Menu::new(app)?;
    let lines = [(MenuItem::Waiting, activity.waiting()), (MenuItem::Running, activity.running())];
    for (choice, text) in &lines {
        if let Some(text) = text {
            menu.append(&item(*choice, text)?)?;
        }
    }
    if lines.iter().any(|(_, text)| text.is_some()) {
        menu.append(&PredefinedMenuItem::separator(app)?)?;
    }
    menu.append(&item(MenuItem::Open, "Open Prism")?)?;
    if !state.start_server {
        menu.append(&item(MenuItem::Settings, "Settings…")?)?;
    }
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    menu.append(&item(MenuItem::Quit, "Quit Prism")?)?;
    if state.status.is_some() || state.start_server {
        menu.append(&PredefinedMenuItem::separator(app)?)?;
    }
    if let Some(status) = &state.status {
        menu.append(&Item::new(app, status, false, None::<&str>)?)?;
    }
    if state.start_server {
        menu.append(&item(MenuItem::StartServer, "Start Prism's server")?)?;
    }
    if let Some(tray) = app.tray_by_id(TRAY) {
        return tray.set_menu(Some(menu));
    }
    // The macOS menu bar colors a template image itself; the other systems show the app's own icon.
    let tray = TrayIconBuilder::with_id(TRAY);
    let tray = if cfg!(target_os = "macos") { tray.icon_templated(tauri::include_image!("icons/tray-template.png")) } else { tray.icon(tauri::include_image!("icons/32x32.png")) };
    tray.tooltip("Prism").menu(&menu).build(app)?;
    Ok(())
}
