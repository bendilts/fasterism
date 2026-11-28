// The Measure PSF steps that measure the image a step works on: those whose Image is brought exactly what the
// step's own Image is, lines through composite ports followed to their ends (plan.ts flatten). So a
// BlurXTerminator step can show the PSF measured on the image it deconvolves, and offer it as its PSF diameter,
// wherever in the workflow (inside a composite or not) the Measure PSF step is.
import { MEASURE_PSF } from "../tool/custom.ts";
import type { FlatSource, FlatStep } from "./plan.ts";

const IMAGE = "in_image";

const sourceKey = (source: FlatSource): string => `${source.step}:${source.port}`;

/** What arrives on a port, as a set of the outputs connected there; empty when nothing is. */
function arriving(step: FlatStep, port: string): ReadonlySet<string> {
  return new Set((Object.hasOwn(step.inputs, port) ? (step.inputs[port] ?? []) : []).map(sourceKey));
}

const same = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && [...a].every((key) => b.has(key));

/**
 * The Measure PSF steps of `steps` (the flat steps of a workflow) whose Image is brought the same outputs as the
 * Image of the step `id`, in the order of `steps`. None when nothing is connected to that step's Image, or it is
 * not one of `steps`.
 */
export function psfMeasurementsOf(steps: ReadonlyMap<string, FlatStep>, id: string): FlatStep[] {
  const step = steps.get(id);
  if (!step) return [];
  const image = arriving(step, IMAGE);
  if (image.size === 0) return [];
  return [...steps.values()].filter((other) => other.id !== id && other.tool.id === MEASURE_PSF.id && same(arriving(other, IMAGE), image));
}
