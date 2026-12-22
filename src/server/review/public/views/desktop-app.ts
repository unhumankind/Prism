// The Prism desktop app on the review page: its Settings section, with start at login, its release, and Quit Prism…, and the dialog that asks
// before Prism quits, which the desktop app opens at `?desktop=quit`. Only a server that the desktop app started has the routes behind
// them, so on any other server the page shows none of this.
import { escapeHtml } from "./util.js";

// The desktop app applies a changed start at login and sends back the choice it then holds, usually at once.
const APPLIED_TRIES = 20;
const APPLIED_RETRY_MS = 250;
const NOTHING_STOPS = "Nothing stops until you choose Quit Prism.";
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
export function createDesktopApp({ request, writeHeaders, canWrite, toast, onFound }: any) {
  const part = (id: string) => document.getElementById(id) as any;
  const login = part("settings-desktop-login");
  const dialog = part("quit-dialog");
  const confirm = part("quit-dialog-confirm");
  let answer: any = null;
  let reads = 0;
  let finding: Promise<boolean> | null = null;
  // The choice that the person made and the desktop app has not sent back yet.
  let asked: boolean | null = null;
  let quitting = false;

  function draw() {
    const shown = asked ?? answer.openAtLogin;
    if (typeof shown === "boolean") login.setAttribute("value", shown ? "on" : "off");
    login.toggleAttribute("disabled", !canWrite() || typeof answer.openAtLogin !== "boolean");
    part("settings-desktop-version").textContent = answer.version;
  }

  function drawQuit() {
    const running = answer.running ?? [];
    part("quit-dialog-message").textContent = quitMessage(running.length);
    const sessions = part("quit-dialog-sessions");
    sessions.hidden = running.length === 0;
    sessions.innerHTML = running.map((session: any) => sessionRow(session)).join("");
    part("quit-dialog-note").textContent = canWrite() ? NOTHING_STOPS : READ_ONLY;
    confirm.toggleAttribute("disabled", quitting || !canWrite());
  }

  // Every server names who started it, so the page asks for the desktop app's routes only where they exist.
  async function isDesktop() {
    finding ??= request("api/releases", { cache: "no-store" }).then(async (response: any) => (await response.json())?.startedBy === "desktop");
    return finding!.catch(() => {
      finding = null;
      return false;
    });
  }

  /** Reads the desktop app's state again; a read that fails keeps what the page last showed. */
  async function refresh() {
    if (!(await isDesktop())) return;
    const read = ++reads;
    const next = await request("api/desktop", { cache: "no-store" }).then((response: any) => response.ok ? response.json() : null).catch(() => null);
    // An answer that a later read overtook still serves while the page has none.
    if (!next || (read !== reads && answer !== null)) return;
    const first = answer === null;
    answer = next;
    if (first) {
      part("settings-desktop-item").hidden = false;
      onFound();
    }
    draw();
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

  async function openQuit() {
    await refresh();
    if (answer === null) return;
    drawQuit();
    dialog.show();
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
  part("quit-dialog-keep").addEventListener("click", () => dialog.close());
  confirm.addEventListener("click", () => void quit());
  // However the dialog closes, the address stops asking for it, so a reload does not ask again.
  dialog.addEventListener("prism-close", (event: any) => {
    const url = new URL(location.href);
    if (event.target !== dialog || !url.searchParams.has("desktop")) return;
    url.searchParams.delete("desktop");
    history.replaceState(history.state, "", `${url.pathname}${url.search}${url.hash}`);
  });

  return {
    refresh,
    /** Whether the desktop app started this server, as far as the page has read. */
    found: () => answer !== null,
    /** Reads the desktop app's state as the page loads, and asks whether to quit when the address says so. */
    start: () => new URLSearchParams(location.search).get("desktop") === "quit" ? openQuit() : refresh()
  };
}
