// Sharing a workflow without its frames (docs/sharing.md): which of its steps are shared as they were run, and
// what an editor may do to such steps afterwards.
//
// The frames a workflow starts from are tens of gigabytes, and nobody who is shown how an image was made needs
// them: what they need is the masters, one image for each filter, and everything that was done to those. So a
// shared workflow is cut after its Stack steps. Every step up to and including a Stack, and every Files step
// (which reads a folder of the machine it was made on), is shared as it was run: with its settings, its status
// line, what it measured and its pictures, and never run again (`ImportedStep`, workflow/imported.ts). The
// steps after those are shared as steps like any other, and the files they read from the others (the masters)
// travel with the workflow.
import { FILES, STACK } from "../tool/custom.ts";
import { fingerprints } from "./fingerprint.ts";
import { flatten, type FlatSource, type FlatStep } from "./plan.ts";
import { COMPOSITE } from "../tool/custom.ts";
import type { ReadonlyGraph } from "../workflow/graph.ts";
import type { ImportedFile, ImportedStep } from "../workflow/imported.ts";
import type { StepRecord } from "../generation.ts";
import { cloneValue, type DeepReadonly, type FieldDefinition } from "../tool/field.ts";
import { findTool } from "../tool/registry.ts";
import type { ReadonlyWorkflow } from "../workflow/workflow.ts";

export interface SharedCut {
  /** The steps shared as they were run, by id: every Stack and Files step and all that is upstream of one. */
  readonly kept: ReadonlySet<string>;
  /** The outputs of those that a step after them reads, each once: their files travel with the workflow. */
  readonly carried: readonly FlatSource[];
}

/** Where a workflow is cut to be shared. `steps` is `flatten(workflow)`. */
export function sharedCut(steps: ReadonlyMap<string, FlatStep>): SharedCut {
  const kept = new Set<string>();
  const keep = (id: string): void => {
    if (kept.has(id)) return;
    const step = steps.get(id);
    if (!step) return;
    kept.add(id);
    for (const sources of Object.values(step.inputs)) for (const source of sources) keep(source.step);
  };
  for (const step of steps.values()) {
    // (a step that came with a shared workflow has nothing to be run from here either: it stays as it came)
    if (step.tool.id === STACK.id || step.tool.id === FILES.id || step.node.imported !== undefined) keep(step.id);
  }
  const carried = new Map<string, FlatSource>();
  for (const step of steps.values()) {
    if (kept.has(step.id)) continue;
    for (const sources of Object.values(step.inputs)) {
      for (const source of sources) if (kept.has(source.step)) carried.set(`${source.step}:${source.port}`, source);
    }
  }
  return { kept, carried: [...carried.values()] };
}

/**
 * What the steps of a workflow that came with a shared one are, each as one text, with how many there are of
 * each: a step is the same for as long as it and everything upstream of it are (its fingerprint, the lines that
 * leave it not counted: what reads a shared step is anybody's to change).
 */
function importedSteps(workflow: ReadonlyWorkflow): ReadonlyMap<string, number> {
  // (a document is never changed, only replaced: what was worked out of one holds for as long as it is there)
  let counted = remembered.get(workflow);
  if (!counted) remembered.set(workflow, (counted = countImported(workflow)));
  return counted;
}

const remembered = new WeakMap<ReadonlyWorkflow, ReadonlyMap<string, number>>();

function countImported(workflow: ReadonlyWorkflow): Map<string, number> {
  const steps = flatten(workflow);
  if (![...steps.values()].some((step) => step.node.imported !== undefined)) return new Map();
  const prints = fingerprints(new Map([...steps].map(([id, step]) => [id, { ...step, read: [] }])));
  const counted = new Map<string, number>();
  for (const [id, step] of steps) {
    if (step.node.imported === undefined) continue;
    const print = prints.get(id) ?? "";
    counted.set(print, (counted.get(print) ?? 0) + 1);
  }
  return counted;
}

/**
 * Whether a change of a workflow leaves the steps that came with a shared one as they are: none of them
 * removed, given other settings or other lines into it, nor anything upstream of one. Renaming and moving them,
 * putting them into a composite and taking them out, and copies of them are all right. A workflow without such
 * steps may be changed in any way.
 */
export function keepsImported(before: ReadonlyWorkflow, after: ReadonlyWorkflow): boolean {
  const were = importedSteps(before);
  if (were.size === 0) return true;
  const are = importedSteps(after);
  for (const [print, count] of were) if ((are.get(print) ?? 0) < count) return false;
  return true;
}

