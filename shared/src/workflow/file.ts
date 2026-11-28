// The text form of a workflow: what is inside a `.workflow` file. (Reading and writing the files themselves
// is the server's job: server/src/workflowfile.ts.)
import { COMPOSITE } from "../tool/custom.ts";
import { cloneValue, type FieldDefinition } from "../tool/field.ts";
import { findTool } from "../tool/registry.ts";
import { assertValid, isObject, isRecord, isString, isUnknown } from "../validator.ts";
import { isWorkflow, type Workflow } from "./workflow.ts";

/** Saved workflows are JSON files with this extension. */
export const WORKFLOW_FILE_EXTENSION = ".workflow";

const hasGraph = isObject({ graph: isObject({ nodes: isRecord(isUnknown) }) });
const isStep = isObject({ tool: isString, params: isRecord(isUnknown) });

/**
 * Tools this build no longer has, by the tool that took their place: a step of one is read as a step of the
 * other with its settings at their defaults (the ports, which have the same ids, keep their lines). Local
 * normalization gave way to Sky matching.
 */
const RETIRED_TOOLS: Readonly<Record<string, string>> = { tool_app_localnormalization: "tool_app_skymatch" };

/**
 * A document as it was saved, with every step of a retired tool made a step of the tool that took its place
 * (`RETIRED_TOOLS`) and every setting its steps do not have yet at its default: a tool gains a
 * setting now and then, and a workflow from before is the same workflow, the new setting being as it would be
 * in a step added now. Anything that is not the shape of a workflow is returned as it is, for the validator to
 * say what is wrong with it.
 */
export function withNewSettings(data: unknown): unknown {
  if (!hasGraph(data)) return data;
  const nodes: Record<string, unknown> = {};
  for (const [id, saved] of Object.entries(data.graph.nodes)) {
    const successor = isStep(saved) && Object.hasOwn(RETIRED_TOOLS, saved.tool) ? RETIRED_TOOLS[saved.tool] : undefined;
    const node = isStep(saved) && successor !== undefined ? { ...saved, tool: successor, params: {} } : saved;
    if (!isStep(node)) nodes[id] = node;
    else if (node.tool === COMPOSITE.id) nodes[id] = { ...node, params: withNewSettings(node.params) };
    else {
      const tool = findTool(node.tool);
      const fields: Readonly<Record<string, FieldDefinition>> = tool && tool.kind !== "composite" ? tool.fields : {};
      const missing = Object.entries(fields).filter(([field]) => !Object.hasOwn(node.params, field));
      nodes[id] =
        missing.length === 0
          ? node
          : {
              ...node,
              params: {
                ...node.params,
                ...Object.fromEntries(missing.map(([field, definition]) => [field, cloneValue(definition.default)])),
              },
            };
    }
  }
  return { ...data, graph: { ...data.graph, nodes } };
}

/**
 * What was read from a `.workflow` file, or from one of its saves, as this build reads it: with every setting
 * its steps do not have yet at its default (`withNewSettings`). Anything else is returned as it is, for the
 * validator to say what is wrong with it.
 */
export function upgraded(data: unknown): unknown {
  return withNewSettings(data);
}

/** Reads the text of a `.workflow` file. Throws SyntaxError if it is not JSON, ValidationError if it is not a workflow. */
export function parseWorkflow(text: string): Workflow {
  const data: unknown = upgraded(JSON.parse(text));
  assertValid(isWorkflow, data, "workflow");
  return data;
}

/** The text of a `.workflow` file. Throws ValidationError rather than produce a file that could not be read back. */
export function serializeWorkflow(workflow: Workflow): string {
  assertValid(isWorkflow, workflow, "workflow");
  return JSON.stringify(workflow, null, 2) + "\n";
}
