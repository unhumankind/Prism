// Generated from src/server/review/public/views/desktop-app.ts by scripts/native-build/compile.mjs.
import { escapeHtml } from "./util.js";
const APPLIED_TRIES = 20;
const APPLIED_RETRY_MS = 250;
const FIND_TRIES = 3;
const FIND_RETRY_MS = 250;
const NOTHING_STOPS = "Nothing stops until you choose Quit Prism.";
const SESSIONS_UNREAD = "Sessions may be running. Quitting stops Prism's server, which they use for their gates and records, after its store syncs finish.";
const UNREAD_NOTE = `<prism-inline-note class="quit-message" tone="warning"><prism-icon slot="start" name="warning" size="xs" aria-hidden="true"></prism-icon><span>Prism could not read the running sessions just now.</span><prism-button id="quit-dialog-retry" size="sm" variant="ghost">Try again</prism-button></prism-inline-note>`;
const READ_ONLY = "This tab can only read, so it cannot quit Prism.";
function runningWords(startedAt, now = Date.now()) {
  const started = Date.parse(startedAt ?? "");
  if (!Number.isFinite(started)) return "running";
  const total = Math.floor(Math.max(0, now - started) / 6e4);
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (total === 0) return "running less than a minute";
  return `running ${[hours ? `${hours} h` : "", minutes ? `${minutes} min` : ""].filter(Boolean).join(" ")}`;
}
function quitMessage(count) {
  if (count === 0) return "No session runs. Quitting stops Prism's server after its store syncs finish.";
  const [run, use] = count === 1 ? ["1 launched session runs", "this session uses for its"] : [`${count} launched sessions run`, "these sessions use for their"];
  return `${run}. Quitting stops Prism's server, which ${use} gates and records, after its store syncs finish.`;
}
function sessionRow(session, now = Date.now()) {
  return `<prism-row icon="agent" tone="accent" wrap>${escapeHtml(session?.title ?? "")}
    <span slot="description">${escapeHtml(session?.host ?? "")} \xB7 ${runningWords(session?.startedAt, now)}</span>
    <span slot="detail">${escapeHtml(session?.project ?? "")}</span>
  </prism-row>`;
}
function createDesktopApp({ request, writeHeaders, canWrite, toast, onFound, openSettings }) {
  const part = (id) => document.getElementById(id);
  const login = part("settings-desktop-login");
  const dialog = part("quit-dialog");
  const confirm = part("quit-dialog-confirm");
  let answer = null;
  let reads = 0;
  let finding = null;
  let asked = null;
  let quitting = false;
  let running = null;
  function draw() {
    const shown = asked ?? answer.openAtLogin;
    if (typeof shown === "boolean") login.setAttribute("value", shown ? "on" : "off");
    login.toggleAttribute("disabled", !canWrite() || typeof answer.openAtLogin !== "boolean");
    part("settings-desktop-version").textContent = answer.version;
  }
  function drawQuit() {
    const unread = part("quit-dialog-unread");
    unread.hidden = running !== null;
    if (running !== null) unread.replaceChildren();
    else if (!unread.firstElementChild) unread.innerHTML = UNREAD_NOTE;
    part("quit-dialog-message").textContent = running === null ? SESSIONS_UNREAD : quitMessage(running.length);
    const sessions = part("quit-dialog-sessions");
    sessions.hidden = !running?.length;
    sessions.innerHTML = (running ?? []).map((session) => sessionRow(session)).join("");
    part("quit-dialog-note").textContent = canWrite() ? NOTHING_STOPS : READ_ONLY;
    confirm.toggleAttribute("disabled", quitting || !canWrite());
  }
  async function isDesktop() {
    finding ??= request("api/releases", { cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error(`the review app answered ${response.status}.`);
      return (await response.json())?.startedBy === "desktop";
    });
    return finding.catch(() => {
      finding = null;
      return null;
    });
  }
  async function refresh() {
    if (!await isDesktop()) return null;
    const read = ++reads;
    const next = await request("api/desktop", { cache: "no-store" }).then((response) => response.ok ? response.json() : null).catch(() => null);
    if (!next || read !== reads && answer !== null) return next;
    const first = answer === null;
    answer = next;
    if (first) {
      part("settings-desktop-item").hidden = false;
      onFound();
    }
    draw();
    return next;
  }
  async function change(route, method, body) {
    try {
      const response = await request(route, { method, headers: { "Content-Type": "application/json", ...writeHeaders() }, body: JSON.stringify(body) });
      if (response.ok) return null;
      return (await response.json().catch(() => null))?.message ?? `the review app answered ${response.status}.`;
    } catch (error) {
      return error?.message || "the review app did not answer.";
    }
  }
  async function chooseLogin(value) {
    asked = value;
    const failure = await change("api/desktop", "PUT", { openAtLogin: value });
    for (let left = APPLIED_TRIES; failure === null && left > 0 && asked === value; left -= 1) {
      await refresh();
      if (answer.openAtLogin === value) break;
      await new Promise((resolve) => setTimeout(resolve, APPLIED_RETRY_MS));
    }
    if (asked !== value) return;
    asked = null;
    draw();
    if (failure !== null) toast(`Prism could not save this change: ${failure}`, { tone: "danger" });
    else if (answer.openAtLogin !== value) toast("The desktop app did not change Start at login.", { tone: "danger" });
  }
  async function readRunning() {
    running = (await refresh())?.running ?? null;
    drawQuit();
  }
  async function openQuit() {
    let desktop = await isDesktop();
    for (let left = FIND_TRIES - 1; desktop === null && left > 0; left -= 1) {
      await new Promise((resolve) => setTimeout(resolve, FIND_RETRY_MS));
      desktop = await isDesktop();
    }
    if (desktop === null) toast("Prism could not ask whether to quit: the review app did not answer.", { tone: "danger", action: { text: "Try again", run: () => void openQuit() } });
    if (!desktop) return;
    await readRunning();
    dialog.show();
  }
  async function retryRunning() {
    await readRunning();
    if (running !== null && dialog.isOpen) part("quit-dialog-keep").focus();
  }
  async function quit() {
    if (quitting) return;
    quitting = true;
    drawQuit();
    const failure = await change("api/desktop/quit", "POST", {});
    quitting = false;
    drawQuit();
    if (failure !== null) {
      toast(`Prism could not quit: ${failure}`, { tone: "danger" });
      return;
    }
    dialog.close();
    toast("Prism is quitting.");
  }
  login.addEventListener("change", (event) => {
    const value = event.detail?.value;
    if (value === "on" || value === "off") void chooseLogin(value === "on");
  });
  part("settings-desktop-quit").addEventListener("click", () => void openQuit());
  part("quit-dialog-unread").addEventListener("click", (event) => {
    if (event.target.closest("#quit-dialog-retry")) void retryRunning();
  });
  part("quit-dialog-keep").addEventListener("click", () => dialog.close());
  confirm.addEventListener("click", () => void quit());
  function leaveAddress() {
    const url = new URL(location.href);
    if (!url.searchParams.has("desktop")) return;
    url.searchParams.delete("desktop");
    history.replaceState(history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }
  dialog.addEventListener("prism-close", (event) => {
    if (event.target === dialog) leaveAddress();
  });
  function openNamed(name) {
    if (name === "quit") void openQuit();
    else if (name === "settings") openSettings();
    else return false;
    return true;
  }
  return {
    refresh,
    /** Whether the desktop app started this server, as far as the page has read. */
    found: () => answer !== null,
    openNamed,
    /** Reads the desktop app's state as the page loads, and opens what the address asks for. */
    start: () => {
      const name = new URLSearchParams(location.search).get("desktop");
      if (name === "settings") leaveAddress();
      if (!openNamed(name)) void refresh();
    }
  };
}
export {
  createDesktopApp,
  quitMessage,
  runningWords,
  sessionRow
};
