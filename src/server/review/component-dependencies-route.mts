import path from "node:path";
import { treeEntries } from "../repository-intelligence/commit-source.mjs";
import type { TreeEntry } from "../repository-intelligence/commit-source.mjs";
import type { ComponentRuntime, IndexComponent, Preparation } from "../repository-intelligence/repository-unit-types.mjs";
import { importLanguage } from "../workflow/code-references.mjs";
import { deriveDependencies } from "../workflow/component-dependencies.mjs";
import type { CodeOptions } from "../workflow/component-dependencies.mjs";
import { ComponentError, readComponents } from "../workflow/components.mjs";
import { configurationAt, defaultTip } from "../workflow/settings-clone.mjs";
import type { SettingsClone } from "../workflow/settings-clone.mjs";
import { workflowConfigOf } from "../workflow/workflow-config.mjs";
import type { WorkspaceSettingsAccess } from "./workspace-settings.mjs";

// What the workspace window's Edit component dialog shows of a repository's dependencies: the dependencies a dependents' run would derive,
// read from Prism's clone at its default branch tip rather than from any checkout, so every person of the workspace sees the same ones.
// Code references are read only from component indexes of that commit that are already stored on this machine, since opening a dialog never starts a build;
// every component whose code was not read from such an index is named as unread.

/** A native runtime that can say which contents of a component it stores an index of, as the shared native runtime can. */
export type StoringRuntime = ComponentRuntime & { directory?: string; storedFingerprints(projectRoot: string, component: IndexComponent): Promise<Set<string>> };

export type DependenciesAnswer =
  | { status: 200; body: { repository: string; commit: string; components: { component: string; dependencies: { dependsOn: string; evidence: { kind: string; file: string; detail: string }[]; omitted: number }[] }[]; unreadCode: { component: string; reason: string }[]; skipped: { path: string; reason: string }[]; droppedRuntime: unknown[] } }
  | { status: 404 | 409; body: { code: string; message: string } };

const MANIFESTS = new Set(["package.json", "Cargo.toml", "go.mod"]);
const MANIFEST_MAX_BYTES = 1024 * 1024;
const CODE_MAX_BYTES = 2 * 1024 * 1024;
// Loading stored indexes needs no build, so the dialog waits at most this long for them.
const LOAD_WAIT_MS = 10000;
const NOT_READY = "No index of its code at this commit is ready on this machine.";
const excluded = (file: string) => file.split("/").slice(0, -1).some((segment) => segment === "node_modules" || segment.startsWith("."));
const regular = (entry: TreeEntry) => entry.type === "blob" && (entry.mode === "100644" || entry.mode === "100755");

// Fetches the blobs a blobless clone does not hold yet through the clone's own Git, which reaches the remote as a fetch does, so the derivation then reads them locally.
async function fetchBlobs(clone: SettingsClone, entries: TreeEntry[]) {
  const objects = [...new Set(entries.map((entry) => entry.object))];
  if (!objects.length) return;
  const fetched = await clone.git(["cat-file", "--batch-check"], { connects: true, input: objects.map((object) => `${object}\n`).join("") });
  if (!fetched.ok) throw new Error(fetched.stderr.trim() || "Git could not fetch the files from the repository's remote.");
}

// A runtime that loads only the indexes stored on this machine for each component's content and answers every other component as not ready, starting no build.
function storedOnly(runtime: StoringRuntime, stored: Map<string, Set<string>>, read: Set<string>): ComponentRuntime {
  return {
    ...(runtime.directory ? { directory: runtime.directory } : {}),
    prepare: (...args) => runtime.prepare(...args),
    search: (...args) => runtime.search(...args),
    async prepareComponents(entries, waitMs, options) {
      const fingerprints = await Promise.all(entries.map(async (entry) => (await entry.source.snapshot()).sourceFingerprint));
      const ready = entries.filter((entry, index) => stored.get(entry.component.identity)?.has(fingerprints[index]));
      const loaded = ready.length ? await runtime.prepareComponents(ready, waitMs, options) : [];
      return entries.map((entry, index): Preparation => {
        const at = ready.indexOf(entry);
        if (at >= 0) {
          if (loaded[at].status === "ready" && loaded[at].prepared) read.add(entry.component.identity);
          return loaded[at];
        }
        return { status: "degraded", preparationId: "", snapshot: fingerprints[index], diagnostics: [], component: entry.component.identity, failure: { code: "index_not_ready", message: NOT_READY } };
      });
    }
  } as ComponentRuntime;
}

