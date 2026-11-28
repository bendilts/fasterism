// The workflow document: what a `.workflow` file holds, what the editor edits and what the server executes.
//
// It has two halves that never mix (see docs/canvas.md, "Canvas principle"):
//   graph  (graph.ts)  — the steps and the lines between their ports.
//   layout (layout.ts) — where each step sits on the canvas.
// Connecting or disconnecting a line edits only the graph, so it cannot move anything.
import type { DeepReadonly } from "../tool/field.ts";
import { isEqual, isObject, isString, refine, type ValidatedType } from "../validator.ts";
import { workflowErrors } from "./consistency.ts";
import { isGraph } from "./graph.ts";
import { isLayout } from "./layout.ts";

export const WORKFLOW_FORMAT = "fasterism/workflow";
/**
 * 2: every row of the canvas is of one height, and a step spans as many of them as `layout.spans` says. A file
 * of version 1, where a row was as tall as its tallest step, is read as one of version 2 (file.ts, `upgraded`).
 */
export const WORKFLOW_VERSION = 2;

const isWorkflowShape = isObject({
  format: isEqual(WORKFLOW_FORMAT),
  version: isEqual(WORKFLOW_VERSION),
  /** The name the user gave the workflow; may be empty. The JPEG of a JPEG step is downloaded under it unless the step has a file name of its own. */
  title: isString,
  graph: isGraph,
  layout: isLayout,
});
export type Workflow = ValidatedType<typeof isWorkflowShape>;

/**
 * A workflow that may be read but not changed. The editor only ever holds this form: a change is made by an
 * edit (edit.ts), which builds a changed copy and leaves the document it was given alone.
 */
export type ReadonlyWorkflow = DeepReadonly<Workflow>;

/**
 * A complete, consistent workflow document: the right shape, every edge between existing nodes, column
 * and row ids unique, cells only in existing columns and rows, and every node in exactly one cell.
 */
export const isWorkflow = refine(isWorkflowShape, workflowErrors);

export function emptyWorkflow(): Workflow {
  return {
    format: WORKFLOW_FORMAT,
    version: WORKFLOW_VERSION,
    title: "",
    graph: { nodes: {}, edges: {} },
    layout: { columns: [], rows: [], cells: {} },
  };
}
