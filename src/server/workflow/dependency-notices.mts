import type { ComponentDeclaration } from "./components.mjs";

// The notice that a configuration's hand-written component dependencies are ignored, given once per tool and server process:
// a tool's first answer that reads the components names them, later answers of the same tool omit it until the ignored entries change.

export type DependencyNotice = { code: "dependencies_ignored"; file: string; components: { component: string; dependsOn: string[] }[]; message: string };

// The ignored entries each tool last named, by tool and project root; an empty text means the tool last read none.
const named = new Map<string, string>();

/**
 * The notices for a tool's answer that read a declaration of the project at root: [{ code: "dependencies_ignored", file, components, message }]
 * when the declaration ignores hand-written dependencies that this tool has not named since the server started or since they changed, else [].
 */
export function dependencyNotice(tool: string, root: string, declaration: Pick<ComponentDeclaration, "file" | "ignored"> | null | undefined): DependencyNotice[] {
  if (!declaration) return [];
  const key = `${tool}\u0000${root}`;
  const components = declaration.ignored.map((item) => ({ component: item.component, dependsOn: [...item.dependsOn] }));
  const signature = components.length ? JSON.stringify([declaration.file, components]) : "";
  const previous = named.get(key);
  named.set(key, signature);
  if (!components.length || previous === signature) return [];
  const names = components.map((item) => item.component).join(", ");
  return [{
    code: "dependencies_ignored",
    file: declaration.file,
    components,
    message: `Prism ignores the dependencies that ${declaration.file} lists for ${names}, because it works out component dependencies itself; the next save of the components removes them from ${declaration.file}.`
  }];
}
