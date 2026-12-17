import fs from "node:fs";
import path from "node:path";
import { tools } from "./mcp-tools.mjs";

export interface ToolPropertySchema {
  type?: string | string[];
  description?: string;
  enum?: readonly unknown[];
  const?: unknown;
  default?: unknown;
  items?: ToolPropertySchema;
  properties?: Record<string, ToolPropertySchema>;
  required?: readonly string[];
  additionalProperties?: boolean | ToolPropertySchema;
  oneOf?: readonly ToolPropertySchema[];
  anyOf?: readonly ToolPropertySchema[];
  [key: string]: unknown;
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties?: Record<string, ToolPropertySchema>;
    required?: readonly string[];
    additionalProperties?: boolean;
  };
  annotations?: Record<string, unknown>;
}

export class CliUsageError extends Error {
  readonly exitCode = 2;

  constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

export type OutputFormat = "json" | "text" | "raw";

export type ParsedToolInvocation =
  | { kind: "help"; schemaOnly: boolean }
  | {
      kind: "call";
      args: Record<string, unknown>;
      format: OutputFormat;
      pretty: boolean;
      wait: boolean;
      explicitWait: boolean;
    };

export interface BatchCallItem {
  tool: ToolDefinition;
  args: Record<string, unknown>;
}

export type ParsedBatchInvocation =
  | { kind: "help" }
  | {
      kind: "batch";
      calls: BatchCallItem[];
      format: OutputFormat;
      pretty: boolean;
      wait: boolean;
      explicitWait: boolean;
      stopOnError: boolean;
    };

export const cliTools: readonly ToolDefinition[] = tools as unknown as readonly ToolDefinition[];

const TOOL_BY_NORMALIZED_NAME = new Map<string, ToolDefinition>();
for (const tool of cliTools) {
  TOOL_BY_NORMALIZED_NAME.set(tool.name.toLowerCase(), tool);
  TOOL_BY_NORMALIZED_NAME.set(toKebabCase(tool.name), tool);
  TOOL_BY_NORMALIZED_NAME.set(normalizeLookupKey(tool.name), tool);
}

const CATEGORY_ORDER = [
  "Roadmap & Initiatives",
  "Work Items & Slices",
  "Artifacts & Migrations",
  "Verification & Tests",
  "Design & Visual Review",
  "Coordination & Gates",
  "Repository Intelligence & Capacity",
  "Settings & Setup",
  "Other"
] as const;

export function toKebabCase(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/_/g, "-")
    .toLowerCase();
}

export function normalizeLookupKey(name: string): string {
  return name.trim().toLowerCase().replace(/_/g, "-");
}

export function resolveTool(name: string | undefined): ToolDefinition | undefined {
  if (!name) return undefined;
  const trimmed = name.trim();
  if (!trimmed) return undefined;
  return (
    TOOL_BY_NORMALIZED_NAME.get(trimmed.toLowerCase()) ??
    TOOL_BY_NORMALIZED_NAME.get(normalizeLookupKey(trimmed))
  );
}

export function categorizeTool(tool: ToolDefinition): (typeof CATEGORY_ORDER)[number] {
  const n = tool.name.toLowerCase();
  if (/roadmap|initiative/.test(n)) return "Roadmap & Initiatives";
  if (/artifact|migration|format_finding/.test(n)) return "Artifacts & Migrations";
  if (/verif|test/.test(n)) return "Verification & Tests";
  if (/work_item|slice|claim/.test(n)) return "Work Items & Slices";
  if (/design|review|visual/.test(n)) return "Design & Visual Review";
  if (/coordination|gate|agent|call|launch|workflow_decision|workflow_recording/.test(n)) {
    return "Coordination & Gates";
  }
  if (/repository|session|capacity|conservation/.test(n)) {
    return "Repository Intelligence & Capacity";
  }
  if (/setting|setup|skill|personal/.test(n)) return "Settings & Setup";
  return "Other";
}

function firstSentence(text: string, maxLength = 104): string {
  const compact = text.replace(/\s+/g, " ").trim();
  const match = compact.match(/^(.+?[.!?])(\s|$)/);
  const sentence = match ? match[1] : compact;
  if (sentence.length <= maxLength) return sentence;
  return `${sentence.slice(0, maxLength - 3).trimEnd()}...`;
}

