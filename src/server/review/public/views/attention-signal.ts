// Signals outside the page that a question waits on the user: the tab title, the tab icon, an installed app's badge, and,
// when the user turns them on, system notifications.

export function signalTitle(base: string, count: number) {
  return count > 0 ? `(${count}) ${base}` : base;
}

// The badge's colors are the current theme's danger and surface tokens, read when the icon is drawn; without a page they follow the icon's text color.
export function badgeColors(root = globalThis.document?.documentElement) {
  const style = root ? getComputedStyle(root) : null;
  const read = (name: string) => style?.getPropertyValue(name).trim() || "currentColor";
  return { fill: read("--prism-color-danger"), stroke: read("--prism-color-surface") };
}

// The favicon gains a dot in its top right corner, the way chat and mail tabs mark unread items.
export function badgedIcon(svg: any, { fill, stroke } = badgeColors()) {
  return String(svg).replace(/<\/svg>\s*$/, `<circle cx="25.5" cy="6.5" r="6" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/></svg>`);
}

// A notification is for a question that arrived while the user looks elsewhere, so the first count a page sees never notifies.
export function shouldNotify({ previous, count, permission, visible }: { previous: any; count: number; permission: any; visible: any }) {
  return previous !== null && count > previous && permission === "granted" && !visible;
}

export function notificationText(count: number, project: any) {
  return { title: count === 1 ? "A question waits for you" : `${count} questions wait for you`, body: `Prism · ${project}` };
}

// What the Attention page offers for system notifications, from the browser's permission for this page;
// on a server that the desktop app started, the desktop app notifies, so the page asks for no permission.
export function notifyControl(permission: any, desktop = false) {
  if (desktop) return '<span class="notify-control muted">The Prism desktop app notifies you when a question waits while no Prism window is in front.</span>';
  if (permission === "granted") return '<span class="notify-control muted">On for new questions while a Prism page is in the background.</span>';
  if (permission === "denied") return '<span class="notify-control muted">Blocked for this page in the browser settings.</span>';
  if (permission === "default") return '<span class="notify-control"><prism-button size="sm" data-notify>Notify me about new questions</prism-button></span>';
  return "";
}
