// Every tool there is, all of them written by hand and compiled in: the steps that are Siril commands
// (siril.ts), what else the app does (custom.ts), and the composite.
import { defineValidator } from "../validator.ts";
import { COMPOSITE, CUSTOM_TOOLS } from "./custom.ts";
import { SIRIL_TOOLS } from "./siril.ts";

/** The tools whose steps hold settings described by fields. */
export type FieldTool = (typeof CUSTOM_TOOLS)[number] | (typeof SIRIL_TOOLS)[number];
export type Tool = FieldTool | typeof COMPOSITE;
export type ToolId = Tool["id"];

const FIELD_TOOLS: readonly FieldTool[] = [...CUSTOM_TOOLS, ...SIRIL_TOOLS];
const TOOLS: readonly Tool[] = [...FIELD_TOOLS, COMPOSITE];
const BY_ID: ReadonlyMap<string, Tool> = (() => {
  const byId = new Map<string, Tool>();
  for (const tool of TOOLS) {
    if (byId.has(tool.id)) throw new Error(`${tool.id} is there more than once`);
    byId.set(tool.id, tool);
  }
  return byId;
})();

/** The tools that are Siril commands on an image. */
export function sirilTools(): readonly (typeof SIRIL_TOOLS)[number][] {
  return SIRIL_TOOLS;
}

/** The tools whose steps hold settings described by fields. */
export function fieldTools(): readonly FieldTool[] {
  return FIELD_TOOLS;
}

/** Every tool. */
export function allTools(): readonly Tool[] {
  return TOOLS;
}

/** What `make` works out, worked out once and kept: for what is costly to work out from the tools, or wanted again and again as the same object. */
export function withTools<T>(make: () => T): () => T {
  let made: { readonly value: T } | undefined;
  return () => {
    made ??= { value: make() };
    return made.value;
  };
}

/** The tool with this id, if there is one. */
export function findTool(id: string): Tool | undefined {
  return BY_ID.get(id);
}

/** The definition of a tool, typed by its id: `toolById("tool_app_files").fields.glob`. */
export function toolById<Id extends ToolId>(id: Id): Extract<Tool, { id: Id }> {
  const tool = BY_ID.get(id);
  if (!tool) throw new Error(`no such tool: ${id}`);
  // Sound: ids are unique (BY_ID), so the tool found under `id` is the member of the union with that id.
  return tool as Extract<Tool, { id: Id }>;
}

export const isToolId = defineValidator(
  (value): value is ToolId => typeof value === "string" && BY_ID.has(value),
  (value, path) =>
    typeof value === "string"
      ? `${path} is not a tool there is (got ${JSON.stringify(value)})`
      : `${path} is not a string (got ${value === null ? "null" : typeof value})`,
);