export function applyDefaultProjectRoot(
  tool: ToolDefinition,
  args: Record<string, unknown>,
  cwd = process.cwd()
): Record<string, unknown> {
  if (tool.name === "get_personal_settings") {
    return args;
  }
  const properties = tool.inputSchema?.properties ?? {};
  if (
    Object.prototype.hasOwnProperty.call(properties, "projectRoot") &&
    args.projectRoot === undefined
  ) {
    return { ...args, projectRoot: path.resolve(cwd) };
  }
  return args;
}

function buildPropertyLookup(properties: Record<string, ToolPropertySchema>): Map<string, string> {
  const map = new Map<string, string>();
  for (const key of Object.keys(properties)) {
    map.set(key, key);
    map.set(key.toLowerCase(), key);
    map.set(toKebabCase(key), key);
    map.set(normalizeLookupKey(key), key);
  }
  return map;
}

function collectVariants(schema: ToolPropertySchema | undefined): ToolPropertySchema[] {
  if (!schema) return [];
  const queue: ToolPropertySchema[] = [schema];
  const seen = new Set<ToolPropertySchema>();
  const result: ToolPropertySchema[] = [];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (seen.has(current)) continue;
    seen.add(current);
    result.push(current);
    if (Array.isArray(current.oneOf)) queue.push(...current.oneOf);
    if (Array.isArray(current.anyOf)) queue.push(...current.anyOf);
  }
  return result;
}

function schemaTypes(schema: ToolPropertySchema | undefined): Set<string> {
  const types = new Set<string>();
  for (const variant of collectVariants(schema)) {
    if (typeof variant.type === "string") {
      types.add(variant.type);
    } else if (Array.isArray(variant.type)) {
      for (const t of variant.type) {
        if (typeof t === "string") types.add(t);
      }
    } else if (variant.const !== undefined) {
      types.add(typeof variant.const === "number" ? "number" : typeof variant.const);
    } else if (Array.isArray(variant.enum) && variant.enum.length > 0) {
      for (const item of variant.enum) {
        types.add(item === null ? "null" : typeof item);
      }
    }
  }
  return types;
}

function parseJsonObjectText(text: string, source: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new CliUsageError(`Invalid JSON in ${source}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new CliUsageError(`Expected a JSON object in ${source}.`);
  }
  return parsed as Record<string, unknown>;
}

function readJsonInputSource(spec: string, cwd: string, stdinText?: string): string {
  if (spec === "-") {
    if (stdinText === undefined) {
      throw new CliUsageError("Cannot read --input - because stdin is empty or unavailable.");
    }
    return stdinText;
  }
  const filePath = path.resolve(cwd, spec);
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch (error) {
    throw new CliUsageError(
      `Cannot read input file "${spec}": ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

function coerceScalarOrStructured(
  raw: string,
  flagName: string,
  schema: ToolPropertySchema | undefined
): unknown {
  const types = schemaTypes(schema);

  if (raw === "null" && types.has("null")) {
    return null;
  }

  if (types.size === 1 && types.has("boolean")) {
    const lower = raw.toLowerCase();
    if (lower === "true" || lower === "1" || lower === "yes") return true;
    if (lower === "false" || lower === "0" || lower === "no") return false;
    throw new CliUsageError(`Flag ${flagName} expects a boolean (true or false), got "${raw}".`);
  }

  if ((types.has("integer") || types.has("number")) && !types.has("string") && !types.has("object") && !types.has("array")) {
    const num = Number(raw);
    if (!Number.isFinite(num) || raw.trim() === "") {
      throw new CliUsageError(`Flag ${flagName} expects a number, got "${raw}".`);
    }
    if (types.has("integer") && !types.has("number") && !Number.isInteger(num)) {
      throw new CliUsageError(`Flag ${flagName} expects an integer, got "${raw}".`);
    }
    return num;
  }

  const trimmed = raw.trim();

  if (types.has("object") && !types.has("string")) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed === null && types.has("null")) return null;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new CliUsageError(`Flag ${flagName} expects a JSON object.`);
      }
      return parsed;
    } catch (error) {
      if (error instanceof CliUsageError) throw error;
      throw new CliUsageError(
        `Flag ${flagName} expects a valid JSON object: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  if ((types.has("object") || types.has("array")) && (trimmed.startsWith("{") || trimmed.startsWith("["))) {
    try {
      return JSON.parse(raw);
    } catch (error) {
      if (!types.has("string")) {
        throw new CliUsageError(
          `Flag ${flagName} expects valid JSON: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
  }

  if (types.has("boolean") && (raw.toLowerCase() === "true" || raw.toLowerCase() === "false")) {
    return raw.toLowerCase() === "true";
  }

  if ((types.has("integer") || types.has("number")) && /^-?\d+(\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num) && (types.has("number") || Number.isInteger(num))) {
      return num;
    }
  }

  return raw;
}

