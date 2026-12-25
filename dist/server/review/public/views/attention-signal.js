// Generated from src/server/review/public/views/attention-signal.ts by scripts/native-build/compile.mjs.
function signalTitle(base, count) {
  return count > 0 ? `(${count}) ${base}` : base;
}
function badgeColors(root = globalThis.document?.documentElement) {
  const style = root ? getComputedStyle(root) : null;
  const read = (name) => style?.getPropertyValue(name).trim() || "currentColor";
  return { fill: read("--prism-color-danger"), stroke: read("--prism-color-surface") };
}
function badgedIcon(svg, { fill, stroke } = badgeColors()) {
  return String(svg).replace(/<\/svg>\s*$/, `<circle cx="25.5" cy="6.5" r="6" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/></svg>`);
}
function shouldNotify({ previous, count, permission, visible }) {
  return previous !== null && count > previous && permission === "granted" && !visible;
}
function notificationText(count, project) {
  return { title: count === 1 ? "A question waits for you" : `${count} questions wait for you`, body: `Prism \xB7 ${project}` };
}
function notifyControl(permission, desktop = false) {
  if (desktop) return '<span class="notify-control muted">The Prism desktop app notifies you when a question waits while no Prism window is in front.</span>';
  if (permission === "granted") return '<span class="notify-control muted">On for new questions while a Prism page is in the background.</span>';
  if (permission === "denied") return '<span class="notify-control muted">Blocked for this page in the browser settings.</span>';
  if (permission === "default") return '<span class="notify-control"><prism-button size="sm" data-notify>Notify me about new questions</prism-button></span>';
  return "";
}
export {
  badgeColors,
  badgedIcon,
  notificationText,
  notifyControl,
  shouldNotify,
  signalTitle
};
