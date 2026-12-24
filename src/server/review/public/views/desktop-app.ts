// The Prism desktop app on the review page: its Settings section, with start at login, its release, and Quit Prism…, and the dialog that asks
// before Prism quits, which the desktop app opens at `?desktop=quit`, as it opens Settings at `?desktop=settings`. Only a server that the desktop app started has the routes behind
// them, so on any other server the page shows none of this.
import { escapeHtml } from "./util.js";

// The desktop app applies a changed start at login and sends back the choice it then holds, usually at once.
const APPLIED_TRIES = 20;
const APPLIED_RETRY_MS = 250;
// The quit place asks this often who started the server before it says that it cannot ask whether to quit.
const FIND_TRIES = 3;
const FIND_RETRY_MS = 250;
const NOTHING_STOPS = "Nothing stops until you choose Quit Prism.";
const SESSIONS_UNREAD = "Sessions may be running. Quitting stops Prism's server, which they use for their gates and records, after its store syncs finish.";
const UNREAD_NOTE = `<prism-inline-note class="quit-message" tone="warning"><prism-icon slot="start" name="warning" size="xs" aria-hidden="true"></prism-icon><span>Prism could not read the running sessions just now.</span><prism-button id="quit-dialog-retry" size="sm" variant="ghost">Try again</prism-button></prism-inline-note>`;
const READ_ONLY = "This tab can only read, so it cannot quit Prism.";

/** How long a session has run, in whole minutes, such as `12 min` or `1 h 5 min`. */
export function runningWords(startedAt: any, now = Date.now()) {
  const started = Date.parse(startedAt ?? "");
  if (!Number.isFinite(started)) return "running";
  const total = Math.floor(Math.max(0, now - started) / 60000);
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (total === 0) return "running less than a minute";
  return `running ${[hours ? `${hours} h` : "", minutes ? `${minutes} min` : ""].filter(Boolean).join(" ")}`;
}

/** What quitting stops, by how many launched sessions run. */
export function quitMessage(count: number) {
  if (count === 0) return "No session runs. Quitting stops Prism's server after its store syncs finish.";
  const [run, use] = count === 1 ? ["1 launched session runs", "this session uses for its"] : [`${count} launched sessions run`, "these sessions use for their"];
  return `${run}. Quitting stops Prism's server, which ${use} gates and records, after its store syncs finish.`;
}

export function sessionRow(session: any, now = Date.now()) {
  return `<prism-row icon="agent" tone="accent" wrap>${escapeHtml(session?.title ?? "")}
    <span slot="description">${escapeHtml(session?.host ?? "")} · ${runningWords(session?.startedAt, now)}</span>
    <span slot="detail">${escapeHtml(session?.project ?? "")}</span>
  </prism-row>`;
}

/**
 * Runs the desktop app's parts of the page. request(route, options) fetches a route of the app's root and resolves to its response, toast
 * shows a message, and onFound runs once the page learns that the desktop app started its server.
 */