function resolveNestedSchema(
  rootProps: Record<string, ToolPropertySchema>,
  dottedPath: string
): { pathParts: string[]; leafSchema: ToolPropertySchema | undefined } {
  const segments = dottedPath.split(".");
  if (segments.length === 0) return { pathParts: [], leafSchema: undefined };

  const rootLookup = buildPropertyLookup(rootProps);
  const firstResolved =
    rootLookup.get(segments[0]) ??
    rootLookup.get(segments[0].toLowerCase()) ??
    rootLookup.get(normalizeLookupKey(segments[0]));
  if (!firstResolved) return { pathParts: [], leafSchema: undefined };

  const resolvedParts = [firstResolved];
  let currentSchema: ToolPropertySchema | undefined = rootProps[firstResolved];

  for (let i = 1; i < segments.length; i++) {
    const seg = segments[i];
    let matchedKey: string | undefined;
    let nextSchema: ToolPropertySchema | undefined;

    for (const variant of collectVariants(currentSchema)) {
      if (variant.properties) {
        const subLookup = buildPropertyLookup(variant.properties);
        const found =
          subLookup.get(seg) ??
          subLookup.get(seg.toLowerCase()) ??
          subLookup.get(normalizeLookupKey(seg));
        if (found) {
          matchedKey = found;
          nextSchema = variant.properties[found];
          break;
        }
      }
    }

    if (matchedKey) {
      resolvedParts.push(matchedKey);
      currentSchema = nextSchema;
    } else {
      const canHaveDynamicProps = collectVariants(currentSchema).some(
        (v) => v.type === "object" && v.additionalProperties !== false
      );
      if (!canHaveDynamicProps) {
        return { pathParts: [], leafSchema: undefined };
      }
      resolvedParts.push(seg);
      currentSchema = undefined;
    }
  }

  return { pathParts: resolvedParts, leafSchema: currentSchema };
}

function setNestedValue(target: Record<string, unknown>, pathParts: string[], value: unknown) {
  let cursor: Record<string, unknown> = target;
  for (let i = 0; i < pathParts.length - 1; i++) {
    const key = pathParts[i];
    const existing = cursor[key];
    if (!existing || typeof existing !== "object" || Array.isArray(existing)) {
      cursor[key] = {};
    }
    cursor = cursor[key] as Record<string, unknown>;
  }
  cursor[pathParts[pathParts.length - 1]] = value;
}

function getNestedValue(target: Record<string, unknown>, pathParts: string[]): unknown {
  let cursor: unknown = target;
  for (const key of pathParts) {
    if (!cursor || typeof cursor !== "object" || Array.isArray(cursor)) return undefined;
    cursor = (cursor as Record<string, unknown>)[key];
  }
  return cursor;
}

