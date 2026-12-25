# Visual review

Use the Prism review browser for human review of designs and artifacts when its tools are available, in the browser that the person's `reviewBrowser` from `get_personal_settings` selects: `internal`, `external`, or `auto`, where `auto` uses the internal browser on desktop and the system browser in CLI sessions.

- Record the user gate with its artifacts before opening the browser, so the Attention page lists it.
- Open the browser without an artifact argument so it starts on Attention.
- When the internal browser shows the review or only a URL is available, tell the user that this tab holds no [write session](../SKILL.md#common-terms) and can only read, so they answer in the system browser that `present_review` opens or in the tab that the `open` skill opens, on this or any machine that shares the records, and in the conversation only where Prism reads the [review app as unreachable](../SKILL.md#common-terms), which never answers an approval or correctness gate, and when only a URL is available, also present it with the source artifact paths.
- When no review browser exists, present the source artifacts.
