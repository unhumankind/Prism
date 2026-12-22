import path from "node:path";
import os from "node:os";
import { execGitAsync } from "../git.mjs";
import { blobBytes, treeEntries } from "../repository-intelligence/commit-source.mjs";
import type { TreeEntry } from "../repository-intelligence/commit-source.mjs";
import type { ComponentRuntime, Preparation } from "../repository-intelligence/repository-unit-types.mjs";
import { importLanguage, pythonRoots, resolveImport } from "./code-references.mjs";
import type { CodeRepository } from "./code-references.mjs";
import { componentOf, findComponent, readComponents } from "./components.mjs";
import type { Component, ComponentDeclaration } from "./components.mjs";
import { readCargoManifest, readGoManifest, readPackageManifest, Unreadable } from "./workspace-manifests.mjs";
import { workflowConfigOf } from "./workflow-config.mjs";

// The dependencies between a repository's components, derived afresh from the content of one commit: its configuration, which says who owns each file,
// its package.json, Cargo.toml, and go.mod manifests outside node_modules and dot folders, the runtime dependencies it records whose files hold their evidence, and, when a native runtime is given, the imports that each
// component's structure index of that commit's files names.
// Nothing here reads the work tree, the hand-written dependencies the configuration may still hold, earlier runs, or any per-checkout state,
// so the same commit gives the same dependencies on every machine and checkout.

export type Evidence = { kind: "manifest" | "code" | "runtime"; file: string; detail: string };
export type Dependency = { component: string; dependsOn: string; evidence: Evidence[]; omitted: number };
export type Skipped = { path: string; reason: string };
export type DerivedDependencies = {
  commit: string;
  declaration: ComponentDeclaration;
  dependencies: Dependency[];
  skipped: Skipped[];
  unreadCode: { component: string; reason: string }[];
  droppedRuntime: { component: string; dependsOn: string; file: string; evidence: string; reason: string }[];
};

const MANIFESTS = new Set(["package.json", "Cargo.toml", "go.mod"]);
const MANIFEST_MAX_BYTES = 1024 * 1024;
const EVIDENCE_PER_KIND = 5;
const KIND_ORDER = ["manifest", "code", "runtime"];
const CONFIG_FILES = [".prism/workflow.yaml", ".prism/workflow.md"];
const byCodePoint = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);
const excluded = (file: string) => file.split("/").slice(0, -1).some((segment) => segment === "node_modules" || segment.startsWith("."));

type Entry = TreeEntry;

// The components a commit's configuration declares, and the runtime dependencies it records; a commit that holds no configuration declares none, so its root component owns every file.
// The checkout's configuration is never read in its place, so the same commit gives the same ownership in every checkout.
async function declarationAt(root: string, commit: string, entries: Entry[]) {
  const files = CONFIG_FILES.map((file) => entries.find((item) => item.path === file && item.type === "blob") ?? null);
  const blobs = await blobBytes(root, files.filter((entry): entry is Entry => entry !== null));
  const [yaml, markdown] = files.map((entry) => {
    if (entry === null) return null;
    const bytes = blobs.get(entry.object);
    if (bytes === undefined) throw new Error(`Git could not read ${entry.path} at the commit ${commit}.`);
    return bytes;
  });
  const { config } = workflowConfigOf(yaml, markdown);
  const recorded = config.format === "yaml" ? config.yaml!.data.runtimeDependencies : null;
  const runtime: RuntimeEntry[] = Array.isArray(recorded) ? recorded.map(({ component, dependsOn, file, evidence }: RuntimeEntry) => ({ component, dependsOn, file, evidence })) : [];
  return { declaration: readComponents(config), runtime };
}

type RuntimeEntry = { component: string; dependsOn: string; file: string; evidence: string };
type DroppedRuntime = RuntimeEntry & { reason: "evidence_missing" | "file_missing" | "component_unknown" };