function assignFlagValue(
  target: Record<string, unknown>,
  pathParts: string[],
  leafSchema: ToolPropertySchema | undefined,
  flagName: string,
  hasInlineValue: boolean,
  inlineValue: string | undefined,
  argv: string[],
  index: number,
  seenArrays: Set<string>
): number {
  const types = schemaTypes(leafSchema);
  const keyPath = pathParts.join(".");

  if (types.size === 1 && types.has("boolean")) {
    let boolValue = true;
    let consumedNext = 0;
    if (hasInlineValue) {
      boolValue = coerceScalarOrStructured(inlineValue ?? "", flagName, leafSchema) as boolean;
    } else if (index + 1 < argv.length) {
      const nextLower = argv[index + 1].toLowerCase();
      if (nextLower === "true" || nextLower === "false") {
        boolValue = nextLower === "true";
        consumedNext = 1;
      }
    }
    setNestedValue(target, pathParts, boolValue);
    return consumedNext;
  }

  let rawValue: string;
  let consumedNext = 0;
  if (hasInlineValue) {
    rawValue = inlineValue ?? "";
  } else {
    if (index + 1 >= argv.length) {
      throw new CliUsageError(`Flag ${flagName} requires a value.`);
    }
    rawValue = argv[index + 1];
    consumedNext = 1;
  }

  if (types.has("array") && !types.has("object") && !types.has("string")) {
    const trimmed = rawValue.trim();
    const arraySchema = collectVariants(leafSchema).find((v) => v.type === "array" || v.items);
    const itemSchema = arraySchema?.items;
    let itemsToAdd: unknown[];
    if (trimmed.startsWith("[")) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawValue);
      } catch (error) {
        throw new CliUsageError(
          `Flag ${flagName} expects a valid JSON array: ${error instanceof Error ? error.message : String(error)}`
        );
      }
      if (!Array.isArray(parsed)) {
        throw new CliUsageError(`Flag ${flagName} expects a JSON array.`);
      }
      setNestedValue(target, pathParts, parsed);
      seenArrays.add(keyPath);
      return consumedNext;
    }
    itemsToAdd = [coerceScalarOrStructured(rawValue, flagName, itemSchema)];
    const existing = seenArrays.has(keyPath) ? getNestedValue(target, pathParts) : undefined;
    const nextArray = Array.isArray(existing) ? [...existing, ...itemsToAdd] : itemsToAdd;
    setNestedValue(target, pathParts, nextArray);
    seenArrays.add(keyPath);
    return consumedNext;
  }

  if (types.has("array")) {
    const trimmed = rawValue.trim();
    if (trimmed.startsWith("[")) {
      const parsed = coerceScalarOrStructured(rawValue, flagName, leafSchema);
      setNestedValue(target, pathParts, parsed);
      seenArrays.add(keyPath);
      return consumedNext;
    }
    const arraySchema = collectVariants(leafSchema).find((v) => v.type === "array" || v.items);
    const itemSchema = arraySchema?.items;
    const item = coerceScalarOrStructured(rawValue, flagName, itemSchema);
    const existing = seenArrays.has(keyPath) ? getNestedValue(target, pathParts) : undefined;
    const nextArray = Array.isArray(existing) ? [...existing, item] : [item];
    setNestedValue(target, pathParts, nextArray);
    seenArrays.add(keyPath);
    return consumedNext;
  }

  const coerced = coerceScalarOrStructured(rawValue, flagName, leafSchema);
  setNestedValue(target, pathParts, coerced);
  return consumedNext;
}

