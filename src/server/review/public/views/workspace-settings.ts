// The workspace settings window: the gear beside a workspace in the context selector opens it over the page, at that workspace's own base.
// It reads GET <base>/api/project-settings, shows a Project section, a Repositories section, and one section per repository, keeps every change
// until one Save, checks the changes when a field loses focus, and saves them through settings.save, which writes the store and commits and pushes
// each repository's settings through Prism's own clone. The window stays open after Save and shows each part's outcome.
// The Repositories section adds a repository by its address through repository.add, which clones it before registering it, and removes one through
// repository.remove after asking; those two apply at once, and only a new repository's settings file waits for Save.
import { READ_ONLY_NOTICE } from "./actions.js";
import { editComponent } from "./component-editor.js";
import { escapeHtml, plural } from "./util.js";

const html = escapeHtml;

const PROJECT_LEAD = "Shared with everyone in this workspace. Agents read these when they plan and commit.";
const REPOSITORIES_LEAD = "The code this workspace works on. Agents plan and change code in these repositories.";
const NO_REPOSITORIES = "Add the repositories of your project, such as its backend and its frontend. You can add more at any time.";
const REPOSITORY_ADDRESS_HINT = "The address you would clone it from, HTTPS or SSH. Your own Git access is used, so you must be able to clone it.";
const REPOSITORY_NAME_HINT = "How agents and pages refer to it. Taken from the address; change it if another repository already has this name.";
const NAME_HINT = "How this workspace is named in the context selector and on every page.";
const ADDRESS_HINT = "The repository where Prism keeps this workspace's plans and records. Paste it into Add workspace on another computer to connect it.";
const SESSIONS_NOTE = "running agents keep the settings they started with";
const TRACKERS: [string, string][] = [["github", "GitHub Issues"], ["gitlab", "GitLab Issues"], ["jira", "Jira"], ["linear", "Linear"], ["other", "Other"]];
// The project-wide settings under their group titles, in the window's order; a text setting of several sentences takes a text area.
const GROUPS: [string, string[]][] = [
  ["Product", ["project.product.name", "project.product.description"]],
  ["Issues", ["project.tracker.kind", "project.tracker.labels"]],
  ["Commits", ["project.commits.scopes", "project.commits.notes"]],
  ["Rules for agents", ["project.constraints", "project.runStatistics.collection"]]
];
const TEXT_AREAS = new Set(["project.product.description", "project.commits.notes", "project.constraints"]);
const LISTS: Record<string, string> = { "project.tracker.labels": "Add a label…", "project.commits.scopes": "Add a scope…" };
// How the discard question names each kind of change.
const PHRASES: Record<string, string> = {
  workspaceName: "the workspace name",
  "project.product.name": "the product name",
  "project.product.description": "the product description",
  "project.tracker.kind": "the issue tracker",
  "project.tracker.address": "the project address",
  "project.tracker.labels": "the issue labels",
  "project.commits.scopes": "the commit scopes",
  "project.commits.notes": "the commit rules",
  "project.constraints": "the constraints",
  "project.runStatistics.collection": "the run statistics choice"
};
const OUTCOMES_SAVED = new Set(["saved", "pushed_branch"]);

/**
 * The window's dependencies: the app's root path, the tab's write session header, whether the tab can write, and the page's toast.
 * arrival is set when Add workspace continues into the window: the section it opens on, the footer's note, and the button that opens the workspace's page.
 */
export interface WorkspaceSettingsOptions {
  appRoot: string;
  writeHeaders: () => Record<string, string>;
  canWrite: () => boolean;
  toast: (message: string, options?: any) => void;
  arrival?: { section: "project" | "repositories"; note: string; open: { label: string; go: () => void } };
}

// One field of the window: the project-wide setting, the workspace name, or a repository's setting or conversion.
const projectKey = (key: string) => `project:${key}`;
const repositoryKey = (name: string, key: string) => `repository:${name}:${key}`;

// A value as the server reads it, so a value typed back to what is stored is no change: blank text and an empty list are null.
function normalized(value: any) {
  if (typeof value === "string") return value.trim() ? value.replace(/\r\n/g, "\n") : null;
  if (Array.isArray(value)) return value.length ? value : null;
  return value ?? null;
}
const same = (left: any, right: any) => JSON.stringify(normalized(left)) === JSON.stringify(normalized(right));

// The address of a repository as a person reads it: without its scheme, user, and .git.
function shortAddress(address: string | null) {
  return String(address ?? "").replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/^[^@/]+@/, "").replace(/\.git$/, "");
}