/**
 * The runtime dependencies a commit's configuration records, checked against that commit's files: an entry whose components are both declared and whose file,
 * a regular file of the commit, holds its evidence as text counts with the evidence { kind: "runtime", file, detail: <evidence> };
 * every other entry is dropped, in configuration order, with the reason component_unknown, file_missing, or evidence_missing.
 */
async function runtimeDependencies(root: string, owned: ComponentDeclaration, entries: Entry[], recorded: RuntimeEntry[]) {
  const counted: { component: Component; dependsOn: Component; evidence: Evidence }[] = [];
  const dropped: DroppedRuntime[] = [];
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  const fileOf = (file: string) => {
    const entry = byPath.get(path.posix.normalize(file.trim().replaceAll("\\", "/")));
    return entry && entry.type === "blob" && (entry.mode === "100644" || entry.mode === "100755") ? entry : null;
  };
  const files = await blobBytes(root, recorded.map((item) => fileOf(item.file)).filter((entry): entry is Entry => entry !== null));
  for (const item of recorded) {
    const component = findComponent(owned, item.component);
    const dependsOn = findComponent(owned, item.dependsOn);
    const entry = fileOf(item.file);
    const bytes = entry === null ? undefined : files.get(entry.object);
    const reason = component === null || dependsOn === null ? "component_unknown"
      : bytes === undefined ? "file_missing"
      : !bytes.toString("utf8").includes(item.evidence) ? "evidence_missing" : null;
    if (reason !== null) dropped.push({ ...item, reason });
    else counted.push({ component: component!, dependsOn: dependsOn!, evidence: { kind: "runtime", file: item.file, detail: item.evidence } });
  }
  return { counted, dropped };
}

/** The full commit that a revision of the checkout names, such as HEAD. */
export async function resolveCommit(root: string, revision = "HEAD") {
  const { stdout } = await execGitAsync(["rev-parse", "--verify", "--quiet", "--end-of-options", `${revision}^{commit}`], { cwd: root });
  return stdout.trim();
}

/**
 * Derive the dependencies between the components of the repository at root from the content of one commit: { commit, declaration, dependencies, skipped, unreadCode, droppedRuntime },
 * where declaration holds the components that the commit's configuration declares, only the root component when the commit holds none, whatever the given declaration says,
 * dependencies lists every derived dependency as { component, dependsOn, evidence, omitted } sorted by component and then by dependency in declaration order,
 * evidence lists { kind, file, detail } ordered by kind, file, and detail, at most 5 of each kind, omitted counting those left out,
 * and skipped lists each manifest Prism could not read as { path, reason }, which gives no dependency.
 * Each runtime dependency the commit's configuration records counts while its file holds its evidence at the commit, and droppedRuntime lists every other one,
 * in configuration order, as { component, dependsOn, file, evidence, reason } with reason evidence_missing, file_missing, or component_unknown.
 * With `code`, each component that owns a JavaScript, TypeScript, Go, Rust, or Python file also depends on every other component that an import of such a file resolves into,
 * read from the component's structure index of the commit's files, which `code.runtime` prepares within `code.waitMs`; unreadCode lists each component whose index failed,
 * was not ready within the wait, or could not be started, as { component, reason }, and the dependencies its code would give are left out.
 */
