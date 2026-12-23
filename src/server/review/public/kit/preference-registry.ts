// The user's preferences in the review app: every choice that says how this person likes the app to look and behave, declared once.
// The review page and the review app both read this list, so the page offers and the app stores exactly these keys and values.
// A preference holds for every project, port, and window of this user on this machine; what belongs to one page, such as its folds,
// its filters, or a draft, is that page's view state instead and stays with its open tab.
// Each entry names its key, its kind, and its default: an enum lists its values, a boolean is true or false, an integer has a minimum and a maximum,
// and a set lists its allowed items, or has none to take any short names, such as roadmap band names that each workspace defines.

const SHORT_NAME = 120;
const SET_LIMIT = 64;

export const PREFERENCES: Readonly<Record<string, any>> = Object.freeze({
  theme: Object.freeze({ kind: "enum", values: Object.freeze(["system", "light", "dark"]), default: "system" }),
  density: Object.freeze({ kind: "enum", values: Object.freeze(["compact", "comfortable"]), default: "compact" }),
  "sidebar.collapsed": Object.freeze({ kind: "boolean", default: false }),
  "sidebar.width": Object.freeze({ kind: "integer", min: 200, max: 480, default: null }),
  "sidePanel.width": Object.freeze({ kind: "integer", min: 320, max: 4096, default: null }),
  "attention.groupBy": Object.freeze({ kind: "enum", values: Object.freeze(["actionability", "work", "kind", "person", "none"]), default: "actionability" }),
  "attention.audience": Object.freeze({ kind: "enum", values: Object.freeze(["mine", "everyone"]), default: "mine" }),
  "roadmap.view": Object.freeze({ kind: "enum", values: Object.freeze(["board", "list", "graph"]), default: "board" }),
  "roadmap.groupBy": Object.freeze({ kind: "enum", values: Object.freeze(["band", "status"]), default: "band" }),
  "roadmap.showArchived": Object.freeze({ kind: "boolean", default: false }),
  "roadmap.collapsedLanes": Object.freeze({ kind: "set", default: Object.freeze([]) }),
  "initiative.view": Object.freeze({ kind: "enum", values: Object.freeze(["board", "list", "graph"]), default: "board" }),
  // A library grouped by scope in a workspace whose records lie in one scope groups as its first other choice does.
  "library.requirements.groupBy": Object.freeze({ kind: "enum", values: Object.freeze(["scope", "status", "area", "initiative", "none"]), default: "scope" }),
  "library.decisions.groupBy": Object.freeze({ kind: "enum", values: Object.freeze(["scope", "area", "status", "initiative", "none"]), default: "scope" }),
  "library.diagrams.groupBy": Object.freeze({ kind: "enum", values: Object.freeze(["scope", "owner", "kind", "none"]), default: "scope" }),
  "library.glossary.groupBy": Object.freeze({ kind: "enum", values: Object.freeze(["scope", "none"]), default: "scope" }),
  // The Code place hides a line of work with no commit for more than this many whole days, until the person shows the quiet branches.
  "code.quietDays": Object.freeze({ kind: "integer", min: 1, max: 365, default: 30 }),
  "code.showQuiet": Object.freeze({ kind: "boolean", default: false }),
  // The width of the Code place's file tree, which its edge sets.
  "codeFiles.width": Object.freeze({ kind: "integer", min: 200, max: 1200, default: null })
});

export const DEFAULT_PREFERENCES = Object.freeze(Object.fromEntries(Object.entries<any>(PREFERENCES).map(([key, entry]) => [key, entry.default])));

/** Why a value does not fit its preference, or "" when it does. A default of null, such as a width the person never set, is always allowed. */
export function preferenceProblem(key: any, value: any) {
  const entry = Object.hasOwn(PREFERENCES, key) ? PREFERENCES[key] : null;
  if (!entry) return `${key} is not a preference.`;
  if (value === null && entry.default === null) return "";
  switch (entry.kind) {
    case "enum":
      return entry.values.includes(value) ? "" : `${key} must be one of ${entry.values.join(", ")}.`;
    case "boolean":
      return typeof value === "boolean" ? "" : `${key} must be true or false.`;
    case "integer":
      return Number.isInteger(value) && value >= entry.min && value <= entry.max ? "" : `${key} must be a whole number from ${entry.min} to ${entry.max}.`;
    case "set":
      if (!Array.isArray(value) || value.length > SET_LIMIT || new Set(value).size !== value.length) return `${key} must be a list of at most ${SET_LIMIT} different names.`;
      if (value.some((item) => typeof item !== "string" || !item || item.length > SHORT_NAME || (entry.values && !entry.values.includes(item)))) return `${key} must list ${entry.values ? `only ${entry.values.join(", ")}` : `names of at most ${SHORT_NAME} characters`}.`;
      return "";
    default:
      return `${key} has an unknown kind.`;
  }
}

/** Every preference, with the default for each value that is missing or does not fit. */
export function normalizePreferences(value: any) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return Object.fromEntries(Object.entries<any>(PREFERENCES).map(([key, entry]) => [key, Object.hasOwn(source, key) && !preferenceProblem(key, source[key]) ? source[key] : entry.default]));
}

/** The keys and values of a change, or an error that names the first key or value that does not fit; a change gives at least one preference. */
export function checkPreferenceChange(change: any) {
  if (!change || typeof change !== "object" || Array.isArray(change)) return { error: "The preferences must be a JSON object that gives one or more preferences." };
  const keys = Object.keys(change);
  if (!keys.length) return { error: "Give one or more preferences." };
  for (const key of keys) {
    const problem = preferenceProblem(key, change[key]);
    if (problem) return { error: problem };
  }
  return { change: Object.fromEntries(keys.map((key) => [key, change[key]])) };
}
