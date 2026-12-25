---
title: Desktop app
description: "Build, install, use, replace, and remove the local alpha of the Prism desktop app on macOS, Windows, and Linux."
---

# Desktop app

The Prism desktop app opens the [review app](review-app/index.md) in a window of its own and runs Prism's server, with no harness and no plugin installed.
It is a local alpha: there is no download to fetch and no automatic update, so you build it from a checkout on the machine that will run it.
The build carries no developer signature, only a local one on macOS.

The app runs the same Prism server as the plugin of the same version.
When a Prism server of a plugin session already runs on the machine, the app asks it to close and takes its place, and your plugin sessions then use the app's server.

## Prepare a checkout to build from

Every platform needs [Git](https://git-scm.com), [Node.js](https://nodejs.org) 22 or later, and Rust, which [rustup](https://rustup.rs) installs.
The sections below name what else each platform needs.

A build takes a few minutes and about 5 GB of disk space, and the first one downloads the packages and tools it uses.
It writes the platform's download and `downloads.json`, which lists it, to `dist/desktop/`.
A build that cannot finish says why on a line that starts with `desktop build:`.

## macOS

1. Install Apple's command line tools with `xcode-select --install`.
2. Build the app in a terminal:

   ```bash
   git clone https://github.com/unhumankind/Prism.git
   cd Prism
   npm ci --prefix scripts/native-build --ignore-scripts
   npm ci --prefix src/native-runtime --ignore-scripts
   npm ci --prefix desktop --ignore-scripts
   npm run build:native
   npm run build:desktop
   ```

3. Install it: open `dist/desktop/Prism-<version>-darwin-arm64.dmg`, or `darwin-x64` on an Intel Mac, and drag **Prism** to **Applications**.
4. Open **Prism** from **Applications**.
5. To replace it with a newer build, run `git pull`, repeat the commands of step 2 from the first `npm ci`, [let your launched sessions end](#before-you-replace-or-remove-the-app), choose **Quit Prism** in the menu bar item, and install the new `.dmg` over the old app.
6. To remove it, turn off **Start at login** in Settings under **Desktop app**, [let your launched sessions end](#before-you-replace-or-remove-the-app), choose **Quit Prism**, and move **Prism** from **Applications** to the Trash.
   macOS forgets that Prism opens [its links](#open-a-link-in-the-app) once the app is gone.

The app needs macOS 13.5 or later.

## Windows

1. Install the [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) with **Desktop development with C++**.
   The window also needs the Microsoft Edge WebView2 Runtime, which Windows 11 includes; on Windows 10 without it, install it from [Microsoft](https://developer.microsoft.com/microsoft-edge/webview2/), because Prism's installer does not.
2. Build the app in PowerShell:

   ```powershell
   git clone https://github.com/unhumankind/Prism.git
   cd Prism
   npm ci --prefix scripts/native-build --ignore-scripts
   npm ci --prefix src/native-runtime --ignore-scripts
   npm ci --prefix desktop --ignore-scripts
   npm run build:native
   npm run build:desktop
   ```

3. Install it: run `dist\desktop\Prism-<version>-win32-x64.exe`, which installs for your user only and asks for no administrator.
4. Open **Prism** from the Start menu.
5. To replace it with a newer build, run `git pull`, repeat the commands of step 2 from the first `npm ci`, [let your launched sessions end](#before-you-replace-or-remove-the-app), choose **Quit Prism** in the tray item, and run the new installer.
6. To remove it, turn off **Start at login** in Settings under **Desktop app**, [let your launched sessions end](#before-you-replace-or-remove-the-app), choose **Quit Prism**, and uninstall **Prism** under **Settings**, **Apps**, **Installed apps**.
   The uninstaller also removes the registration of [Prism's links](#open-a-link-in-the-app).
   Its choice to delete the app's data removes only the app's own settings and web view data, which [What stays on disk](#what-stays-on-disk) names.

## Linux

1. Install the build tools and libraries, on Debian 13, Ubuntu 24.04, or later:

   ```bash
   sudo apt-get install build-essential pkg-config dpkg-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev
   ```

2. Build the app:

   ```bash
   git clone https://github.com/unhumankind/Prism.git
   cd Prism
   npm ci --prefix scripts/native-build --ignore-scripts
   npm ci --prefix src/native-runtime --ignore-scripts
   npm ci --prefix desktop --ignore-scripts
   npm run build:native
   npm run build:desktop
   ```

3. Install the `.deb` with `sudo apt-get install ./dist/desktop/Prism-<version>-linux-x64.deb`, or `linux-arm64` on an ARM machine.
   The `.deb` is the only Linux download, so the app needs a distribution that installs `.deb` packages.
4. Open **Prism** from your applications menu, or run `prism-desktop`.
5. To replace it with a newer build, run `git pull`, repeat the commands of step 2 from the first `npm ci`, [let your launched sessions end](#before-you-replace-or-remove-the-app), choose **Quit Prism** in the tray item, and run `sudo apt-get install --reinstall ./dist/desktop/Prism-<version>-linux-x64.deb`.
   `--reinstall` matters, because a newer build often has the same version, and `apt-get` then keeps the old one without it.
6. To remove it, turn off **Start at login** in Settings under **Desktop app**, [let your launched sessions end](#before-you-replace-or-remove-the-app), choose **Quit Prism**, and run `sudo apt-get remove prism`.
   That also removes the registration of [Prism's links](#open-a-link-in-the-app).

On GNOME, the tray item shows only with an extension such as [AppIndicator and KStatusNotifierItem Support](https://extensions.gnome.org/extension/615/appindicator-support/), which Ubuntu includes.
Without the tray item, open the window by starting Prism again, and quit with **Quit Prism…** in Settings under **Desktop app**.

## Before you replace or remove the app

**Quit Prism** closes the app and its server, and your launched sessions go on.
They still run on the app's own files, so end them first: wait until the Agents page lists none as running, or stop them there.
If you replace or remove the app while a session runs, Prism can miss how that session ended, and on Windows the installer cannot replace or delete a file that is in use.

## Use the app

Closing the window keeps Prism's server, your launched sessions, and the questions they wait on running.
The item in the menu bar on macOS, or in the system tray on Windows and Linux, stays.
On macOS, Prism shows its Dock icon only while its window is open, so without a window it is also missing from the app switcher.
If the menu bar has no room for the item, open Prism again from **Applications** or Spotlight to get the window back.

The item offers:

- **3 questions wait for you** opens Attention, and shows only while a question waits.
  It counts every workspace that Prism lists, and opens the workspace of the first question.
- **2 sessions running** opens the Agents page, and shows only while a launched session runs.
- **Open Prism** opens the window at the place you last viewed.
- **Settings…** opens Prism's Settings in the window.
- **Quit Prism** stops the server after its pending store syncs and closes the app.
  While a launched session runs, a dialog first names each one, and the server goes on until you choose **Quit Prism** there.
  The sessions themselves go on after the quit.
- **Start Prism's server** appears when the server has stopped by itself, below the reason.

To start Prism's server when you log in, with no window open, turn on **Start at login** in Settings under **Desktop app**; it is off until you do.

While no Prism window is in front, a system notification tells you when a question waits for you, and choosing it opens that question.
Questions that arrive together, or that already wait when Prism starts, share one notification, which opens the first of them.
A question that two of your workspaces share, because both use the same record store, notifies you once.
On macOS, quitting Prism removes its notifications, and the next start tells you again what still waits.

The window shows only Prism; a link to anywhere else opens in your default browser.
When Prism opens a page of its own that a browser would show in a new tab, such as the component catalog, the same window shows it, and **Back** in its right-click menu returns.

When you log out of macOS, restart, or shut down, macOS waits until Prism has quit.
If a launched session runs, Prism calls the log-out off and shows the same dialog, so choose **Quit Prism** there and log out again.

On Linux, `prism-desktop --check` prints the app's version, the versions and paths of what it carries, the path of its settings file, and the scheme of its links as `linkScheme`, without opening a window.
On macOS, run `/Applications/Prism.app/Contents/MacOS/prism-desktop --check`.

## Open a link in the app

A link that starts with `prism://open/` opens its page in the app's window, wherever you choose it, such as in a chat, an email, or a terminal.
The app starts when it does not run.
When Prism's server has stopped by itself, the link waits until you choose **Start Prism's server**.

| Link | Page |
|---|---|
| `prism://open/` | Prism's start page, in the workspace used most recently |
| `prism://open/w/0123456789abcdef/` | A workspace |
| `prism://open/w/0123456789abcdef/?artifact=roadmap` | A page of the workspace, here its roadmap |
| `prism://open/w/0123456789abcdef/?artifact=attention&item=<item>` | One item of the workspace's Attention |

Prism writes no such link itself yet, so you make one from the address that the page has in a browser, such as `http://127.0.0.1:52100/session/<key>/w/0123456789abcdef/?artifact=roadmap`:

1. Replace everything before `w/` with `prism://open/`.
2. After the `?`, keep only `artifact=…` and, in a link to an Attention item, `item=…`, each as the address writes it, and remove every other parameter, such as `scopes=…`.
3. Remove a `#` and what follows it.

Prism shows its start page for a link of any other form.
A workspace that uses a record store has the same link on every machine that lists it, while the link of a workspace without a store works only on the machine that you made it on.
When this machine does not list the workspace, the workspace used most recently opens with a notice that says so.

A link only opens a page.
It answers no question, changes nothing, and brings no permission to make changes, because any web page can hold one.
So a window that opens for a link can only read: it shows the banner `This tab can only read.`, whose button **Open a tab that can make changes** gives this window the permission when you choose it.
A window that you opened yourself, and that can make changes, still can after it shows a link's page.
[Which tabs can make changes](review-app/settings-and-harnesses.md#which-tabs-can-make-changes) explains the permission.

Installing the app registers the `prism` links for it, and removing the app removes the registration:

| Platform | What registers the links | What removes the registration |
|---|---|---|
| macOS | The app itself, which names them in its `Info.plist` | Moving the app to the Trash and emptying it |
| Windows | The installer, for your user only, in the registry under `HKEY_CURRENT_USER\Software\Classes\prism` | The uninstaller, unless another app has taken the links over |
| Linux | The package, in `/usr/share/applications/Prism.desktop` | Removing the package |

When another app registers the same links, your system decides which of the two opens them.

## What stays on disk

Removing the app or replacing it with a newer build leaves Prism's records, record store clones, checkouts, and settings where they are.
They are in your projects and in Prism's [application folder](shared-records/setup-and-sync.md#application-folder), which the plugin uses too, so delete that folder only when you no longer use Prism in any form.

The app keeps its own settings, whether it starts at login and the place you last viewed, in `desktop.json`:

| Platform | `desktop.json` | Web view data |
|---|---|---|
| macOS | `~/Library/Application Support/local.prism.desktop-alpha/` | `~/Library/WebKit/local.prism.desktop-alpha/` |
| Windows | `%APPDATA%\local.prism.desktop-alpha\` | `%LOCALAPPDATA%\local.prism.desktop-alpha\` |
| Linux | `~/.config/local.prism.desktop-alpha/` | `~/.local/share/local.prism.desktop-alpha/` |

You can delete these folders after you remove the app; they hold no record.

When you remove the app with **Start at login** still on, its login entry stays too on macOS and Linux and starts nothing: `~/Library/LaunchAgents/Prism.plist` on macOS and `~/.config/autostart/Prism.desktop` on Linux.
On Windows, the uninstaller removes it.

The registration of [Prism's links](#open-a-link-in-the-app) goes with the app on every platform.