export async function deriveDependencies({ root, commit, code = null }: { root: string; commit: string; declaration?: ComponentDeclaration; code?: CodeOptions | null }): Promise<DerivedDependencies> {
  const entries = await treeEntries(root, commit);
  const { declaration: owned, runtime: recorded } = await declarationAt(root, commit, entries);
  const skipped: Skipped[] = [];
  const packages: { file: string; owner: Component; name: string | null; dependencies: string[] }[] = [];
  const crates: { file: string; folder: string; owner: Component; name: string | null; dependencies: { key: string; crate: string; path: string | null }[] }[] = [];
  const modules: { file: string; owner: Component; module: string | null; requires: string[] }[] = [];
  const manifests = entries.filter((item) => MANIFESTS.has(path.posix.basename(item.path)) && !excluded(item.path)).sort((left, right) => byCodePoint(left.path, right.path));
  const readable = (entry: Entry) => entry.type === "blob" && (entry.mode === "100644" || entry.mode === "100755") && entry.size <= MANIFEST_MAX_BYTES;
  const blobs = await blobBytes(root, manifests.filter(readable));
  for (const entry of manifests) {
    const file = entry.path;
    const owner = componentOf(owned, file);
    const folder = path.posix.dirname(file) === "." ? "" : path.posix.dirname(file);
    try {
      if (entry.type !== "blob" || (entry.mode !== "100644" && entry.mode !== "100755")) throw new Unreadable("is not a regular file.");
      if (entry.size > MANIFEST_MAX_BYTES) throw new Unreadable("is larger than 1 MiB.");
      const bytes = blobs.get(entry.object);
      if (bytes === undefined) throw new Unreadable("could not be read from the commit.");
      const text = bytes.toString("utf8");
      const base = path.posix.basename(file);
      if (base === "package.json") packages.push({ file, owner, ...readPackageManifest(text) });
      else if (base === "Cargo.toml") crates.push({ file, folder, owner, ...readCargoManifest(text, folder) });
      else modules.push({ file, owner, ...readGoManifest(text) });
    } catch (error) {
      if (!(error instanceof Unreadable)) throw error;
      skipped.push({ path: file, reason: `${file} ${error.message}` });
    }
  }

  // Evidence is kept by component, then dependency, then its kind, file, and detail, so each item is added once in constant time.
  const found = new Map<string, Map<string, Map<string, Evidence>>>();
  const add = (component: Component, dependsOn: Component, evidence: Evidence) => {
    if (component.identity === dependsOn.identity) return;
    const targets = found.get(component.identity) ?? new Map<string, Map<string, Evidence>>();
    found.set(component.identity, targets);
    const items = targets.get(dependsOn.identity) ?? new Map<string, Evidence>();
    targets.set(dependsOn.identity, items);
    const key = `${evidence.kind}\0${evidence.file}\0${evidence.detail}`;
    if (!items.has(key)) items.set(key, evidence);
  };
  const index = <T,>(items: T[], keyOf: (item: T) => string | null) => {
    const keyed = new Map<string, T[]>();
    for (const item of items) {
      const key = keyOf(item);
      if (key === null) continue;
      const list = keyed.get(key) ?? [];
      keyed.set(key, list);
      list.push(item);
    }
    return keyed;
  };

  const packagesByName = index(packages, (item) => item.name);
  for (const user of packages) {
    for (const name of user.dependencies) {
      for (const used of packagesByName.get(name) ?? []) add(user.owner, used.owner, { kind: "manifest", file: user.file, detail: name });
    }
  }
  const cratesByFolder = index(crates, (item) => item.folder);
  const cratesByName = index(crates, (item) => item.name);
  for (const user of crates) {
    for (const dependency of user.dependencies) {
      const used = new Set([...(dependency.path === null ? [] : cratesByFolder.get(dependency.path) ?? []), ...(cratesByName.get(dependency.crate) ?? [])]);
      for (const item of used) add(user.owner, item.owner, { kind: "manifest", file: user.file, detail: dependency.key });
    }
  }
  const modulesByPath = index(modules, (item) => item.module);
  for (const user of modules) {
    for (const required of user.requires) {
      for (const used of modulesByPath.get(required) ?? []) add(user.owner, used.owner, { kind: "manifest", file: user.file, detail: required });
    }
  }

  let unreadCode: DerivedDependencies["unreadCode"] = [];
  if (code) {
    const repository: CodeRepository = {
      files: new Set(entries.map((entry) => entry.path)),
      packages: packages.flatMap((item) => item.name === null ? [] : [{ file: item.file, name: item.name }]),
      modules: modules.flatMap((item) => item.module === null ? [] : [{ file: item.file, folder: path.posix.dirname(item.file) === "." ? "" : path.posix.dirname(item.file), module: item.module }]),
      crates: crates.flatMap((item) => item.name === null ? [] : [{ file: item.file, name: item.name }]),
      pythonRoots: pythonRoots(entries.filter((entry) => !excluded(entry.path)).map((entry) => entry.path))
    };
    const read = await readImports(root, commit, owned, entries, code);
    unreadCode = read.unread;
    for (const { file, specifier } of read.imports) {
      const target = resolveImport(file, specifier, repository);
      if (target !== null) add(componentOf(owned, file), componentOf(owned, target), { kind: "code", file, detail: specifier });
    }
  }

  const runtime = await runtimeDependencies(root, owned, entries, recorded);
  for (const { component, dependsOn, evidence } of runtime.counted) add(component, dependsOn, evidence);

  const position = new Map(owned.components.map((component, index) => [component.identity, index]));
  const dependencies: Dependency[] = [];
  for (const component of [...found.keys()].sort(byCodePoint)) {
    const targets = found.get(component)!;
    for (const dependsOn of [...targets.keys()].sort((left, right) => position.get(left)! - position.get(right)!)) {
      dependencies.push({ component, dependsOn, ...limitedEvidence([...targets.get(dependsOn)!.values()]) });
    }
  }
  return { commit, declaration: owned, dependencies, skipped, unreadCode, droppedRuntime: runtime.dropped };
}