/** What the last attempt at a step that came with a shared workflow is taken to be: what it says of its run where it was made. */
export function importedRecord(imported: DeepReadonly<ImportedStep>): StepRecord {
  // sound: a copy of what the document holds, as the record of an attempt
  const copy = cloneValue(imported) as ImportedStep;
  return {
    status: copy.status === "skipped" ? "skipped" : "cached",
    message: copy.message,
    at: 0,
    counts: copy.counts,
    ...(copy.images === undefined ? {} : { images: copy.images, stretched: copy.stretched ?? [] }),
    ...(copy.results === undefined ? {} : { results: copy.results }),
  };
}

function marked(graph: ReadonlyGraph, prefix: string, imported: ReadonlyMap<string, ImportedStep>): ReadonlyGraph {
  const nodes = Object.fromEntries(
    Object.entries(graph.nodes).map(([id, node]) => {
      const path = `${prefix}${id}`;
      if (node.tool === COMPOSITE.id)
        return [id, { ...node, params: { ...node.params, graph: marked(node.params.graph, `${path}/`, imported) } }];
      const carried = imported.get(path);
      return [id, carried === undefined ? node : { ...node, imported: carried }];
    }),
  );
  // sound: the same nodes under the same ids, some with what they carry
  return { ...graph, nodes } as ReadonlyGraph;
}

/** The workflow with what each of these steps (by the id of the flat step) carries of its run: the workflow as it is shared. */
export function withImported(workflow: ReadonlyWorkflow, imported: ReadonlyMap<string, ImportedStep>): ReadonlyWorkflow {
  return { ...workflow, graph: marked(workflow.graph, "", imported) };
}

function withoutFoldersIn(graph: ReadonlyGraph): ReadonlyGraph {
  const nodes = Object.fromEntries(
    Object.entries(graph.nodes).map(([id, node]) => {
      if (node.tool === COMPOSITE.id) return [id, { ...node, params: { ...node.params, graph: withoutFoldersIn(node.params.graph) } }];
      const tool = findTool(node.tool);
      const fields: Readonly<Record<string, FieldDefinition>> = tool && tool.kind !== "composite" ? tool.fields : {};
      const params: Readonly<Record<string, unknown>> = node.params;
      const named = Object.entries(fields).filter(
        ([field, definition]) => definition.type === "string" && definition.chooser === "directory" && params[field] !== "",
      );
      if (named.length === 0) return [id, node];
      return [id, { ...node, params: { ...params, ...Object.fromEntries(named.map(([field]) => [field, ""])) } }];
    }),
  );
  // sound: the same nodes under the same ids, settings that are texts set to the empty text
  return { ...graph, nodes } as ReadonlyGraph;
}

/**
 * The workflow with every setting that names a folder of the machine it was made on left empty (a field with a
 * folder chooser: a Files step's folder, and so what a composite shows of one): where somebody keeps their
 * frames is nobody else's to know, and names nothing on another machine. Done to a workflow as it is shared,
 * and again as one is imported.
 */
export function withoutFolders(workflow: ReadonlyWorkflow): ReadonlyWorkflow {
  return { ...workflow, graph: withoutFoldersIn(workflow.graph) };
}

function sourcedIn(graph: ReadonlyGraph, from: (file: DeepReadonly<ImportedFile>) => string | undefined): ReadonlyGraph {
  const nodes = Object.fromEntries(
    Object.entries(graph.nodes).map(([id, node]) => {
      if (node.tool === COMPOSITE.id) return [id, { ...node, params: { ...node.params, graph: sourcedIn(node.params.graph, from) } }];
      if (node.imported === undefined) return [id, node];
      const files = Object.fromEntries(
        Object.entries(node.imported.files).map(([port, list]) => [
          port,
          list.map((file) => {
            const address = from(file);
            return address === undefined ? file : { ...file, from: address };
          }),
        ]),
      );
      return [id, { ...node, imported: { ...node.imported, files } }];
    }),
  );
  // sound: the same nodes under the same ids, some files of what they carry with where they are fetched from
  return { ...graph, nodes } as ReadonlyGraph;
}

/** The workflow with where each file that came with none is fetched from (`from` says of each; undefined: as it is). */
export function withSources(workflow: ReadonlyWorkflow, from: (file: DeepReadonly<ImportedFile>) => string | undefined): ReadonlyWorkflow {
  return { ...workflow, graph: sourcedIn(workflow.graph, from) };
}