function listed(parts: string[]) {
  if (parts.length <= 1) return parts.join("");
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function valueText(key: string, value: any) {
  const shown = normalized(value);
  if (shown === null) return "empty";
  if (key === "components") return shown.map((component: any) => component.name).join(", ");
  if (Array.isArray(shown)) return shown.join(", ");
  return String(shown);
}

let open: any = null;

/** Opens the settings window of one listed workspace, { id, name }, closing a window that is already open. */
export function openWorkspaceSettings(workspace: { id: string; name: string }, options: WorkspaceSettingsOptions) {
  open?.dispose();
  open = createWindow(workspace, options);
  return open;
}

function createWindow(workspace: { id: string; name: string }, { appRoot, writeHeaders, canWrite, toast, arrival }: WorkspaceSettingsOptions) {
  const base = `${appRoot}w/${workspace.id}`;
  const writable = canWrite();
  const dialog: any = document.createElement("prism-dialog");
  dialog.className = "workspace-settings";
  dialog.setAttribute("heading", "Workspace settings");
  dialog.setAttribute("subheading", workspace.name);
  dialog.setAttribute("size", "lg");
  dialog.setAttribute("height", "fixed");
  const panes = document.createElement("div");
  panes.className = "settings workspace-settings-panes";
  panes.dataset.pane = arrival ? "section" : "list";
  const nav = document.createElement("nav");
  nav.className = "settings-sections prism-groups";
  nav.setAttribute("aria-label", "Workspace settings sections");
  const body = document.createElement("div");
  body.className = "settings-body";
  panes.append(nav, body);
  const note = document.createElement("span");
  note.slot = "footer-note";
  note.className = "workspace-settings-note";
  const dismiss: any = document.createElement("prism-button");
  dismiss.slot = "footer";
  const save: any = document.createElement("prism-button");
  save.slot = "footer";
  save.setAttribute("variant", "primary");
  save.textContent = "Save";
  dialog.append(panes, note, dismiss, save);
  // After Add workspace, the footer offers the new workspace's page while the window holds no change.
  let openPage: any = null;
  if (arrival) {
    openPage = document.createElement("prism-button");
    openPage.slot = "footer";
    openPage.setAttribute("variant", "primary");
    openPage.textContent = arrival.open.label;
    openPage.addEventListener("click", () => {
      dispose();
      arrival.open.go();
    });
    dialog.append(openPage);
  }

  // What the window read, the values it shows, and what the latest save and check said.
  let data: any = null;
  let problem: string | null = null;
  let section: string = arrival?.section ?? "project";
  const read = new Map<string, any>();
  const values = new Map<string, any>();
  const invalid = new Map<string, string>();
  const outcomes = new Map<string, any>();
  const savedNow = new Map<string, any>();
  const gitMessage = new Set<string>();
  // A repository's values pushed to a new branch, each with the default branch's value at the push. A pushed value counts as read while the
  // default branch still holds that earlier value, and stops when the default branch holds the pushed value or any other value.
  const onBranch = new Map<string, { value: any; base: any }>();
  // The pushed keys that the latest read found changed on the default branch to a third value, whose pushed value now counts as a change.
  const released = new Set<string>();
  let outcomeNote: string | null = arrival?.note ?? null;
  let saving = false;
  let checks = 0;
  let disposed = false;
  // The Edit component dialog while it is open over the window.
  let editing: any = null;

  const repositories = () => (data?.repositories ?? []) as any[];
  const repositoryOf = (name: string) => repositories().find((item) => item.name === name) ?? null;
  const projectSetting = (key: string) => data?.project?.settings?.find((item: any) => item.key === key) ?? null;
  const repositorySetting = (repository: any, key: string) => repository?.settings?.find((item: any) => item.key === key) ?? null;
  const editable = (repository: any) => writable && repository.state === "on" && repository.format !== "markdown";

  // The read values of every field, from the latest read.
  function readValues() {
    read.clear();
    released.clear();
    read.set("workspaceName", data.workspace?.name ?? null);
    for (const setting of data.project?.settings ?? []) read.set(projectKey(setting.key), setting.value ?? null);
    for (const repository of repositories()) {
      for (const setting of repository.settings ?? []) read.set(repositoryKey(repository.name, setting.key), setting.value ?? null);
      read.set(repositoryKey(repository.name, "convert"), false);
      // A repository added in this window without a Prism configuration gets its settings file at the next Save.
      read.set(repositoryKey(repository.name, "create"), false);
    }
    for (const [key, pushed] of onBranch) {
      if (read.has(key) && same(read.get(key), pushed.base)) read.set(key, pushed.value);
      else {
        // Merged, or changed on the default branch by someone else: the read shows the default branch, and a third value shows beside the field.
        if (read.has(key) && !same(read.get(key), pushed.value)) {
          savedNow.set(key, read.get(key));
          released.add(key);
        }
        onBranch.delete(key);
      }
    }
  }

  // Every field whose value differs from what the window read, in the window's order.
  function changedKeys() {
    return [...values.keys()].filter((key) => read.has(key) && !same(values.get(key), read.get(key)));
  }

  function phrase(key: string) {
    if (key === "workspaceName") return PHRASES.workspaceName;
    if (key.startsWith("project:")) return PHRASES[key.slice(8)] ?? "a project setting";
    const [, name, setting] = key.split(":");
    if (setting === "convert") return `the format update of ${name}`;
    if (setting === "create") return `the settings file of ${name}`;
    if (setting === "components") return `the components of ${name}`;
    return `how to check a change in ${name}`;
  }

  // The request's changes: the name, the project-wide values, and each repository's values, conversion, and push, only the parts that changed.
  function changesOf(keys: string[], push: Record<string, string> = {}) {
    const changes: any = {};
    if (keys.includes("workspaceName")) changes.workspaceName = { revision: data.workspace.revision, value: normalized(values.get("workspaceName")) };
    const project = keys.filter((key) => key.startsWith("project:"));
    if (project.length) changes.project = { revision: data.project.revision, settings: Object.fromEntries(project.map((key) => [key.slice(8), normalized(values.get(key))])) };
    const names = [...new Set(keys.filter((key) => key.startsWith("repository:")).map((key) => key.split(":")[1]))];
    if (names.length) {
      changes.repositories = names.map((name) => {
        const own = keys.filter((key) => key.startsWith(`repository:${name}:`)).map((key) => key.split(":")[2]);
        const settings = Object.fromEntries(own.filter((key) => key !== "convert" && key !== "create").map((key) => [key, normalized(values.get(repositoryKey(name, key)))]));
        return { name, revision: repositoryOf(name)?.revision ?? "none", settings, convert: own.includes("convert"), push: push[name] ?? "default" };
      });
    }
    return changes;
  }

  const apply = (action: string, changes: any) => applyInput(action, { changes: JSON.stringify(changes) });

  async function applyInput(action: string, input: any) {
    const response = await fetch(`${base}/api/actions/apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...writeHeaders() },
      body: JSON.stringify({ action, target: "settings:workspace", input, revision: "workspace", confirmed: true })
    }).catch(() => null);
    if (!response) return { status: 0, json: { message: "The review app did not answer, so nothing was saved. Try again in a moment." } };
    return { status: response.status, json: await response.json().catch(() => ({ message: "The review app returned an unreadable answer." })) };
  }

  // ---- The footer ----

  function syncFooter() {
    const changed = changedKeys().length;
    if (outcomeNote !== null && !saving) {
      note.textContent = outcomeNote;
      if (outcomeNote === arrival?.note) note.prepend(checkIcon());
    }
    else if (saving) note.textContent = "Saving…";
    else {
      const count = changed ? `${plural(changed, "unsaved change")}` : "No unsaved changes";
      note.textContent = data?.sessions?.running > 0 ? `${count} · ${SESSIONS_NOTE}` : count;
    }
    dismiss.textContent = changed ? "Cancel" : "Close";
    save.toggleAttribute("disabled", !writable || !data || !changed || saving || invalid.size > 0);
    if (openPage) {
      openPage.hidden = Boolean(changed) || saving;
      save.hidden = !openPage.hidden;
    }
  }

  function checkIcon() {
    const icon = document.createElement("prism-icon");
    icon.setAttribute("name", "check");
    icon.setAttribute("size", "sm");
    return icon;
  }

  // A change ends the latest save's note, so the footer counts the changes again.
  function changed(key: string, value: any) {
    values.set(key, value);
    outcomeNote = null;
    syncFooter();
  }

  // ---- Navigation ----

  function treeItem(value: string, label: string, icon: string) {
    return `<prism-tree-item value="${html(value)}" label="${html(label)}"${section === value ? " selected" : ""}><prism-icon slot="start" name="${icon}" size="sm"></prism-icon></prism-tree-item>`;
  }

  function renderNav() {
    const list = repositories();
    nav.innerHTML = `<prism-tree label="Sections">${treeItem("project", "Project", "layers")}${treeItem("repositories", "Repositories", "store")}</prism-tree>`
      + (list.length ? `<h3 class="prism-group-heading"><span>Repositories</span></h3><prism-tree label="Repositories">${list.map((item) => treeItem(`repository:${item.name}`, item.name, "branch")).join("")}</prism-tree>` : "");
  }

  function show(name: string) {
    section = name;
    for (const item of nav.querySelectorAll("prism-tree-item")) item.toggleAttribute("selected", item.getAttribute("value") === name);
    panes.dataset.pane = "section";
    renderSection();
    body.scrollTop = 0;
  }

  nav.addEventListener("prism-select", (event: any) => {
    const value = event.detail?.value;
    if (value) show(value);
  });

  // ---- Sections ----

  function head(id: string, title: string, lead: string) {
    return `<div class="workspace-settings-head"><h3 id="${id}" tabindex="-1">${html(title)}</h3><p>${html(lead)}</p></div>`;
  }

  const disabledIf = (off: boolean) => (off ? " disabled" : "");
  const savedNowHtml = (key: string) => (savedNow.has(key) ? `<p class="workspace-settings-saved-now">Saved now: ${html(valueText(key.split(":").at(-1)!, savedNow.get(key)))}</p>` : "");

  function fieldHtml(key: string, setting: any, { type = "text", off = false } = {}) {
    const error = invalid.get(key);
    return `<prism-field data-key="${html(key)}" type="${type}" label="${html(setting.label)}" hint="${html(setting.description)}"${error ? ` invalid error="${html(error)}"` : ""}${disabledIf(off)}></prism-field>${savedNowHtml(key)}`;
  }

  function projectHtml() {
    const off = !writable;
    const parts = [
      fieldHtml("workspaceName", { label: "Workspace name", description: NAME_HINT }, { off }),
      `<div class="workspace-settings-address"><prism-field data-address label="Workspace address" hint="${html(ADDRESS_HINT)}" readonly></prism-field><prism-button data-copy size="sm" variant="ghost"><prism-icon slot="start" name="copy" size="sm"></prism-icon>Copy</prism-button></div>`
    ];
    for (const [title, keys] of GROUPS) {
      parts.push(`<p class="workspace-settings-group">${html(title)}</p>`);
      for (const key of keys) {
        const setting = projectSetting(key);
        if (!setting) continue;
        const field = projectKey(key);
        if (key === "project.tracker.kind") {
          const address = projectSetting("project.tracker.address");
          const error = invalid.get(projectKey("project.tracker.address"));
          parts.push(`<div class="workspace-settings-setting"><div class="workspace-settings-pair"><prism-picker combobox data-key="${html(field)}" label="${html(setting.label)}" heading="Issue trackers" filter-label="Filter trackers"${disabledIf(off)}>${TRACKERS.map(([value, label]) => `<prism-list-item value="${value}">${html(label)}</prism-list-item>`).join("")}</prism-picker>`
            + `<prism-field data-key="${html(projectKey("project.tracker.address"))}" label="${html(address?.label ?? "Project address")}"${error ? ` invalid error="${html(error)}"` : ""}${disabledIf(off)}></prism-field></div><p class="workspace-settings-description">${html(setting.description)}</p>${savedNowHtml(field)}${savedNowHtml(projectKey("project.tracker.address"))}</div>`);
        } else if (LISTS[key]) {
          const error = invalid.get(field);
          parts.push(`<prism-chip-list data-key="${html(field)}" label="${html(setting.label)}" placeholder="${html(LISTS[key])}" hint="${html(setting.description)}"${error ? ` invalid error="${html(error)}"` : ""}${disabledIf(off)}></prism-chip-list>${savedNowHtml(field)}`);
        } else if (key === "project.runStatistics.collection") {
          parts.push(`<div class="workspace-settings-setting"><span class="workspace-settings-label">${html(setting.label)}</span><prism-segmented data-key="${html(field)}" label="${html(setting.label)}"${disabledIf(off)}><span value="on">On</span><span value="off">Off</span></prism-segmented><p class="workspace-settings-description">${html(setting.description)}</p></div>`);
        } else parts.push(fieldHtml(field, setting, { type: TEXT_AREAS.has(key) ? "textarea" : "text", off }));
      }
    }
    return `<section class="settings-section workspace-settings-section" aria-labelledby="workspace-settings-project">${head("workspace-settings-project", "Project", PROJECT_LEAD)}<div class="workspace-settings-form">${parts.join("")}</div></section>`;
  }

  function componentCount(repository: any) {
    const components = values.get(repositoryKey(repository.name, "components")) ?? [];
    return components.length === 1 ? "1 component" : `${components.length} components`;
  }

  function repositoriesHtml() {
    const list = repositories();
    const off = disabledIf(!writable);
    const rows = list.map((repository) => {
      const state = repository.state === "on" ? `${repository.defaultBranch ?? "no default branch"} · ${componentCount(repository)}` : repository.state === "preparing" ? "Preparing" : "Unreachable";
      return `<div class="workspace-settings-row" role="listitem"><div><strong>${html(repository.name)}</strong><span class="workspace-settings-sub">${html(shortAddress(repository.address))} · ${html(state)}</span></div><div class="workspace-settings-actions"><prism-button size="sm" variant="ghost" data-open="${html(`repository:${repository.name}`)}">Settings</prism-button><prism-button size="sm" variant="ghost" data-remove="${html(repository.name)}"${off}>Remove</prism-button></div></div>`;
    }).join("");
    const add = (variant: string) => `<prism-button${variant}${variant ? " slot=\"actions\"" : ""} data-add-repository${off}><prism-icon slot="start" name="plus" size="sm"></prism-icon>Add repository</prism-button>`;
    const refused = removeProblem ? `<prism-banner tone="danger" heading="${html(removeProblem.heading)}">${html(removeProblem.message)}</prism-banner>` : "";
    const content = list.length
      ? `<div class="workspace-settings-form">${refused}<div class="workspace-settings-list-head"><span></span>${add("")}</div><div class="workspace-settings-list" role="list">${rows}</div></div>`
      : `${refused}<prism-empty-state heading="No repositories yet">${html(NO_REPOSITORIES)}${add(" variant=\"primary\"")}</prism-empty-state>`;
    return `<section class="settings-section workspace-settings-section" aria-labelledby="workspace-settings-repositories">${head("workspace-settings-repositories", "Repositories", REPOSITORIES_LEAD)}${content}</section>`;
  }

  function outcomeHtml(repository: any) {
    const outcome = outcomes.get(repository.name);
    if (!outcome) return "";
    const branch = repository.defaultBranch ?? "The default branch";
    switch (outcome.outcome) {
      case "config_changed":
        return `<prism-banner tone="warning" heading="${html(`${repository.name}'s settings changed since this window opened`)}">Your values are kept. Each field shows what is saved now, and Save replaces it with yours.</prism-banner>`;
      case "push_refused": {
        const message = gitMessage.has(repository.name) ? `<pre class="workspace-settings-git">${html(outcome.reason ?? "")}</pre>` : "";
        return `<prism-banner tone="warning" heading="${html(`${branch} did not accept the change`)}">Your change to ${html(repository.name)} is kept but not saved yet. Prism can put it on its own branch, and you open a pull request from there.<prism-button slot="actions" variant="primary" data-new-branch${disabledIf(!writable || saving)}>Push to a new branch</prism-button><prism-button slot="actions" variant="ghost" data-git-message>${gitMessage.has(repository.name) ? "Hide Git's message" : "Show Git's message"}</prism-button></prism-banner>${message}`;
      }
      case "pushed_branch":
        return outcome.link
          ? `<prism-banner tone="success" heading="${html(`Pushed to ${outcome.branch}`)}">Open the pull request and merge it to make the change take effect on ${html(branch)}.<prism-button slot="actions" variant="primary" data-pull-request><prism-icon slot="start" name="external" size="sm"></prism-icon>Open pull request</prism-button></prism-banner>`
          : `<prism-banner tone="success" heading="${html(`Pushed to ${outcome.branch}`)}">Open a pull request from ${html(outcome.branch)} and merge it to make the change take effect on ${html(branch)}.</prism-banner>`;
      case "push_failed":
        return `<prism-banner tone="danger" heading="${html(`${repository.name}'s settings were not saved`)}">${html(outcome.reason ?? "Git could not push the change.")}</prism-banner>`;
      case "git_identity_missing":
        return `<prism-banner tone="danger" heading="${html(`${repository.name}'s settings were not saved`)}">${html(outcome.reason ?? "Git has no name and email for this computer, so Prism cannot commit. Set user.name and user.email in Git's configuration, then save again.")}</prism-banner>`;
      default:
        return "";
    }
  }

  function repositoryHtml(repository: any) {
    const id = `workspace-settings-repository-${repositories().indexOf(repository)}`;
    const branch = repository.defaultBranch ?? "its default branch";
    const lead = `Saved in this repository and committed to ${branch}, so every branch made from ${branch} gets it.`;
    const parts = [outcomeHtml(repository)];
    if (repository.state !== "on") {
      parts.push(`<prism-banner tone="${repository.state === "preparing" ? "info" : "warning"}" heading="${repository.state === "preparing" ? "Preparing" : "Unreachable"}">${html(repository.message ?? (repository.state === "preparing" ? `Prism is still cloning ${repository.name}. Its settings show once the clone ends.` : ""))}</prism-banner>`);
    } else if (repository.format === "markdown") {
      const converting = values.get(repositoryKey(repository.name, "convert")) === true;
      parts.push(`<prism-banner tone="info" heading="These settings use an older format">Update them to change them here. Shared settings move to Project, and Save commits the new file to ${html(branch)}.<prism-button slot="actions" variant="primary" data-convert${disabledIf(!writable || converting)}>${converting ? "Updates on Save" : "Update format"}</prism-button></prism-banner>`);
    }
    const off = !editable(repository);
    const components = repositorySetting(repository, "components");
    if (components) {
      const key = repositoryKey(repository.name, "components");
      const list = values.get(key) ?? [];
      const rows = list.map((component: any, index: number) => {
        return `<div class="workspace-settings-row"><div><strong>${html(component.name)}</strong><span class="workspace-settings-sub">${html(component.folder ?? "")}</span></div><div class="workspace-settings-actions"><prism-button size="sm" variant="ghost" data-edit-component="${index}"${disabledIf(off)}>Edit</prism-button></div></div>`;
      }).join("");
      const error = invalid.get(key);
      const add = `<prism-button size="sm" data-add-component${disabledIf(off)}><prism-icon slot="start" name="plus" size="sm"></prism-icon>Add component</prism-button>`;
      parts.push(`<div class="workspace-settings-setting"><div class="workspace-settings-list-head"><span class="workspace-settings-label">${html(components.label)}</span>${add}</div><p class="workspace-settings-description">${html(components.description)}</p>${rows ? `<div class="workspace-settings-list">${rows}</div>` : ""}${error ? `<prism-banner tone="danger" heading="These components break a rule">${html(error)}</prism-banner>` : ""}${savedNowHtml(key)}</div>`);
    }
    if (repository.state === "on") {
      const languages = repository.languages ?? [];
      parts.push(`<div class="workspace-settings-setting"><span class="workspace-settings-label">Languages</span><div class="workspace-settings-chips">${languages.length ? languages.map((language: string) => `<prism-chip>${html(language)}</prism-chip>`).join("") : `<span class="workspace-settings-description">None found</span>`}</div><p class="workspace-settings-description">Found by Prism from the repository's files.</p></div>`);
    }
    const verification = repositorySetting(repository, "verification");
    if (verification) parts.push(fieldHtml(repositoryKey(repository.name, "verification"), verification, { type: "textarea", off }));
    return `<section class="settings-section workspace-settings-section" data-repository="${html(repository.name)}" aria-labelledby="${id}">${head(id, repository.name, lead)}<div class="workspace-settings-form">${parts.join("")}</div></section>`;
  }

  // The control that holds the focus, named so that a redraw finds it again: its field key, its section link, or its action.
  const ACTIONS = ["data-back", "data-copy", "data-convert", "data-git-message", "data-new-branch", "data-pull-request", "data-add-component", "data-add-repository"];
  function focusedControl() {
    const active = document.activeElement;
    if (!active || !body.contains(active)) return null;
    const control: any = active.closest("[data-key], [data-open], prism-button");
    if (!control) return "";
    if (control.dataset.key) return `[data-key="${CSS.escape(control.dataset.key)}"]`;
    if (control.dataset.open) return `[data-open="${CSS.escape(control.dataset.open)}"]`;
    if (control.dataset.editComponent) return `[data-edit-component="${CSS.escape(control.dataset.editComponent)}"]`;
    if (control.dataset.remove) return `[data-remove="${CSS.escape(control.dataset.remove)}"]`;
    const action = ACTIONS.find((name) => control.hasAttribute(name));
    return action ? `[${action}]` : "";
  }

  // A redraw replaces the section's controls, so the focus that was in it moves to the same control, or to the control that took its place, such
  // as the pushed branch's Open pull request, or else to the section's heading.
  const SUCCESSORS: Record<string, string> = { "[data-new-branch]": "[data-pull-request]" };
  function restoreFocus(selector: string | null) {
    if (selector === null) return;
    const control: any = selector ? body.querySelector(selector) ?? (SUCCESSORS[selector] ? body.querySelector(SUCCESSORS[selector]) : null) : null;
    if (!(control && !control.hasAttribute("disabled") && focusInside(control))) body.querySelector<HTMLElement>(".workspace-settings-head h3")?.focus();
  }

  // Focuses a control, or the native control inside it, such as a prism-field's input; says whether the focus landed.
  function focusInside(control: any) {
    control.focus?.();
    const active = document.activeElement;
    if (active && (active === control || control.contains(active))) return true;
    const inner: any = control.querySelector?.("input, textarea, select, [tabindex]");
    inner?.focus();
    return Boolean(inner) && document.activeElement === inner;
  }

  // Where the focus is in the window, so that a save's redraw of the navigation, the section, and the footer can put it back.
  function captureFocus() {
    const active: any = document.activeElement;
    if (!active || active === document.body) return null;
    if (body.contains(active)) {
      const caret = typeof active.selectionStart === "number" ? [active.selectionStart, active.selectionEnd] : null;
      return { zone: "body", selector: focusedControl(), caret };
    }
    if (nav.contains(active)) return { zone: "nav", value: active.closest("prism-tree-item")?.getAttribute("value") ?? null };
    if (active === save || active === dismiss) return { zone: "footer", save: active === save };
    return null;
  }

  function returnFocus(place: any) {
    if (!place) return;
    if (place.zone === "body") {
      restoreFocus(place.selector);
      const active: any = document.activeElement;
      if (place.caret && typeof active?.setSelectionRange === "function") active.setSelectionRange(place.caret[0], place.caret[1]);
    } else if (place.zone === "nav") {
      const item: any = place.value ? nav.querySelector(`prism-tree-item[value="${CSS.escape(place.value)}"]`) : null;
      if (item) item.closest("prism-tree")?.move?.(item);
      if (!item || document.activeElement !== item) (save.hasAttribute("disabled") ? dismiss : save).focus();
    } else (place.save && !save.hasAttribute("disabled") ? save : dismiss).focus();
  }

  // The chosen section, drawn from the window's state; its controls take their values once they are in the page.
  function renderSection() {
    const focused = focusedControl();
    drawSection();
    restoreFocus(focused);
  }

  function drawSection() {
    if (!data) {
      body.innerHTML = problem ? `<prism-banner tone="danger" heading="Prism cannot read this workspace's settings">${html(problem)}</prism-banner>` : `<div class="workspace-settings-loading"><prism-spinner></prism-spinner><span>Reading the settings…</span></div>`;
      return;
    }
    const repository = section.startsWith("repository:") ? repositoryOf(section.slice(11)) : null;
    if (section.startsWith("repository:") && !repository) section = "repositories";
    const content = section === "project" ? projectHtml() : section === "repositories" ? repositoriesHtml() : repositoryHtml(repository);
    const back = `<prism-button class="settings-back" variant="ghost" size="sm" data-back><prism-icon slot="start" name="chevron-left" size="sm"></prism-icon>All sections</prism-button>`;
    const readOnly = writable ? "" : `<prism-banner tone="info" class="workspace-settings-read-only">${html(READ_ONLY_NOTICE)}</prism-banner>`;
    body.innerHTML = `${back}${readOnly}${content}`;
    for (const control of body.querySelectorAll<any>("[data-key]")) {
      const key = control.dataset.key;
      const value = values.get(key);
      if (control.tagName === "PRISM-CHIP-LIST") control.values = value ?? [];
      else if (control.tagName === "PRISM-PICKER") {
        control.setAttribute("value", value ?? "");
        control.setAttribute("display", TRACKERS.find(([kind]) => kind === value)?.[1] ?? "Not set");
      } else if (control.tagName === "PRISM-SEGMENTED") control.setAttribute("value", value ?? "on");
      else control.value = value ?? "";
    }
    const address: any = body.querySelector("[data-address]");
    if (address) address.value = data.workspace?.address ?? "";
  }

  // ---- Editing ----

  body.addEventListener("input", (event: any) => {
    const field = event.target.closest?.("prism-field[data-key]");
    if (field) changed(field.dataset.key, field.value);
  });

  body.addEventListener("change", (event: any) => {
    const control = event.target.closest?.("[data-key]");
    if (!control) return;
    const key = control.dataset.key;
    if (control.tagName === "PRISM-CHIP-LIST") changed(key, event.detail?.values ?? control.values);
    else if (control.tagName === "PRISM-PICKER") {
      const value = event.detail?.value ?? control.value;
      control.setAttribute("display", TRACKERS.find(([kind]) => kind === value)?.[1] ?? "Not set");
      changed(key, value);
      void check();
    } else if (control.tagName === "PRISM-SEGMENTED") changed(key, event.detail?.value ?? control.value);
    else if (control.tagName === "PRISM-FIELD") changed(key, control.value);
  });

  // A field that loses focus checks every change, so a value that breaks a rule is marked before Save.
  body.addEventListener("focusout", (event: any) => {
    if (event.target.closest?.("prism-field[data-key], prism-chip-list[data-key]")) void check();
  });

  function mark(key: string | null, message: string | null) {
    // A refusal of a repository's components shows under its component rows, which a redraw puts in or takes out.
    const components = (map: Map<string, string>) => [...map].filter(([name]) => name.endsWith(":components")).join("\n");
    const before = components(invalid);
    invalid.clear();
    if (key && message) invalid.set(key, message);
    for (const control of body.querySelectorAll<any>("[data-key]")) {
      const error = invalid.get(control.dataset.key);
      if (control.tagName === "PRISM-PICKER") continue;
      control.toggleAttribute("invalid", Boolean(error));
      if (error) control.setAttribute("error", error);
      else control.removeAttribute("error");
    }
    if (components(invalid) !== before) renderSection();
    syncFooter();
  }

  // The field a refusal names: the workspace name, a project-wide key, or a repository's key.
  const refusedKey = (answer: any) => answer.key === "workspaceName" ? "workspaceName" : answer.repository ? repositoryKey(answer.repository, answer.key) : projectKey(answer.key);

  async function check() {
    if (!writable || !data) return;
    const keys = changedKeys();
    if (!keys.length) {
      mark(null, null);
      return;
    }
    // Only the latest check marks the fields, since an earlier one read values that have changed since.
    const sequence = (checks += 1);
    const answer = await apply("settings.check", changesOf(keys));
    if (sequence !== checks || disposed) return;
    if (answer.status === 200) mark(null, null);
    else if (answer.json?.code === "setting_invalid") mark(refusedKey(answer.json), answer.json.message);
    else syncFooter();
  }

  // ---- Saving ----

  async function saveChanges(keys: string[], push: Record<string, string> = {}) {
    if (!keys.length || saving) return;
    // Save turns disabled while it runs, which drops the focus it holds, so the focus goes back where it was once the save ends.
    const started = captureFocus();
    // The values as sent, since the person can go on typing while the save runs.
    const sent = new Map(keys.map((key) => [key, values.get(key)]));
    saving = true;
    syncFooter();
    const answer = await apply("settings.save", changesOf(keys, push));
    saving = false;
    if (answer.status !== 200 || !answer.json?.save) {
      if (answer.json?.code === "setting_invalid") {
        mark(refusedKey(answer.json), answer.json.message);
        outcomeNote = "Nothing was saved: a value breaks a rule.";
      } else outcomeNote = `Nothing was saved: ${answer.json?.message ?? "the review app refused the change."}`;
      syncFooter();
      if (!captureFocus()) returnFocus(started);
      return;
    }
    await settle(keys, answer.json.save, started, sent);
  }

  // After a save the window reads the workspace again: a saved part takes the saved values as its read values, a part saved on a new branch keeps
  // the person's values as read, and a part that was not saved keeps the person's values as changes, with what is saved now beside a changed field.
  async function settle(keys: string[], result: any, started: any, sent: Map<string, any>) {
    const before = new Map(read);
    const fresh = await fetchSettings();
    if (fresh) data = fresh;
    const reported = (result.repositories ?? []) as any[];
    // A part saved to the default branch replaces what a new branch held for it.
    for (const outcome of reported) {
      if (outcome.outcome === "saved") for (const key of keys) if (key.startsWith(`repository:${outcome.name}:`)) onBranch.delete(key);
    }
    // A repository whose configuration changed meanwhile reads as it is saved now, so saving again sends its current revision.
    for (const outcome of reported) {
      if (outcome.outcome === "config_changed" && outcome.current && data) data.repositories = data.repositories.map((item: any) => (item.name === outcome.name ? outcome.current : item));
    }
    readValues();
    const parts: { name: string; saved: boolean }[] = [];
    const projectKeys = keys.filter((key) => key === "workspaceName" || key.startsWith("project:"));
    if (projectKeys.length) {
      parts.push({ name: "Project settings", saved: result.workspaceName !== "stale_revision" && result.project !== "stale_revision" });
      for (const key of projectKeys) if ((key === "workspaceName" ? result.workspaceName : result.project) !== "stale_revision") values.set(key, read.get(key));
    }
    for (const outcome of reported) {
      const name = outcome.name;
      const own = keys.filter((key) => key.startsWith(`repository:${name}:`));
      outcomes.set(name, outcome);
      gitMessage.delete(name);
      parts.push({ name, saved: OUTCOMES_SAVED.has(outcome.outcome) });
      for (const key of [...savedNow.keys()]) if (key.startsWith(`repository:${name}:`)) savedNow.delete(key);
      if (outcome.outcome === "saved") for (const key of own) values.set(key, read.get(key));
      else if (outcome.outcome === "pushed_branch") {
        // The new branch holds the change, so its values count as read, in this and every later read, until the pull request is merged, and the
        // window holds no change of it that a later Save would send to the default branch.
        for (const key of own) {
          if (key.endsWith(":convert")) values.set(key, false);
          else {
            onBranch.set(key, { value: sent.get(key), base: onBranch.has(key) ? onBranch.get(key)!.base : read.get(key) });
            read.set(key, sent.get(key));
          }
        }
      } else if (outcome.outcome === "config_changed") {
        for (const setting of outcome.current?.settings ?? []) {
          const key = repositoryKey(name, setting.key);
          if (!same(setting.value, before.get(key))) savedNow.set(key, setting.value);
        }
      }
    }
    // A field the person never changed takes what the workspace holds now, so it counts as no change and a later Save does not send it back.
    for (const key of read.keys()) {
      if (!keys.includes(key) && !released.has(key) && values.has(key) && before.has(key) && same(values.get(key), before.get(key))) values.set(key, read.get(key));
    }
    // The other fields keep the person's values; a field that the read no longer lists drops out.
    for (const key of [...values.keys()]) if (!read.has(key)) values.delete(key);
    for (const key of read.keys()) if (!values.has(key)) values.set(key, read.get(key));
    const saved = parts.filter((part) => part.saved).map((part) => part.name);
    const unsaved = parts.filter((part) => !part.saved).map((part) => part.name);
    outcomeNote = !unsaved.length ? "All changes saved" : [saved.length ? `${saved.join(", ")} saved` : "", `${unsaved.join(", ")} not saved yet`].filter(Boolean).join(" · ");
    // The focus stays where the person has it now, or where it was when the save began.
    const place = captureFocus() ?? started;
    renderNav();
    drawSection();
    syncFooter();
    returnFocus(place);
  }

  body.addEventListener("click", (event: any) => {
    const target = event.target.closest?.("prism-button");
    if (!target) return;
    if (target.hasAttribute("data-back")) {
      panes.dataset.pane = "list";
      nav.querySelector<HTMLElement>("prism-tree-item[selected]")?.focus();
    } else if (target.dataset.open) show(target.dataset.open);
    else if (target.hasAttribute("data-copy")) {
      const address = data?.workspace?.address ?? "";
      void navigator.clipboard?.writeText(address).then(() => toast("Copied the workspace address."), () => toast("The browser did not allow copying; select the address and copy it."));
    } else if (target.hasAttribute("data-convert")) {
      const name = section.slice(11);
      changed(repositoryKey(name, "convert"), true);
      renderSection();
    } else if (target.hasAttribute("data-git-message")) {
      const name = section.slice(11);
      if (gitMessage.has(name)) gitMessage.delete(name);
      else gitMessage.add(name);
      renderSection();
    } else if (target.hasAttribute("data-new-branch")) {
      const name = section.slice(11);
      void saveChanges(changedKeys().filter((key) => key.startsWith(`repository:${name}:`)), { [name]: "new-branch" });
    } else if (target.hasAttribute("data-pull-request")) {
      const link = outcomes.get(section.slice(11))?.link;
      if (link) globalThis.open(link, "_blank", "noopener,noreferrer");
    } else if (target.hasAttribute("data-add-repository")) openAddRepository();
    else if (target.dataset.remove) askToRemove(target.dataset.remove);
    else if (target.hasAttribute("data-add-component")) openComponent(section.slice(11), null);
    else if (target.dataset.editComponent !== undefined) openComponent(section.slice(11), Number(target.dataset.editComponent));
  });

  // ---- Adding and removing repositories ----

  // Why the latest removal was refused, shown in the Repositories section until the next add or removal.
  let removeProblem: { heading: string; message: string } | null = null;

  // A repository that an add or a removal changed takes its place in the window's read, and every field it brings counts as read.
  function repositoriesChanged(list: any[]) {
    data.repositories = [...list].sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
    readValues();
    for (const key of [...values.keys()]) if (!read.has(key)) values.delete(key);
    for (const [key, value] of read) if (!values.has(key)) values.set(key, value);
    outcomeNote = null;
    renderNav();
    renderSection();
    syncFooter();
  }

  // The Add a repository dialog over the window: the name follows the address's last segment until the person types one, Add clones and registers
  // the repository at once, a refusal marks the field it names and keeps the dialog open, and a repository without a Prism configuration gets its
  // settings file as an unsaved change of the window.
  function openAddRepository() {
    if (!writable || !data || editing) return;
    const dialog: any = document.createElement("prism-dialog");
    dialog.className = "repository-add";
    dialog.setAttribute("heading", "Add a repository");
    dialog.setAttribute("size", "sm");
    const form = document.createElement("div");
    form.className = "component-editor-form";
    const address: any = document.createElement("prism-field");
    address.setAttribute("label", "Repository address");
    address.setAttribute("hint", REPOSITORY_ADDRESS_HINT);
    const name: any = document.createElement("prism-field");
    name.setAttribute("label", "Name in this workspace");
    name.setAttribute("hint", REPOSITORY_NAME_HINT);
    const problem = document.createElement("div");
    form.append(address, name, problem);
    const status = document.createElement("span");
    status.slot = "footer-note";
    const cancel: any = document.createElement("prism-button");
    cancel.slot = "footer";
    cancel.textContent = "Cancel";
    const confirm: any = document.createElement("prism-button");
    confirm.slot = "footer";
    confirm.setAttribute("variant", "primary");
    confirm.textContent = "Add";
    dialog.append(form, status, cancel, confirm);
    const fields: Record<string, any> = { address, name };
    let named = false;
    let busy = false;
    let finished = false;

    const value = (field: any) => String(field.value ?? "").trim();
    const sync = () => confirm.toggleAttribute("disabled", busy || !value(address) || !value(name));
    function mark(field: string | null, message: string | null) {
      for (const [key, control] of Object.entries(fields)) {
        const error = key === field ? message : null;
        control.toggleAttribute("invalid", Boolean(error));
        if (error) control.setAttribute("error", error);
        else control.removeAttribute("error");
      }
      problem.innerHTML = message && !field ? `<prism-banner tone="danger" heading="The repository was not added">${html(message)}</prism-banner>` : "";
    }

    address.addEventListener("input", () => {
      if (!named) name.value = String(address.value ?? "").trim().replace(/[?#].*$/, "").replace(/\/+$/, "").split(/[/:]/).at(-1)?.replace(/\.git$/i, "") ?? "";
      mark(null, null);
      sync();
    });
    name.addEventListener("input", () => {
      named = true;
      mark(null, null);
      sync();
    });

    confirm.addEventListener("click", async () => {
      if (busy || confirm.hasAttribute("disabled")) return;
      busy = true;
      status.textContent = `Cloning ${value(name)}…`;
      sync();
      const answer = await applyInput("repository.add", { address: value(address), name: value(name) });
      busy = false;
      status.textContent = "";
      if (disposed) return;
      // A dialog closed while its add ran still shows the add's outcome: the repository joins the window, or the refusal shows as a toast.
      if (finished && (answer.status !== 200 || !answer.json?.repository)) {
        toast(answer.json?.message ?? "The review app refused the repository.");
        return;
      }
      if (answer.status !== 200 || !answer.json?.repository) {
        const field = answer.json?.field === "address" || answer.json?.field === "name" ? answer.json.field : null;
        mark(field, answer.json?.message ?? "The review app refused the repository.");
        sync();
        const marked = field ? fields[field] : address;
        (marked.control ?? marked.querySelector("input"))?.focus();
        return;
      }
      const repository = answer.json.repository;
      const closedMeanwhile = finished;
      finished = true;
      if (!closedMeanwhile) dialog.close();
      removeProblem = null;
      repositoriesChanged([...repositories().filter((item) => item.name !== repository.name), repository]);
      if (repository.format === "none") changed(repositoryKey(repository.name, "create"), true);
      toast(repository.format === "none" ? `Added ${repository.name}. Save to add its settings file.` : `Added ${repository.name}.`);
      const control = body.querySelector<HTMLElement>(`[data-remove="${CSS.escape(repository.name)}"]`);
      if (control && !closedMeanwhile) focusInside(control);
    });

    cancel.addEventListener("click", () => dialog.close());
    dialog.addEventListener("prism-close", (event: any) => {
      if (event.target !== dialog) return;
      finished = true;
      queueMicrotask(() => dialog.remove());
      if (editing === dialog) editing = null;
    });
    editing = dialog;
    document.body.append(dialog);
    sync();
    dialog.show();
  }

  // The question before a repository leaves the workspace, an alert dialog whose Cancel has the focus; Remove applies at once, and a refusal shows in the section.
  function askToRemove(repositoryName: string) {
    if (!writable || !data || editing) return;
    const question: any = document.createElement("prism-dialog");
    question.className = "repository-remove";
    question.setAttribute("alert", "");
    question.setAttribute("size", "sm");
    question.setAttribute("heading", `Remove ${repositoryName} from this workspace?`);
    const sentence = document.createElement("p");
    sentence.textContent = `Its records stay, and Prism deletes its own copy of ${repositoryName}'s code.`;
    const remove: any = document.createElement("prism-button");
    remove.slot = "footer";
    remove.setAttribute("variant", "danger");
    remove.textContent = "Remove";
    const cancel: any = document.createElement("prism-button");
    cancel.slot = "footer";
    cancel.setAttribute("variant", "primary");
    cancel.setAttribute("autofocus", "");
    cancel.textContent = "Cancel";
    question.append(sentence, remove, cancel);
    let busy = false;
    remove.addEventListener("click", async () => {
      if (busy) return;
      busy = true;
      remove.setAttribute("disabled", "");
      const answer = await applyInput("repository.remove", { name: repositoryName });
      question.close();
      if (disposed) return;
      if (answer.status !== 200) {
        removeProblem = { heading: `${repositoryName} stays in this workspace`, message: answer.json?.message ?? "The review app refused the removal." };
        renderSection();
        return;
      }
      removeProblem = null;
      outcomes.delete(repositoryName);
      for (const key of [...values.keys()]) if (key.startsWith(`repository:${repositoryName}:`)) values.delete(key);
      repositoriesChanged(repositories().filter((item) => item.name !== repositoryName));
      toast(`Removed ${repositoryName} from this workspace.`);
    });
    cancel.addEventListener("click", () => question.close());
    question.addEventListener("prism-close", (event: any) => {
      if (event.target !== question) return;
      queueMicrotask(() => question.remove());
      if (editing === question) editing = null;
    });
    editing = question;
    document.body.append(question);
    question.show();
  }

  // ---- Components ----

  // The Edit component dialog over the window: its Done checks the repository's components with the edit through settings.check, and the edited
  // components it hands back become the repository's unsaved components, drawn as its rows in the window's order.
  function openComponent(name: string, index: number | null) {
    const repository = repositoryOf(name);
    if (!repository || !editable(repository) || editing) return;
    const key = repositoryKey(name, "components");
    const components = ((values.get(key) ?? []) as any[]).map(({ dependsOn: _ignored, ...component }) => component);
    editing = editComponent({
      repository: name,
      components,
      index,
      check: async (edited) => {
        const others = changedKeys().filter((item) => item.startsWith(`repository:${name}:`) && item !== key);
        const changes = changesOf([...others, key]);
        changes.repositories[0].settings.components = normalized(edited);
        const answer = await apply("settings.check", changes);
        if (answer.status === 200) return null;
        // A refusal of another setting of the repository is the window's to mark, beside its own field.
        if (answer.json?.code === "setting_invalid") return answer.json.key === "components" ? { rule: String(answer.json.rule ?? ""), message: String(answer.json.message ?? "") } : null;
        return { rule: "unchecked", message: answer.json?.message ?? "The review app could not check the component. Try again in a moment." };
      },
      done: (edited) => {
        if (disposed) return;
        changed(key, edited);
        renderSection();
        // The focus goes to the edited or added component's Edit, or to Add component after a removal.
        const position = edited.length === components.length - 1 ? -1 : index ?? edited.length - 1;
        const control = body.querySelector<HTMLElement>(position < 0 ? "[data-add-component]" : `[data-edit-component="${position}"]`);
        if (control) focusInside(control);
        void check();
      },
      closed: () => {
        editing = null;
      },
      dependencies: async () => {
        const response = await fetch(`${base}/api/component-dependencies?repository=${encodeURIComponent(name)}`, { cache: "no-store" }).catch(() => null);
        const json = await response?.json().catch(() => null);
        if (!response?.ok || !json) return { ok: false, message: json?.message ?? "The review app did not answer. Open the dialog again in a moment." };
        return { ok: true, components: json.components ?? [], unreadCode: json.unreadCode ?? [] };
      }
    });
  }

  save.addEventListener("click", () => void saveChanges(changedKeys()));

  // ---- Closing ----

  // The question before unsaved changes are dropped, an alert dialog whose Keep editing has the focus.
  let ask: any = null;
  function askToDiscard() {
    const keys = changedKeys();
    ask?.remove();
    // Each handler acts on its own question: a late prism-close from a removed question must not remove a newer one.
    const question: any = document.createElement("prism-dialog");
    ask = question;
    question.className = "workspace-settings-discard";
    question.setAttribute("alert", "");
    question.setAttribute("size", "sm");
    question.setAttribute("heading", `Discard ${keys.length === 1 ? "1 unsaved change" : `${keys.length} unsaved changes`}?`);
    const phrases = [...new Set(keys.map(phrase))];
    const sentence = `${capital(listed(phrases))} ${phrases.length === 1 ? "goes back to its saved value" : "go back to their saved values"}.`;
    const text = document.createElement("p");
    text.textContent = sentence;
    const discard: any = document.createElement("prism-button");
    discard.slot = "footer";
    discard.setAttribute("variant", "danger");
    discard.textContent = "Discard";
    const keep: any = document.createElement("prism-button");
    keep.slot = "footer";
    keep.setAttribute("variant", "primary");
    keep.setAttribute("autofocus", "");
    keep.textContent = "Keep editing";
    question.append(text, discard, keep);
    document.body.append(question);
    discard.addEventListener("click", () => {
      question.close();
      dialog.close();
    });
    keep.addEventListener("click", () => question.close());
    question.addEventListener("prism-close", (event: any) => {
      if (event.target !== event.currentTarget) return;
      queueMicrotask(() => question.remove());
      if (ask === question) ask = null;
    });
    question.show();
  }

  function requestClose() {
    if (changedKeys().length) askToDiscard();
    else dialog.close();
  }

  dismiss.addEventListener("click", requestClose);
  // Escape, the header's Close, and the scrim ask first while the window holds a change. Escape is caught on the document before the browser's
  // own dialog handling, wherever focus is, unless an open popover of the window takes it.
  const onEscape = (event: any) => {
    if (event.key !== "Escape" || event.defaultPrevented || !dialog.isOpen || ask?.isOpen || editing || !changedKeys().length) return;
    if ([...body.querySelectorAll<any>("prism-picker")].some((picker) => picker.isOpen)) return;
    event.preventDefault();
    event.stopPropagation();
    askToDiscard();
  };
  document.addEventListener("keydown", onEscape, true);
  dialog.addEventListener("cancel", (event: any) => {
    if (!changedKeys().length) return;
    event.preventDefault();
    if (!ask?.isOpen) askToDiscard();
  }, true);
  dialog.addEventListener("click", (event: any) => {
    if (!changedKeys().length) return;
    const surface = dialog.surface;
    const path = event.composedPath();
    const closing = path.includes(dialog.closeButton);
    let outside = false;
    if (event.target === surface) {
      const box = surface.getBoundingClientRect();
      outside = !(event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom);
    }
    if (!closing && !outside) return;
    event.preventDefault();
    event.stopPropagation();
    askToDiscard();
  }, { capture: true });

  // While the window is open the page behind it is hidden from assistive technology, as the browser already keeps it from the keyboard and pointer.
  const shell = document.getElementById("shell");
  let hidShell = false;
  function hidePage() {
    if (!shell || shell.getAttribute("aria-hidden") === "true") return;
    shell.setAttribute("aria-hidden", "true");
    hidShell = true;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    document.removeEventListener("keydown", onEscape, true);
    if (hidShell) shell?.removeAttribute("aria-hidden");
    ask?.remove();
    editing?.remove();
    if (dialog.isOpen) dialog.close();
    dialog.remove();
    if (open?.dialog === dialog) open = null;
  }
  // A popover inside the window, such as the tracker picker's, sends its own prism-close, which bubbles here and closes nothing.
  dialog.addEventListener("prism-close", (event: any) => {
    if (event.target === dialog) queueMicrotask(dispose);
  });

  // ---- Reading ----

  async function fetchSettings() {
    const response = await fetch(`${base}/api/project-settings`, { cache: "no-store", headers: writeHeaders() }).catch(() => null);
    if (!response) {
      problem = "The review app did not answer. Close the window and try again in a moment.";
      return null;
    }
    const answer = await response.json().catch(() => null);
    if (!response.ok || !answer) {
      problem = answer?.message ?? "The review app could not read this workspace's settings.";
      return null;
    }
    problem = null;
    return answer;
  }

  async function load() {
    const answer = await fetchSettings();
    if (disposed) return;
    if (answer) {
      data = answer;
      readValues();
      values.clear();
      for (const [key, value] of read) values.set(key, value);
    }
    renderNav();
    renderSection();
    syncFooter();
  }

  // The window opens once it has read the settings, so it shows its sections and values whole from the start.
  document.body.append(dialog);
  void load().then(() => {
    if (disposed) return;
    hidePage();
    dialog.show();
  });
  return { dialog, dispose };
}