export function parseToolInvocation(
  tool: ToolDefinition,
  argv: string[],
  options: { stdinText?: string; cwd?: string } = {}
): ParsedToolInvocation {
  if (argv.includes("-h") || argv.includes("--help")) {
    return { kind: "help", schemaOnly: argv.includes("--schema") };
  }
  const cwd = options.cwd ?? process.cwd();
  const properties = tool.inputSchema?.properties ?? {};
  const propLookup = buildPropertyLookup(properties);
  const hasSchemaProp = (name: string) => propLookup.has(normalizeLookupKey(name));

  let showHelp = false;
  let schemaOnly = false;
  let format: OutputFormat = "json";
  let pretty = false;
  let wait = true;
  let explicitWait = false;
  let noProjectRoot = false;
  let consumedStdinAsInput = false;

  const inputFiles: string[] = [];
  const jsonStrings: string[] = [];
  const flagEntries: Array<{
    rawFlag: string;
    hasInlineValue: boolean;
    inlineValue?: string;
    negated: boolean;
    index: number;
  }> = [];

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "-h" || token === "--help") {
      showHelp = true;
      continue;
    }
    if (token === "--schema" && (!hasSchemaProp("schema") || argv.length === 1)) {
      schemaOnly = true;
      continue;
    }
    if (token === "--output-json") {
      format = "json";
      continue;
    }
    if (token === "--output-text" || (token === "--text" && !hasSchemaProp("text"))) {
      format = "text";
      continue;
    }
    if (token === "--output-raw" || (token === "--raw" && !hasSchemaProp("raw"))) {
      format = "raw";
      continue;
    }
    if (token === "--pretty" && !hasSchemaProp("pretty")) {
      pretty = true;
      continue;
    }
    if (token === "--compact") {
      pretty = false;
      continue;
    }
    if (token === "--no-project-root") {
      noProjectRoot = true;
      continue;
    }
    if (token === "--wait" && !hasSchemaProp("wait")) {
      wait = true;
      explicitWait = true;
      continue;
    }
    if (token.startsWith("--wait=") && !hasSchemaProp("wait")) {
      const val = token.slice("--wait=".length).toLowerCase();
      if (val !== "true" && val !== "false") {
        throw new CliUsageError(`Flag --wait expects true or false, got "${val}".`);
      }
      wait = val === "true";
      explicitWait = true;
      continue;
    }
    if (token === "--no-wait" && !hasSchemaProp("wait")) {
      wait = false;
      explicitWait = true;
      continue;
    }

    if (token === "--input-json" || (token === "--json" && !hasSchemaProp("json"))) {
      if (i + 1 >= argv.length) {
        throw new CliUsageError(`Flag ${token} requires a JSON object string.`);
      }
      jsonStrings.push(argv[++i]);
      continue;
    }
    if (token.startsWith("--input-json=") || (token.startsWith("--json=") && !hasSchemaProp("json"))) {
      const eq = token.indexOf("=");
      jsonStrings.push(token.slice(eq + 1));
      continue;
    }

    if (token === "--input-file" || (token === "--input" && !hasSchemaProp("input"))) {
      if (i + 1 >= argv.length) {
        throw new CliUsageError(`Flag ${token} requires a file path (or - for stdin).`);
      }
      const spec = argv[++i];
      if (spec === "-") consumedStdinAsInput = true;
      inputFiles.push(spec);
      continue;
    }
    if (token.startsWith("--input-file=") || (token.startsWith("--input=") && !hasSchemaProp("input"))) {
      const eq = token.indexOf("=");
      const spec = token.slice(eq + 1);
      if (spec === "-") consumedStdinAsInput = true;
      inputFiles.push(spec);
      continue;
    }

    if (!token.startsWith("-")) {
      throw new CliUsageError(
        `Unexpected positional argument "${token}" for "${tool.name}". Pass parameters as --flags or via --json / stdin.`
      );
    }
    if (!token.startsWith("--")) {
      throw new CliUsageError(`Unknown option "${token}" for "${tool.name}". Run "prism help ${tool.name}".`);
    }

    const eqIndex = token.indexOf("=");
    const rawFlagName = eqIndex >= 0 ? token.slice(2, eqIndex) : token.slice(2);
    const hasInlineValue = eqIndex >= 0;
    const inlineValue = eqIndex >= 0 ? token.slice(eqIndex + 1) : undefined;

    if (rawFlagName.startsWith("no-") && !hasInlineValue && !propLookup.has(normalizeLookupKey(rawFlagName))) {
      const baseFlag = rawFlagName.slice(3);
      flagEntries.push({
        rawFlag: baseFlag,
        hasInlineValue: true,
        inlineValue: "false",
        negated: true,
        index: i
      });
      continue;
    }

    const { pathParts, leafSchema } = resolveNestedSchema(properties, rawFlagName);
    if (pathParts.length === 0) {
      throw new CliUsageError(`Unknown flag "--${rawFlagName}" for "${tool.name}". Run "prism help ${tool.name}".`);
    }

    const leafTypes = schemaTypes(leafSchema);
    const willConsumeNext =
      !hasInlineValue &&
      !(
        leafTypes.size === 1 &&
        leafTypes.has("boolean") &&
        !(i + 1 < argv.length && ["true", "false"].includes(argv[i + 1].toLowerCase()))
      );

    flagEntries.push({
      rawFlag: rawFlagName,
      hasInlineValue,
      inlineValue,
      negated: false,
      index: i
    });
    if (willConsumeNext && i + 1 < argv.length) {
      i += 1;
    }
  }

  if (showHelp || schemaOnly) {
    return { kind: "help", schemaOnly };
  }

  const args: Record<string, unknown> = {};
  if (!consumedStdinAsInput && options.stdinText && options.stdinText.trim().length > 0) {
    Object.assign(args, parseJsonObjectText(options.stdinText, "stdin"));
  }
  for (const fileSpec of inputFiles) {
    const content = readJsonInputSource(fileSpec, cwd, options.stdinText);
    Object.assign(args, parseJsonObjectText(content, `--input ${fileSpec}`));
  }
  for (const jsonText of jsonStrings) {
    Object.assign(args, parseJsonObjectText(jsonText, "--json"));
  }

  const seenArrays = new Set<string>();
  for (const entry of flagEntries) {
    const { pathParts, leafSchema } = resolveNestedSchema(properties, entry.rawFlag);
    if (pathParts.length === 0) {
      throw new CliUsageError(`Unknown flag "--${entry.rawFlag}" for "${tool.name}". Run "prism help ${tool.name}".`);
    }
    if (entry.negated) {
      const types = schemaTypes(leafSchema);
      if (!types.has("boolean")) {
        throw new CliUsageError(`Flag --no-${entry.rawFlag} only applies to boolean fields.`);
      }
      setNestedValue(args, pathParts, false);
      continue;
    }
    assignFlagValue(
      args,
      pathParts,
      leafSchema,
      `--${entry.rawFlag}`,
      entry.hasInlineValue,
      entry.inlineValue,
      argv,
      entry.index,
      seenArrays
    );
  }

  const finalArgs = noProjectRoot ? args : applyDefaultProjectRoot(tool, args, cwd);
  if (noProjectRoot) {
    delete finalArgs.projectRoot;
  }

  const required = tool.inputSchema?.required ?? [];
  const missing = required.filter((field) => finalArgs[field] === undefined);
  if (missing.length > 0) {
    const formatted = missing.map((m) => `--${toKebabCase(m)} (${m})`).join(", ");
    throw new CliUsageError(
      `Missing required parameter(s) for "${tool.name}": ${formatted}. Run "prism help ${tool.name}".`
    );
  }

  return {
    kind: "call",
    args: finalArgs,
    format,
    pretty,
    wait,
    explicitWait
  };
}