/**
 * GET <base>/api/component-dependencies?repository=<name> of a workspace: { repository, commit, components, unreadCode, skipped, droppedRuntime },
 * the dependencies a dependents' run derives from Prism's clone at the repository's default branch tip, components in declaration order with the root component first,
 * each as { component, dependencies: [{ dependsOn, evidence, omitted }] }; code references come only from indexes of that commit stored on this machine,
 * and every component whose code was not read from one is listed in unreadCode as { component, reason }. An unknown repository answers 404.
 */
export async function componentDependencies({ access, repository, runtime }: { access: WorkspaceSettingsAccess; repository: string; runtime: StoringRuntime }): Promise<DependenciesAnswer> {
  const registrations = await access.registrations();
  if (!registrations.has(repository)) return { status: 404, body: { code: "repository_unknown", message: "The workspace has no repository of that name." } };
  const known = await access.state(repository);
  const clone = known.state === "on" ? await access.clone(repository) : null;
  const tip = clone ? await defaultTip(clone) : null;
  if (!clone || !tip) return { status: 409, body: { code: "repository_unreachable", message: known.message ?? `Prism keeps no clone of ${repository} with a default branch that it can read now, so it cannot show its dependencies.` } };
  try {
    const entries = await treeEntries(clone.folder, tip.tip);
    const files = await configurationAt(clone, tip.tip);
    if (files.unsafe) return { status: 409, body: { code: "config_unsafe", message: `The .prism folder or configuration file of ${repository} on ${tip.branch} is a symbolic link or not a regular file, so Prism reads no components from it.` } };
    const { config } = workflowConfigOf(files.yaml, files.markdown);
    const declaration = readComponents(config);
    const recorded = config.format === "yaml" ? config.yaml!.data.runtimeDependencies : null;
    const runtimeFiles = new Set((Array.isArray(recorded) ? recorded : []).map((item: { file?: unknown }) => typeof item?.file === "string" ? path.posix.normalize(item.file.trim().replaceAll("\\", "/")) : null));
    await fetchBlobs(clone, entries.filter((entry) => regular(entry) && (runtimeFiles.has(entry.path)
      || (MANIFESTS.has(path.posix.basename(entry.path)) && !excluded(entry.path) && entry.size <= MANIFEST_MAX_BYTES))));

    const stored = new Map<string, Set<string>>();
    for (const component of declaration.components) stored.set(component.identity, await runtime.storedFingerprints(clone.folder, component));
    const read = new Set<string>();
    let code: CodeOptions | null = null;
    if ([...stored.values()].some((fingerprints) => fingerprints.size > 0)) {
      await fetchBlobs(clone, entries.filter((entry) => regular(entry) && entry.size <= CODE_MAX_BYTES && importLanguage(entry.path) !== null && !excluded(entry.path)));
      code = { runtime: storedOnly(runtime, stored, read), waitMs: LOAD_WAIT_MS };
    }
    const derived = await deriveDependencies({ root: clone.folder, commit: tip.tip, code });
    const reasons = new Map(derived.unreadCode.map((item) => [item.component, item.reason]));
    return {
      status: 200,
      body: {
        repository,
        commit: derived.commit,
        components: derived.declaration.components.map((component) => ({
          component: component.identity,
          dependencies: derived.dependencies.filter((item) => item.component === component.identity).map(({ dependsOn, evidence, omitted }) => ({ dependsOn, evidence, omitted }))
        })),
        unreadCode: derived.declaration.components.filter((component) => !read.has(component.identity)).map((component) => ({ component: component.identity, reason: reasons.get(component.identity) ?? NOT_READY })),
        skipped: derived.skipped,
        droppedRuntime: derived.droppedRuntime
      }
    };
  } catch (error) {
    if (error instanceof ComponentError) return { status: 409, body: { code: error.code, message: error.message } };
    return { status: 409, body: { code: "dependencies_unreadable", message: `Prism cannot read the dependencies of ${repository} on ${tip.branch}: ${(error as Error).message}` } };
  }
}
