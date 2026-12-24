# Third-party notices

## PlantUML

Prism includes selected files from `@plantuml/core` version 1.2026.9 and the matching C4 standard-library bundle, C4-PlantUML 2.14.0.
PlantUML version 1.2026.9 provides these files under the MIT License.
The included license text is at `vendor/plantuml/LICENSE`.
The upstream project is [PlantUML](https://github.com/plantuml/plantuml).

Prism includes these runtime files:

- `plantuml.js`, 3,359,666 bytes
- `viz-global.js`, 1,445,436 bytes
- `c4.min.js`, 182,836 bytes

Prism does not include the GPL JAR, native executables, demos, or unrelated standard-library bundles.

## yaml

Prism includes the browser ECMAScript module build of the `yaml` package version 2.8.1, copied unmodified from its `browser/dist/` folder into `vendor/yaml/`.
Eemeli Aro provides it under the ISC License, and it has no dependencies of its own.
The included license text is at `vendor/yaml/LICENSE`.
The upstream project is [yaml](https://github.com/eemeli/yaml).
Prism uses it to read a repository's `.prism/workflow.yaml`.

## Desktop app

The desktop app's downloads carry more than this repository does, and the plugin carries none of it.
`npm run build:desktop` collects the license texts into the `licenses/` folder of each download, beside the `prism/` folder that holds this file.

### Rust crates

The app is built with [Tauri](https://github.com/tauri-apps/tauri), which the Tauri Programme within The Commons Conservancy provides under the MIT License or the Apache License 2.0, and with the crates that `desktop/Cargo.lock` names.
`licenses/crates.txt` holds the license texts and copyright notices of every crate that the download's platform uses, and where each crate's source is.

These crates are under the Mozilla Public License 2.0, are compiled into the app unmodified, and have their source at the given addresses:

- [`cssparser`](https://crates.io/crates/cssparser) and [`cssparser-macros`](https://crates.io/crates/cssparser-macros)
- [`dtoa-short`](https://crates.io/crates/dtoa-short)
- [`selectors`](https://crates.io/crates/selectors)
- [`option-ext`](https://crates.io/crates/option-ext)

The Linux downloads also carry Tauri's GStreamer plugin, `libgsttauriasset.so`, from [tauri-gstreamer-plugin](https://github.com/tauri-apps/tauri-gstreamer-plugin) under the MIT License or the Apache License 2.0.
The Windows download also links Microsoft's WebView2 loader, whose license is in `licenses/crates.txt` with the crate that carries it.

### Node.js

Each download carries the Node.js program of Prism's native runtime, whose license is in `licenses/node.txt`.

### GTK, WebKitGTK, and the libraries they use

The `.deb` carries none of these libraries and depends on the system's packages.

The AppImage carries [GTK](https://www.gtk.org) and [WebKitGTK](https://webkitgtk.org), which are under the GNU Lesser General Public License, and the libraries they use, under that license or permissive ones.
They come from the packages of the system that built the AppImage, as separate shared libraries under `usr/lib/`, with only the path where they look for each other set, and each package's copyright file is under `usr/share/doc/`.
To replace one, unpack the AppImage with `--appimage-extract`, put your library in its place under `squashfs-root/usr/lib/`, and run `squashfs-root/AppRun`.

The AppImage starts with the [AppImage runtime](https://github.com/AppImage/type2-runtime), under the MIT License, which links [libfuse](https://github.com/libfuse/libfuse) under the GNU Lesser General Public License 2.1, squashfuse, musl, zlib, and zstd; its repository holds their licenses, its source, and how to build it.