export function hasMissingRequiredArgs(
  tool: ToolDefinition,
  argv: string[],
  cwd = process.cwd()
): boolean {
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if ((token === "--input" || token === "--input-file") && argv[i + 1] === "-") return true;
    if (token === "--input=-" || token === "--input-file=-") return true;
  }
  try {
    parseToolInvocation(tool, argv, { cwd });
    return false;
  } catch (error) {
    return error instanceof CliUsageError && error.message.startsWith("Missing required parameter(s)");
  }
}

export function parseBatchInvocation(
  argv: string[],
  options: { stdinText?: string; cwd?: string } = {}
): ParsedBatchInvocation {
  if (argv.includes("-h") || argv.includes("--help")) {
    return { kind: "help" };
  }
  const cwd = options.cwd ?? process.cwd();
  let showHelp = false;
  let format: OutputFormat = "json";
  let pretty = false;
  let wait = true;
  let explicitWait = false;
  let stopOnError = false;
  let consumedStdin = false;
  let jsonSource: { label: string; text: string } | undefined;

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "-h" || token === "--help") {
      showHelp = true;
      continue;
    }
    if (token === "--output-json") {
      format = "json";
      continue;
    }
    if (token === "--text" || token === "--output-text") {
      format = "text";
      continue;
    }
    if (token === "--raw" || token === "--output-raw") {
      format = "raw";
      continue;
    }
    if (token === "--pretty") {
      pretty = true;
      continue;
    }
    if (token === "--compact") {
      pretty = false;
      continue;
    }
    if (token === "--stop-on-error" || token === "--fail-fast") {
      stopOnError = true;
      continue;
    }
    if (token === "--continue-on-error") {
      stopOnError = false;
      continue;
    }
    if (token === "--wait") {
      wait = true;
      explicitWait = true;
      continue;
    }
    if (token === "--no-wait") {
      wait = false;
      explicitWait = true;
      continue;
    }
    if (token === "--json" || token === "--input-json") {
      if (i + 1 >= argv.length) throw new CliUsageError(`Flag ${token} requires a JSON value.`);
      jsonSource = { label: "--json", text: argv[++i] };
      continue;
    }
    if (token.startsWith("--json=") || token.startsWith("--input-json=")) {
      const eq = token.indexOf("=");
      jsonSource = { label: "--json", text: token.slice(eq + 1) };
      continue;
    }
    if (token === "--input" || token === "--input-file") {
      if (i + 1 >= argv.length) throw new CliUsageError(`Flag ${token} requires a file path.`);
      const spec = argv[++i];
      if (spec === "-") consumedStdin = true;
      jsonSource = { label: `--input ${spec}`, text: readJsonInputSource(spec, cwd, options.stdinText) };
      continue;
    }
    if (token.startsWith("--input=") || token.startsWith("--input-file=")) {
      const eq = token.indexOf("=");
      const spec = token.slice(eq + 1);
      if (spec === "-") consumedStdin = true;
      jsonSource = { label: `--input ${spec}`, text: readJsonInputSource(spec, cwd, options.stdinText) };
      continue;
    }
    throw new CliUsageError(`Unknown option "${token}" for "prism batch". Run "prism batch --help".`);
  }

  if (showHelp) {
    return { kind: "help" };
  }

  if (!jsonSource && !consumedStdin && options.stdinText && options.stdinText.trim().length > 0) {
    jsonSource = { label: "stdin", text: options.stdinText };
  }

  if (!jsonSource) {
    throw new CliUsageError(
      'Missing batch input. Pass a JSON array via stdin, "--input <file>", or "--json \'[...]\'".'
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonSource.text);
  } catch (error) {
    throw new CliUsageError(
      `Invalid JSON in ${jsonSource.label}: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  let rawCalls: unknown[];
  if (Array.isArray(parsed)) {
    rawCalls = parsed;
  } else if (parsed && typeof parsed === "object" && Array.isArray((parsed as Record<string, unknown>).calls)) {
    const obj = parsed as Record<string, unknown>;
    rawCalls = obj.calls as unknown[];
    if (typeof obj.stopOnError === "boolean") stopOnError = obj.stopOnError;
  } else {
    throw new CliUsageError('Batch input must be a JSON array of { "tool": "...", "args": { ... } } objects (or { "calls": [...] }).');
  }

  const calls: BatchCallItem[] = rawCalls.map((entry, idx) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new CliUsageError(`Batch entry #${idx} must be a JSON object.`);
    }
    const obj = entry as Record<string, unknown>;
    const toolName =
      typeof obj.tool === "string"
        ? obj.tool
        : typeof obj.name === "string"
          ? obj.name
          : undefined;
    const tool = resolveTool(toolName);
    if (!tool) {
      throw new CliUsageError(`Batch entry #${idx} references unknown tool "${String(toolName ?? "")}".`);
    }
    const rawArgs = obj.args ?? obj.arguments ?? obj.params ?? {};
    if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) {
      throw new CliUsageError(`Batch entry #${idx} ("${tool.name}") args must be a JSON object.`);
    }
    const args = applyDefaultProjectRoot(tool, { ...(rawArgs as Record<string, unknown>) }, cwd);
    return { tool, args };
  });

  return {
    kind: "batch",
    calls,
    format,
    pretty,
    wait,
    explicitWait,
    stopOnError
  };
}