/** The native runtime that prepares each component's structure index of a commit, and how long a run waits for all of them in milliseconds. */
export type CodeOptions = { runtime: ComponentRuntime; waitMs: number };

/** How long a dependents' run waits for the components' code graphs: PRISM_DEPENDENTS_GRAPH_WAIT_MINUTES minutes, from 1 through 1440, else 10. */
export function graphWaitPeriod(minutes = process.env.PRISM_DEPENDENTS_GRAPH_WAIT_MINUTES) {
  const value = Number(minutes);
  return (Number.isFinite(value) && value >= 1 && value <= 1440 ? value : 10) * 60 * 1000;
}

const minutesOf = (ms: number) => {
  const minutes = ms / 60000;
  return minutes >= 1 ? String(Math.round(minutes * 100) / 100) : String(Number(minutes.toPrecision(2)));
};

/**
 * The import units of each component's structure index of a commit's files, as { file, specifier }, and the components whose index could not be read as { component, reason } in declaration order.
 * Only a component that owns a file whose imports resolve is prepared. Every component is queued at once with structure only, and the wait for all of them ends at the bound;
 * a component whose preparation fails is not asked for again in the same wait, since a failed build would start anew.
 */
async function readImports(root: string, commit: string, owned: ComponentDeclaration, entries: Entry[], { runtime, waitMs }: CodeOptions) {
  const { commitComponentSources, prepareComponents } = await import("../repository-intelligence/component-indexes.mjs");
  const deadline = Date.now() + waitMs;
  const directory = path.join((runtime as { directory?: string }).directory ?? path.join(os.tmpdir(), "prism-native-intelligence"), "commit-files");
  const reasons = new Map<string, string>();
  const imports: { file: string; specifier: string }[] = [];
  let sources: Awaited<ReturnType<typeof commitComponentSources>>;
  try {
    sources = await commitComponentSources(root, commit, owned as never, directory, { entries, accepts: (file) => importLanguage(file) !== null && !excluded(file) });
  } catch (error) {
    const reason = (error as Error).message || "Prism could not read the commit's files.";
    return { imports, unread: owned.components.map((component) => ({ component: component.identity, reason })) };
  }
  const held: typeof sources = [];
  for (const entry of sources) if ((await entry.source.snapshot()).files.length) held.push(entry);
  let pending = held;
  while (pending.length) {
    let preparations: Preparation[];
    try {
      preparations = await prepareComponents(runtime, pending, Math.max(0, deadline - Date.now()), { siblings: pending, structure: true, structureSuffices: true });
    } catch (error) {
      for (const entry of pending) reasons.set(entry.component, (error as Error).message || "Its code graph could not be started.");
      pending = [];
      break;
    }
    pending = pending.filter((entry, index) => {
      const preparation = preparations[index];
      if (preparation.status === "ready" && preparation.prepared) {
        for (const unit of preparation.prepared.index.units) if (unit.kind === "import" && typeof unit.name === "string") imports.push({ file: unit.file, specifier: unit.name });
        return false;
      }
      if (preparation.status === "degraded") {
        reasons.set(entry.component, preparation.failure?.message ?? preparation.diagnostics[0]?.message ?? "Its code graph could not be prepared.");
        return false;
      }
      return true;
    });
    if (Date.now() >= deadline) break;
  }
  for (const entry of pending) reasons.set(entry.component, `Its code graph was not ready within ${minutesOf(waitMs)} minutes.`);
  const unread = owned.components.filter((component) => reasons.has(component.identity)).map((component) => ({ component: component.identity, reason: reasons.get(component.identity)! }));
  return { imports, unread };
}

