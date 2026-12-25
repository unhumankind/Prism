---
title: Install and update Prism
description: "Install, update, pin, and team-enable the Prism plugin across Claude Code, Codex, and Antigravity."
---

# Install and update Prism

## Install

Prism runs on macOS and Linux (x64 and arm64) and Windows (x64).

**Claude Code**

```text
/plugin marketplace add unhumankind/Prism
/plugin install prism@prism
```

On Claude Code and Antigravity, Prism exposes `wait_for_user_gate` and `verify_slice` via MCP so long waits and test runs auto-background, while all other workflow tools run through the `prism` CLI that the session-start hook adds to `PATH`.
In interactive Claude Code sessions, adding `Bash(prism *)` to allowed tools avoids repeated shell prompts on Prism CLI commands.

**Codex** 0.147.0 or later

```bash
codex plugin marketplace add unhumankind/Prism
codex plugin add prism@prism
```

In Codex, trust the Prism hooks through `/hooks`, then start a new task.

**Antigravity**

```bash
git clone --branch package --depth 1 https://github.com/unhumankind/Prism.git prism
agy plugin install ./prism
```

You can delete the `./prism` folder after `agy plugin install` copies it into `~/.gemini/config/plugins/prism`, or set up Antigravity from the review browser under **Settings** and **Harnesses**.

The first code analysis downloads a pinned runtime and model from Prism's GitHub release, so a restricted network only needs `github.com`.

## Update

```text
/plugin marketplace update prism
/plugin update prism@prism
```

In Codex, run `codex plugin marketplace upgrade prism`, review changed hooks through `/hooks`, and start a new task.
In Antigravity, clone the `package` branch again and run `agy plugin install ./prism`, or align it from Settings below.

The review app can also do this for you: **Settings**, then **Harnesses**, lists the Prism plugin of Claude Code, Codex, and Antigravity and sets each up at the release of your personal Prism server after you confirm outside the browser, and the Settings button suggests it when a plugin's release differs, as [Harnesses in Settings](../review-app/settings-and-harnesses.md#harnesses-in-settings) describes.
A harness set up there takes its plugin from a catalog in Prism's own folder, so the commands above then move it only to the release that Prism last set up, and in Codex `codex plugin marketplace upgrade prism` no longer works, so align Codex from Settings instead.

Both commands install the latest release, and an update moves you only when a new release is published.
Your personal Prism server keeps the release it started with until it restarts, so run `node "<plugin folder>/dist/server/cli.mjs" restart-server` with the updated plugin's folder, such as `~/.claude/plugins/cache/prism/prism/<release>` in Claude Code, to install that release in the [server home](../reference/personal-server.md#server-home), which every harness shares, and move the server to it at once, as [Restart your personal server](../reference/personal-server.md#restart-your-personal-server) describes.
Changes are listed in [CHANGELOG.md](https://github.com/unhumankind/Prism/blob/main/CHANGELOG.md).
Before 1.0, a minor release can include a breaking migration, and [Upgrading and migrations](../reference/upgrading.md) covers the one in 0.10.0 and later changes.

## Pin a version

Each release is also tagged `prism--v<version>`, such as `prism--v0.23.0`, and a marketplace added at that tag installs exactly that release:

```text
/plugin marketplace add unhumankind/Prism@prism--v<version>
```

```bash
codex plugin marketplace add unhumankind/Prism --ref prism--v<version>
```

```bash
git clone --branch prism--v<version> --depth 1 https://github.com/unhumankind/Prism.git prism
agy plugin install ./prism
```

A pinned marketplace receives no updates, so add it again at a newer tag to move.

## Enable Prism for a team

Commit this to `.claude/settings.json` so Claude Code offers Prism to everyone in the project:

```json
{
  "extraKnownMarketplaces": {
    "prism": {
      "source": { "source": "github", "repo": "unhumankind/Prism" }
    }
  },
  "enabledPlugins": { "prism@prism": true }
}
```