export function formatToolCatalog(filter?: string): string {
  const query = filter?.trim().toLowerCase() ?? "";
  const grouped = new Map<(typeof CATEGORY_ORDER)[number], ToolDefinition[]>();
  for (const cat of CATEGORY_ORDER) grouped.set(cat, []);

  let count = 0;
  for (const tool of cliTools) {
    const category = categorizeTool(tool);
    if (query) {
      const hay = `${tool.name} ${toKebabCase(tool.name)} ${category} ${tool.description}`.toLowerCase();
      if (!hay.includes(query)) continue;
    }
    grouped.get(category)!.push(tool);
    count += 1;
  }

  const lines: string[] = [];
  lines.push(`Prism CLI (${count} tool${count === 1 ? "" : "s"}${query ? ` matching "${filter}"` : ""})`);
  lines.push("Invoke any tool with: prism <tool> [--flags] [--json '<object>'] [--input <file>]");
  lines.push("Both snake_case and kebab-case names work (e.g. read_roadmap or read-roadmap).");
  lines.push("Run multiple calls in a bash script or pipe JSON array to: prism batch");
  lines.push("Inspect parameters and examples for any tool with: prism help <tool> [--schema]");
  lines.push("");

  for (const category of CATEGORY_ORDER) {
    const items = grouped.get(category)!;
    if (items.length === 0) continue;
    lines.push(`${category}:`);
    for (const tool of items) {
      const required = (tool.inputSchema?.required ?? []).filter((r) => r !== "projectRoot");
      const reqNote = required.length > 0 ? ` [required: ${required.join(", ")}]` : "";
      lines.push(`  ${tool.name} — ${firstSentence(tool.description)}${reqNote}`);
    }
    lines.push("");
  }

  if (count === 0) {
    lines.push(`No tools matched "${filter}". Run "prism tools" to list all tools.`);
    lines.push("");
  }

  lines.push("Utility commands:");
  lines.push("  prism review [artifact-path]   Open the Prism review browser");
  lines.push("  prism review --workspaces      Open the workspaces list");
  lines.push("  prism restart-server           Restart the personal Prism server cleanly");
  lines.push("  prism batch                    Execute a JSON array of tool calls in sequence");
  lines.push("  prism help <tool> [--schema]   Show parameters or raw JSON schema for a tool");
  return `${lines.join("\n")}\n`;
}

