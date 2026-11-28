// Which image stands for a workflow: the one to show where the workflow is listed.
//
// Nothing in a workflow says which of its steps gives "the result", so it is deduced. A JPEG or TIFF step is made for
// exactly that, and comes first. After those, the further along a step is (the longer the chain of steps that
// lead to it), the closer what it gives is to the finished image. So the steps are put in that order, and
// whoever knows how their last attempts ended (the server: engine/statuses.ts) takes the first one that has a
// picture: a workflow generated only half way is shown by the last image it got to.
import { JPEG, TIFF } from "../tool/custom.ts";
import type { StepRecord } from "../generation.ts";
import type { ReadonlyWorkflow } from "../workflow/workflow.ts";
import { fingerprints } from "./fingerprint.ts";
import { flatten, type FlatStep } from "./plan.ts";

/** A step whose image could stand for the workflow. */
export interface FinalCandidate {
  /** The flat step's id. */
  readonly step: string;
  /** What its last attempt is remembered under (fingerprint.ts). */
  readonly fingerprint: string;
  /** Its outputs that may be an image, in the order of its tool. */
  readonly ports: readonly string[];
}

/** How many steps lead to each step, itself included: the longest chain there is. */
function depths(steps: ReadonlyMap<string, FlatStep>): Map<string, number> {
  const known = new Map<string, number>();
  const visiting = new Set<string>();
  const of = (id: string): number => {
    const depth = known.get(id);
    if (depth !== undefined) return depth;
    const step = steps.get(id);
    // (a valid workflow has no loops; this only keeps a broken one from hanging)
    if (!step || visiting.has(id)) return 0;
    visiting.add(id);
    const before = Object.values(step.inputs).flatMap((sources) => sources.map((source) => of(source.step)));
    visiting.delete(id);
    const own = 1 + Math.max(0, ...before);
    known.set(id, own);
    return own;
  };
  for (const id of steps.keys()) of(id);
  return known;
}

/**
 * The steps of a workflow that give an image, the likeliest to give its finished one first: the JPEG and TIFF steps,
 * then the others, each group with the step furthest along first (among equals, the one later in reading order).
 */
export function finalCandidates(workflow: ReadonlyWorkflow): FinalCandidate[] {
  const steps = flatten(workflow);
  const prints = fingerprints(steps);
  const depth = depths(steps);
  const ranked = [...steps.values()].map((step, index) => ({
    step,
    index,
    exported: step.tool.id === JPEG.id || step.tool.id === TIFF.id,
    depth: depth.get(step.id) ?? 0,
    // (a step run over a set gives a set on every output: no one image of it is the finished one)
    ports: step.mapped === undefined ? step.tool.outputs.filter((port) => port.kind === "file").map((port) => port.id) : [],
  }));
  return ranked
    .filter((candidate) => candidate.ports.length > 0)
    .sort((a, b) => Number(b.exported) - Number(a.exported) || b.depth - a.depth || b.index - a.index)
    .map(({ step, ports }) => ({ step: step.id, fingerprint: prints.get(step.id) ?? "", ports }));
}

/** The picture of what a candidate gave when it was last done (the id of it, see previewUrl), if it gave an image. */
export function pictureOf(candidate: FinalCandidate, record: StepRecord | undefined): string | undefined {
  if (!record?.images || (record.status !== "completed" && record.status !== "cached")) return undefined;
  for (const port of candidate.ports) {
    const picture = record.images[port];
    if (picture !== undefined) return picture;
  }
  return undefined;
}
