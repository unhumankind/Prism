//! The Prism desktop app: glue that hands what happens on the platform to `prism_desktop_core::Shell` and carries out what it answers.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod glue;
#[cfg(target_os = "macos")]
mod macos;

use glue::{Glue, Input, WINDOW};
use prism_desktop_core::{Arguments, Event, Launch, Settings, Shell, LINK_SCHEME};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode};
use std::sync::mpsc;
use tauri::utils::{platform, Env};
use tauri::{Context, PackageInfo, RunEvent, WindowEvent};

const NODE_VERSION: &str = "24.16.0";

/// What the build put beside the app, and the app's own settings file.
struct Bundle {
    node: PathBuf,
    entry: PathBuf,
    manifest: PathBuf,
    settings: PathBuf,
}

impl Bundle {
    fn of(package: &PackageInfo, identifier: &str) -> Result<Bundle, String> {
        let resources = platform::resource_dir(package, &Env::default()).map_err(|error| format!("no resource folder: {error}"))?;
        let config = dirs::config_dir().ok_or("no folder for the app's settings")?;
        let release = resources.join("prism");
        Ok(Bundle {
            node: resources.join("node").join(if cfg!(windows) { "node.exe" } else { "node" }),
            entry: release.join("dist").join("server").join("desktop-entry.mjs"),
            manifest: release.join(".claude-plugin").join("plugin.json"),
            settings: config.join(identifier).join("desktop.json"),
        })
    }
}

fn main() -> ExitCode {
    let context: Context = tauri::generate_context!();
    let bundle = match Bundle::of(context.package_info(), &context.config().identifier) {
        Ok(bundle) => bundle,
        Err(error) => {
            eprintln!("prism-desktop: {error}");
            return ExitCode::FAILURE;
        }
    };
    let arguments = Arguments::read(std::env::args_os());
    if arguments.check {
        return check(&context, &bundle);
    }
    match run(context, bundle, arguments) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("prism-desktop: {error}");
            ExitCode::FAILURE
        }
    }
}

/// Prints what the bundle holds, and fails when its Node.js or its entry is not the one that the app needs.
fn check(context: &Context, bundle: &Bundle) -> ExitCode {
    let node = version_of(&bundle.node);
    let release = std::fs::read(&bundle.manifest).ok().and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok()).map(|manifest| manifest["version"].clone());
    let report = json!({
        "version": context.package_info().version.to_string(),
        "identifier": context.config().identifier,
        "release": release,
        "node": node,
        "nodePath": bundle.node,
        "entry": bundle.entry,
        "settings": bundle.settings,
        "linkScheme": LINK_SCHEME,
    });
    println!("{report:#}");
    if node.as_deref() == Some(NODE_VERSION) && bundle.entry.is_file() {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}

fn version_of(node: &Path) -> Option<String> {
    let mut command = Command::new(node);
    glue::without_console(&mut command);
    let output = command.arg("--version").output().ok()?;
    Some(String::from_utf8(output.stdout).ok()?.trim().trim_start_matches('v').into())
}

fn run(context: Context, bundle: Bundle, arguments: Arguments) -> Result<(), String> {
    let home = dirs::home_dir().ok_or("no home folder")?;
    let Arguments { hidden, link, .. } = arguments;
    let shell = Shell::new(Settings::load(&bundle.settings), Launch { node: bundle.node, entry: bundle.entry, home, hidden });
    let (sender, receiver) = mpsc::channel();
    let send = {
        let sender = sender.clone();
        move |input| {
            // The glue is gone only while the app exits.
            let _ = sender.send(input);
        }
    };

    // The glue handles `Start` before it reads this.
    if let Some(link) = link {
        send(Input::Event(Event::LinkOpened { link }));
    }

    let second = send.clone();
    let menu = send.clone();
    let window = send.clone();
    let builder = tauri::Builder::default();
    // Tauri takes APPIMAGE for the app's own path, also when it comes from the AppImage that started this app, such as a terminal. Prism
    // ships none, so Tauri gets the environment without it, while the entry still gets the app's own environment unchanged.
    #[cfg(target_os = "linux")]
    let builder = {
        let mut env = Env::default();
        (env.appimage, env.appdir) = (None, None);
        builder.manage(env)
    };
    let app = builder
        // First, so a second start hands over before it does anything else.
        .plugin(tauri_plugin_single_instance::init(move |_, arguments, _| second(Input::Event(Arguments::read(arguments).second_start()))))
        .plugin(tauri_plugin_notification::init())
        // The window's own handlers route each link, and no page may call the plugin that the script would call.
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .on_menu_event(move |_, event| {
            if let Some(item) = glue::menu_item(event.id().as_ref()) {
                menu(Input::Event(Event::Menu(item)));
            }
        })
        .setup(move |app| {
            #[cfg(target_os = "macos")]
            macos::hand_over_termination(sender.clone());
            let glue = Glue::new(app.handle().clone(), shell, bundle.settings, sender, receiver);
            std::thread::Builder::new().name("shell".into()).spawn(move || glue.run())?;
            Ok(())
        })
        .build(context)
        .map_err(|error| error.to_string())?;
    // An app that starts with no window, as at login, shows only its menu bar item from the first moment.
    #[cfg(target_os = "macos")]
    let app = {
        let mut app = app;
        app.set_dock_visibility(!hidden);
        app
    };
    app.run(move |_, event| match event {
        // The last window closed, or the platform asks: only the shell's own exit, which carries a code, ends the app.
        RunEvent::ExitRequested { code: None, api, .. } => api.prevent_exit(),
        RunEvent::WindowEvent { label, event, .. } if label == WINDOW => match event {
            // The glue reads the page's last URL before the window goes.
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                window(Input::CloseWindow);
            }
            WindowEvent::Destroyed => {
                window(Input::Event(Event::Focus(false)));
                window(Input::WindowGone);
            }
            WindowEvent::Focused(focused) => window(Input::Event(Event::Focus(focused))),
            _ => {}
        },
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => window(Input::Event(Event::SecondInstance)),
        // macOS hands over a link this way, never as an argument.
        #[cfg(target_os = "macos")]
        RunEvent::Opened { urls } => {
            for url in urls {
                window(Input::Event(Event::LinkOpened { link: url.into() }));
            }
        }
        _ => {}
    });
    Ok(())
}