function describeType(schema: ToolPropertySchema | undefined): string {
  if (!schema) return "any";
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (Array.isArray(schema.enum)) return `enum(${schema.enum.map((v) => JSON.stringify(v)).join(" | ")})`;
  if (typeof schema.type === "string") {
    if (schema.type === "array" && schema.items) {
      return `array<${describeType(schema.items)}>`;
    }
    return schema.type;
  }
  if (Array.isArray(schema.type)) return schema.type.join(" | ");
  if (Array.isArray(schema.oneOf)) return schema.oneOf.map(describeType).join(" | ");
  if (Array.isArray(schema.anyOf)) return schema.anyOf.map(describeType).join(" | ");
  return "any";
}

export function formatToolHelp(tool: ToolDefinition, options: { schemaOnly?: boolean } = {}): string {
  if (options.schemaOnly) {
    return `${JSON.stringify(
      {
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: tool.annotations
      },
      null,
      2
    )}\n`;
  }

  const props = tool.inputSchema?.properties ?? {};
  const requiredSet = new Set(tool.inputSchema?.required ?? []);
  const lines: string[] = [];
  lines.push(`${tool.name} (alias: ${toKebabCase(tool.name)})`);
  lines.push("");
  lines.push(tool.description);
  lines.push("");
  lines.push(`Usage: prism ${tool.name} [--<param> <value>] [--json '<object>'] [--input <file|-]`);
  lines.push("");
  lines.push("Parameters:");

  const entries = Object.entries(props);
  if (entries.length === 0) {
    lines.push("  (none)");
  } else {
    for (const [name, propSchema] of entries) {
      const kebab = toKebabCase(name);
      const flag = kebab === name ? `--${name}` : `--${kebab} / --${name}`;
      const isReq = requiredSet.has(name);
      const autoProjectRoot = name === "projectRoot" && tool.name !== "get_personal_settings";
      const reqTag = autoProjectRoot
        ? "defaults to cwd unless --no-project-root"
        : isReq
          ? "required"
          : "optional";
      const defTag = propSchema.default !== undefined ? `, default=${JSON.stringify(propSchema.default)}` : "";
      lines.push(`  ${flag} <${describeType(propSchema)}> (${reqTag}${defTag})`);
      if (propSchema.description) {
        lines.push(`    ${propSchema.description}`);
      }
      const subProps = collectVariants(propSchema).find((v) => v.properties)?.properties;
      if (subProps) {
        const subKeys = Object.keys(subProps);
        lines.push(`    Nested fields (pass JSON object or --${kebab}.<field>): ${subKeys.join(", ")}`);
      }
    }
  }

  lines.push("");
  lines.push("CLI options:");
  lines.push("  --json, --input-json <json>   Base JSON object arguments (merged with flags)");
  lines.push("  --input, --input-file <path>  Read JSON object arguments from file (use - for stdin)");
  lines.push("  --pretty                      Pretty-print JSON output");
  lines.push("  --text                        Print text blocks directly instead of JSON wrapper");
  lines.push("  --raw                         Print full raw MCP tool result");
  lines.push("  --schema                      Print this tool's JSON Schema");
  lines.push("  --wait / --no-wait            Wait (or fail immediately) when personal server is restarting");
  lines.push("  --no-project-root             Do not auto-fill projectRoot from current working directory");
  return `${lines.join("\n")}\n`;
}

export function formatBatchHelp(): string {
  return [
    "Usage: prism batch [--input <file|->] [--json '<array-or-object>'] [--stop-on-error] [--pretty] [--text] [--raw]",
    "",
    "Executes multiple Prism tool calls sequentially within one CLI invocation.",
    "Pass a JSON array (or { \"calls\": [...], \"stopOnError\": false }) via stdin, --input, or --json.",
    "",
    "Each item accepts:",
    '  { "tool": "<tool_name>", "args": { ... } }',
    "",
    "projectRoot is automatically filled from cwd when omitted (except get_personal_settings).",
    "Exits with 0 if every call succeeds, 1 if any call returns an error or refusal, 2 on invalid input.",
    ""
  ].join("\n");
}
