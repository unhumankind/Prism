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
   The uninstaller's choice to delete the app's data removes only the app's own settings and web view data, which [What stays on disk](#what-stays-on-disk) names.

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

On Linux, `prism-desktop --check` prints the app's version, the versions and paths of what it carries, and the path of its settings file, without opening a window.
On macOS, run `/Applications/Prism.app/Contents/MacOS/prism-desktop --check`.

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
