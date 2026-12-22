// The Edit component dialog of the workspace settings window: a repository section's Add component and each row's Edit open it over the window.
// It holds the component's Name and Folder, and below them the dependencies Prism derived for it as a read-only list; Done checks the repository's components with the edit through the check the window gives,
// marks the field a refusal names and stays open with Done disabled until the values pass, and hands the edited components back to the window.
// Remove component hands them back without the component, and Cancel or Escape changes nothing.

/** A component as the settings window holds it, the value of a repository's components setting. */
export interface ComponentValue {
  name: string;
  folder: string;
  testCommand?: string | null;
}

/** One derived dependency of a component, as the window's dependencies route answers it. */
export interface DerivedDependency {
  dependsOn: string;
  evidence: { kind: string; file: string; detail: string }[];
  omitted: number;
}

/** The repository's derived dependencies as the window's dependencies route answers them, or the message of a read that failed. */
export type DependenciesRead =
  | { ok: true; components: { component: string; dependencies: DerivedDependency[] }[]; unreadCode: { component: string; reason: string }[] }
  | { ok: false; message: string };

/** What a check of the components with the edit says: null when they pass, or the refusal's rule and message. */
export type ComponentRefusal = { rule: string; message: string } | null;

export interface ComponentEditorOptions {
  /** The repository whose components these are. */
  repository: string;
  /** The repository's components as the window shows them now, in the window's order. */
  components: ComponentValue[];
  /** The edited component's index in components, or null to add one. */
  index: number | null;
  /** Checks the repository's components with the edit, as settings.check checks them. */
  check: (components: ComponentValue[]) => Promise<ComponentRefusal>;
  /** Takes the edited components once Done passes or Remove component is chosen. */
  done: (components: ComponentValue[]) => void;
  /** Runs when the dialog has closed, whatever closed it. */
  closed?: () => void;
  /** Reads the repository's derived dependencies, which an existing component's dialog shows. */
  dependencies?: () => Promise<DependenciesRead>;
}

const NAME_HINT = (repository: string, name: string) => `Short and unique in this repository. Agents name it in plans, as ${repository}/${name}.`;
const DEPENDENCIES_HINT = "Prism works these out from manifests, code references, and recorded runtime calls each time it picks the tests to run.";
const NO_DEPENDENCIES = "Prism found no dependencies.";
const NEW_DEPENDENCIES = "Prism works out its dependencies once it is saved.";
const KINDS: Record<string, string> = { manifest: "Manifest", code: "Code", runtime: "Runtime" };

// A line of quiet text in the dialog's dependencies.
function note(text: string, className = "component-editor-note") {
  const line = document.createElement("p");
  line.className = className;
  line.textContent = text;
  return line;
}

// The component's dependencies below Folder: a read-only list named Depends on, one item per dependency with a line per evidence item,
// shown once the read answers; a component that the saved configuration does not hold yet gets its dependencies once it is saved.
function dependenciesOf(name: string | null, read: (() => Promise<DependenciesRead>) | undefined) {
  const section = document.createElement("div");
  section.className = "component-editor-dependencies";
  const list: any = document.createElement("prism-facts");
  list.setAttribute("layout", "list");
  list.setAttribute("label", "Depends on");
  if (name === null || !read) {
    section.append(list, note(NEW_DEPENDENCIES));
    return section;
  }
  const status = note("Prism is reading its dependencies.");
  section.append(note(DEPENDENCIES_HINT, "component-editor-hint"), status);
  void read().then((answer) => {
    if (!answer.ok) {
      status.textContent = `Prism could not read its dependencies: ${answer.message}`;
      return;
    }
    // The answer names each component as <repository>/<component>.
    const named = (identity: string) => identity.slice(identity.indexOf("/") + 1) === name;
    const entry = answer.components.find((item) => named(item.component));
    if (!entry) {
      status.textContent = NEW_DEPENDENCIES;
      return;
    }
    for (const dependency of entry.dependencies) {
      const item = document.createElement("div");
      const term = document.createElement("dt");
      term.textContent = dependency.dependsOn;
      item.append(term);
      for (const evidence of dependency.evidence) {
        const line = document.createElement("dd");
        line.textContent = `${KINDS[evidence.kind] ?? evidence.kind}: ${evidence.file} — ${evidence.detail}`;
        item.append(line);
      }
      if (dependency.omitted > 0) {
        const more = document.createElement("dd");
        more.textContent = `And ${dependency.omitted} more.`;
        item.append(more);
      }
      list.append(item);
    }
    const unread = answer.unreadCode.find((item) => named(item.component));
    const lines = [...(entry.dependencies.length ? [] : [note(NO_DEPENDENCIES)]), ...(unread ? [note(`Code references not read: ${unread.reason}`)] : [])];
    // The list joins the dialog whole, so it never shows part of the dependencies.
    status.replaceWith(list, ...lines);
  }, () => {
    status.textContent = "Prism could not read its dependencies. Open the dialog again in a moment.";
  });
  return section;
}