export function createDesktopApp({ request, writeHeaders, canWrite, toast, onFound, openSettings }: any) {
  const part = (id: string) => document.getElementById(id) as any;
  const login = part("settings-desktop-login");
  const dialog = part("quit-dialog");
  const confirm = part("quit-dialog-confirm");
  let answer: any = null;
  let reads = 0;
  let finding: Promise<boolean | null> | null = null;
  // The choice that the person made and the desktop app has not sent back yet.
  let asked: boolean | null = null;
  let quitting = false;
  // The running sessions that the quit dialog's own read answered, or null when that read failed.
  let running: any[] | null = null;

  function draw() {
    const shown = asked ?? answer.openAtLogin;
    if (typeof shown === "boolean") login.setAttribute("value", shown ? "on" : "off");
    login.toggleAttribute("disabled", !canWrite() || typeof answer.openAtLogin !== "boolean");
    part("settings-desktop-version").textContent = answer.version;
  }

  function drawQuit() {
    // The page holds the note only while it says something; a further failed read keeps its button, which may have the focus.
    const unread = part("quit-dialog-unread");
    unread.hidden = running !== null;
    if (running !== null) unread.replaceChildren();
    else if (!unread.firstElementChild) unread.innerHTML = UNREAD_NOTE;
    part("quit-dialog-message").textContent = running === null ? SESSIONS_UNREAD : quitMessage(running.length);
    const sessions = part("quit-dialog-sessions");
    sessions.hidden = !running?.length;
    sessions.innerHTML = (running ?? []).map((session: any) => sessionRow(session)).join("");
    part("quit-dialog-note").textContent = canWrite() ? NOTHING_STOPS : READ_ONLY;
    confirm.toggleAttribute("disabled", quitting || !canWrite());
  }

  // Every server names who started it, so the page asks for the desktop app's routes only where they exist; null while the page cannot tell.
  async function isDesktop(): Promise<boolean | null> {
    finding ??= request("api/releases", { cache: "no-store" }).then(async (response: any) => {
      if (!response.ok) throw new Error(`the review app answered ${response.status}.`);
      return (await response.json())?.startedBy === "desktop";
    });
    return finding!.catch(() => {
      finding = null;
      return null;
    });
  }

  /** Reads the desktop app's state again and answers what this read found, or null; a read that fails keeps what the page last showed. */
  async function refresh() {
    if (!(await isDesktop())) return null;
    const read = ++reads;
    const next = await request("api/desktop", { cache: "no-store" }).then((response: any) => response.ok ? response.json() : null).catch(() => null);
    // An answer that a later read overtook still serves while the page has none.
    if (!next || (read !== reads && answer !== null)) return next;
    const first = answer === null;
    answer = next;
    if (first) {
      part("settings-desktop-item").hidden = false;
      onFound();
    }
    draw();
    return next;
  }

  // Sends a change, and answers null once the server took it, or else why it did not.
  async function change(route: string, method: string, body: any) {
    try {
      const response = await request(route, { method, headers: { "Content-Type": "application/json", ...writeHeaders() }, body: JSON.stringify(body) });
      if (response.ok) return null;
      return (await response.json().catch(() => null))?.message ?? `the review app answered ${response.status}.`;
    } catch (error: any) {
      return error?.message || "the review app did not answer.";
    }
  }

  async function chooseLogin(value: boolean) {
    asked = value;
    const failure = await change("api/desktop", "PUT", { openAtLogin: value });
    for (let left = APPLIED_TRIES; failure === null && left > 0 && asked === value; left -= 1) {
      await refresh();
      if (answer.openAtLogin === value) break;
      await new Promise((resolve) => setTimeout(resolve, APPLIED_RETRY_MS));
    }
    // A later choice took this one's place and reports for itself.
    if (asked !== value) return;
    asked = null;
    draw();
    if (failure !== null) toast(`Prism could not save this change: ${failure}`, { tone: "danger" });
    else if (answer.openAtLogin !== value) toast("The desktop app did not change Start at login.", { tone: "danger" });
  }

  // The dialog lists only what its own read found, never what an earlier read did.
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
    // The note and its button are gone once the sessions are read, so the focus goes where the dialog first put it.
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

  login.addEventListener("change", (event: any) => {
    const value = event.detail?.value;
    if (value === "on" || value === "off") void chooseLogin(value === "on");
  });
  part("settings-desktop-quit").addEventListener("click", () => void openQuit());
  part("quit-dialog-unread").addEventListener("click", (event: any) => {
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
  // However the dialog closes, the address stops asking for it, so a reload does not ask again.
  dialog.addEventListener("prism-close", (event: any) => {
    if (event.target === dialog) leaveAddress();
  });

  /** Opens what a `desktop` address parameter names: the quit dialog or Settings. Answers whether it names one of them. */
  function openNamed(name: string | null) {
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
      // Settings is shown once, so the address leaves it at once and the place that the desktop app keeps never names it.
      if (name === "settings") leaveAddress();
      if (!openNamed(name)) void refresh();
    }
  };
}
