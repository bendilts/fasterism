// Whether a line brings a picture that was compressed with loss: what the JPEG step gives. A JPEG is what a
// workflow ends in: it holds 8 bits a channel and has lost detail to its compression, so nothing is to be made of
// it. A line from one into a step that works on its image is a warning, said on the line and on the step, never
// refused (as linearity.ts says a convention). What only hands the file on (Coalesce, Pick one frame) hands the
// warning on too; what takes a finished picture as it is (the Write-up, Image to display) is given none.
//
// This works on the steps that do something, composites taken apart (plan.ts).
import { COALESCE_FILE, COALESCE_FILESET, DISPLAY_IMAGE, DISPLAY_STATUS, JPEG, PICK, WRITE_UP } from "../tool/custom.ts";
import type { KindWarning } from "./linearity.ts";
import type { FlatSource, FlatStep } from "./plan.ts";

/** The tools whose result is compressed with loss. */
const COMPRESSORS: ReadonlySet<string> = new Set([JPEG.id]);
/** The tools that hand on the files they are given as they are. */
const HANDS_ON: ReadonlySet<string> = new Set([COALESCE_FILE.id, COALESCE_FILESET.id, PICK.id]);
/** The tools that take a finished picture as it is, and make nothing of its pixels. */
const TAKES_FINISHED: ReadonlySet<string> = new Set([WRITE_UP.id, DISPLAY_IMAGE.id, DISPLAY_STATUS.id]);

/** Whether a tool's result is compressed with loss: with one in a workflow there may be something to warn of. */
export function compresses(toolId: string): boolean {
  return COMPRESSORS.has(toolId);
}

/** Whether what leaves an output is a compressed picture, as far as the workflow says. */
export function isCompressed(steps: ReadonlyMap<string, FlatStep>, source: FlatSource, depth = 0): boolean {
  const step = steps.get(source.step);
  if (!step || depth > 32) return false;
  if (COMPRESSORS.has(step.tool.id)) return true;
  if (!HANDS_ON.has(step.tool.id)) return false;
  return Object.values(step.inputs).some((sources) => sources.some((from) => isCompressed(steps, from, depth + 1)));
}

/** Every input in `steps` of a step that works on its image that a line bringing a compressed picture ends on. */
export function compressedWarnings(steps: ReadonlyMap<string, FlatStep>): KindWarning[] {
  if (![...steps.values()].some((step) => COMPRESSORS.has(step.tool.id))) return [];
  const warnings: KindWarning[] = [];
  for (const step of steps.values()) {
    if (HANDS_ON.has(step.tool.id) || TAKES_FINISHED.has(step.tool.id)) continue;
    for (const [port, arriving] of Object.entries(step.inputs)) {
      const sources = arriving.filter((source) => isCompressed(steps, source));
      if (sources.length === 0) continue;
      const names = [...new Set(sources.map((source) => `“${steps.get(source.step)?.label ?? source.step}”`))].join(" and ");
      warnings.push({
        step: step.id,
        port,
        sources,
        message:
          `${names} gives a JPEG, which holds 8 bits a channel and has lost detail to its compression: ` +
          `${step.tool.name} works on what is left. Do the processing first and make the JPEG last ` +
          "(give this step the image the JPEG was made from)",
      });
    }
  }
  return warnings;
}