type Field = "name" | "folder";

// The field a refusal of the components setting is about: a folder's rules mark Folder, and the rest mark Name.
function refusedField(refusal: { rule: string; message: string }): Field {
  if (refusal.rule === "component_overlap" || refusal.rule.startsWith("path_")) return "folder";
  if (refusal.rule === "component_invalid" && /folder/i.test(refusal.message)) return "folder";
  return "name";
}

/** Opens the Edit component dialog over the page and returns it. */
export function editComponent({ repository, components, index, check, done, closed, dependencies }: ComponentEditorOptions) {
  const current = index === null ? null : components[index] ?? null;
  const dialog: any = document.createElement("prism-dialog");
  dialog.className = "component-editor";
  dialog.setAttribute("heading", "Edit component");
  dialog.setAttribute("subheading", repository);

  const form = document.createElement("div");
  form.className = "component-editor-form";
  const name: any = document.createElement("prism-field");
  name.setAttribute("label", "Name");
  name.setAttribute("hint", NAME_HINT(repository, current?.name || "<name>"));
  const folder: any = document.createElement("prism-field");
  folder.setAttribute("label", "Folder");
  form.append(name, folder, dependenciesOf(current?.name ?? null, dependencies));

  // Remove component stands at the start of the footer, where its note would be, apart from Cancel and Done.
  const start = document.createElement("span");
  start.slot = "footer-note";
  start.className = "component-editor-start";
  if (current) {
    const remove: any = document.createElement("prism-button");
    remove.setAttribute("variant", "danger");
    remove.textContent = "Remove component";
    remove.addEventListener("click", () => finish(components.filter((_, position) => position !== index)));
    start.append(remove);
  }
  const cancel: any = document.createElement("prism-button");
  cancel.slot = "footer";
  cancel.textContent = "Cancel";
  const confirm: any = document.createElement("prism-button");
  confirm.slot = "footer";
  confirm.setAttribute("variant", "primary");
  confirm.textContent = "Done";
  dialog.append(form, start, cancel, confirm);

  const fields: Record<Field, any> = { name, folder };
  let refused: Field | null = null;
  let checks = 0;
  let busy = false;
  let finished = false;

  // The repository's components with the dialog's values in place of the edited one, or after the others for a new one.
  function edited() {
    const value: ComponentValue = { name: String(name.value ?? "").trim(), folder: String(folder.value ?? "").trim() };
    if (current?.testCommand) value.testCommand = current.testCommand;
    return index === null ? [...components, value] : components.map((component, position) => (position === index ? value : component));
  }

  function mark(refusal: ComponentRefusal) {
    refused = refusal ? refusedField(refusal) : null;
    for (const [key, control] of Object.entries(fields)) {
      const error = refusal && key === refused ? refusal.message : null;
      control.toggleAttribute("invalid", Boolean(error));
      if (error) control.setAttribute("error", error);
      else control.removeAttribute("error");
    }
    sync();
  }

  function sync() {
    confirm.toggleAttribute("disabled", busy || refused !== null);
  }

  // Only the latest check marks the fields, since an earlier one read values that have changed since.
  async function checked() {
    const sequence = (checks += 1);
    const refusal = await check(edited());
    return sequence === checks && !finished ? { refusal } : null;
  }

  function finish(result: ComponentValue[]) {
    if (finished) return;
    finished = true;
    dialog.close();
    done(result);
  }

  confirm.addEventListener("click", async () => {
    if (busy || refused) return;
    busy = true;
    sync();
    const answer = await checked();
    busy = false;
    if (!answer) return sync();
    if (answer.refusal) {
      mark(answer.refusal);
      const marked = fields[refused!];
      (marked.control ?? marked.querySelector("input, textarea"))?.focus();
      return;
    }
    finish(edited());
  });

  // While a field is marked, each change checks the values again, so Done turns back on once they pass.
  const recheck = async () => {
    if (!refused) return;
    const answer = await checked();
    if (answer) mark(answer.refusal);
  };
  form.addEventListener("input", () => void recheck());
  form.addEventListener("change", () => void recheck());

  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("prism-close", (event: any) => {
    if (event.target !== dialog) return;
    finished = true;
    queueMicrotask(() => dialog.remove());
    closed?.();
  });

  document.body.append(dialog);
  name.value = current?.name ?? "";
  folder.value = current?.folder ?? "";
  dialog.show();
  return dialog;
}