// Evidence ordered by kind, file, and detail, keeping at most 5 items of each kind and counting the rest.
function limitedEvidence(items: Evidence[]) {
  const sorted = [...items].sort((left, right) => KIND_ORDER.indexOf(left.kind) - KIND_ORDER.indexOf(right.kind) || byCodePoint(left.file, right.file) || byCodePoint(left.detail, right.detail));
  const kept: Evidence[] = [];
  const perKind = new Map<string, number>();
  let omitted = 0;
  for (const item of sorted) {
    const count = perKind.get(item.kind) ?? 0;
    perKind.set(item.kind, count + 1);
    if (count < EVIDENCE_PER_KIND) kept.push(item);
    else omitted += 1;
  }
  return { evidence: kept, omitted };
}

// The components each component reaches through its dependencies, itself excluded unless a cycle leads back to it.
function reachedBy(derived: Pick<DerivedDependencies, "declaration" | "dependencies">) {
  const direct = new Map<string, string[]>();
  for (const item of derived.dependencies) direct.set(item.component, [...(direct.get(item.component) ?? []), item.dependsOn]);
  const reached = new Map<string, Set<string>>();
  for (const component of derived.declaration.components) {
    const seen = new Set<string>();
    const pending = [...(direct.get(component.identity) ?? [])];
    while (pending.length) {
      const next = pending.pop()!;
      if (seen.has(next)) continue;
      seen.add(next);
      pending.push(...(direct.get(next) ?? []));
    }
    reached.set(component.identity, seen);
  }
  return reached;
}

/**
 * The repository's components in dependency order: every component after the components it depends on, the members of one cycle together in declaration order,
 * ties in declaration order, the root component first.
 */
export function dependencyOrder(derived: Pick<DerivedDependencies, "declaration" | "dependencies">) {
  const { components } = derived.declaration;
  const reached = reachedBy(derived);
  // A component's group is itself and every component in a cycle with it; a group is placed once every component its members depend on outside it is placed.
  const group = (component: Component) => components.filter((other) => other.identity === component.identity || (reached.get(component.identity)!.has(other.identity) && reached.get(other.identity)!.has(component.identity)));
  const placed = new Set<string>();
  const order: Component[] = [];
  while (order.length < components.length) {
    const next = components.find((component) => {
      if (placed.has(component.identity)) return false;
      const members = new Set(group(component).map((member) => member.identity));
      return [...members].every((identity) => [...reached.get(identity)!].every((dependency) => members.has(dependency) || placed.has(dependency)));
    });
    if (!next) break;
    for (const member of group(next)) {
      placed.add(member.identity);
      order.push(member);
    }
  }
  return order;
}

/**
 * The components that depend, directly or through other components, on any of the given components or identities, in dependency order,
 * where every member of a dependency cycle depends on every other member; a given component is listed only when it depends on another given one.
 */
export function dependentsOf(derived: Pick<DerivedDependencies, "declaration" | "dependencies">, components: (Component | string)[]) {
  const given = new Set(components.map((component) => typeof component === "string" ? findComponent(derived.declaration, component)?.identity ?? component : component.identity));
  const reached = reachedBy(derived);
  return dependencyOrder(derived).filter((component) => [...reached.get(component.identity)!].some((dependency) => dependency !== component.identity && given.has(dependency)));
}
