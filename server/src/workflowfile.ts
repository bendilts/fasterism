// Workflow files on disk: `<name>.workflow`, the JSON text of a workflow document. Nothing gets in or out
// without passing the shared validator, so a Workflow in memory is always a complete, consistent one.
import { readFile } from "node:fs/promises";
import { ValidationError } from "@fasterism/shared/validator";
import { parseWorkflow, serializeWorkflow, WORKFLOW_FILE_EXTENSION } from "@fasterism/shared/workflow/file";
import type { Workflow } from "@fasterism/shared/workflow/workflow";
import { writeFileAtomic } from "./atomicwrite.ts";

/** A file that could not be used as a workflow. `errors` has one message per problem. */
export class WorkflowFileError extends Error {
  readonly path: string;
  readonly errors: readonly string[];
  constructor(path: string, errors: readonly string[], options?: ErrorOptions) {
    super(`${path} is not a valid workflow file:\n${errors.map((e) => `  ${e}`).join("\n")}`, options);
    this.name = "WorkflowFileError";
    this.path = path;
    this.errors = errors;
  }
}

function requireWorkflowExtension(path: string): void {
  if (!path.endsWith(WORKFLOW_FILE_EXTENSION)) {
    throw new WorkflowFileError(path, [`the file name does not end in ${WORKFLOW_FILE_EXTENSION}`]);
  }
}

/** Reads and checks a workflow file. Throws WorkflowFileError if its content is not a workflow; file-system errors pass through. */
export async function loadWorkflow(path: string): Promise<Workflow> {
  requireWorkflowExtension(path);
  const text = await readFile(path, "utf8");
  try {
    return parseWorkflow(text);
  } catch (err) {
    if (err instanceof ValidationError) throw new WorkflowFileError(path, err.errors, { cause: err });
    if (err instanceof SyntaxError) throw new WorkflowFileError(path, [`not JSON: ${err.message}`], { cause: err });
    throw err;
  }
}

/**
 * Checks and writes a workflow file, replacing any existing one. The new content is written beside the
 * target and renamed over it, so a failed save never leaves a half-written workflow behind.
 */
export async function saveWorkflow(path: string, workflow: Workflow): Promise<void> {
  requireWorkflowExtension(path);
  let text: string;
  try {
    text = serializeWorkflow(workflow);
  } catch (err) {
    if (err instanceof ValidationError) throw new WorkflowFileError(path, err.errors, { cause: err });
    throw err;
  }
  await writeFileAtomic(path, text);
}
