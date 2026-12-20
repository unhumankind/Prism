---
name: open
description: "Open the Prism app in the person's browser on Attention, or on artifacts they name, in a tab that can make changes. Use when the person asks to open Prism, the Prism app, the review browser, or Attention."
sdm: "0.3"
---

# Open the Prism app

1. Call `present_review` in the active project root (via `prism present_review` or MCP), passing the project-relative paths of any artifacts the person names as `artifacts`.
2. If `present_review` is unavailable or fails, run `prism review` in the project root with the first named artifact path as its argument, using `<plugin folder>/dist/server/bin/prism` when `prism` is not on `PATH`, where the plugin folder is two folders above this file.
3. Report the URL in one line.
4. If Prism reports that it could not open a browser, tell the person that the URL opens a tab that can only read.
