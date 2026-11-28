// What the last attempts at steps say when they are read together: a step that did its work and is still worth a
// warning because of what arrived or what it gave (docs/tools.md, "Nothing picked"). Not an error: a session may
// well have no flats, and a step that picks nothing is not broken. But inside a block, where the steps after it
// are skipped without a word and Calibrate goes on without the master that never came, it is easily missed.
import { CALIBRATE, SELECT } from "../tool/custom.ts";
import type { StepRecord } from "../generation.ts";
import type { FlatStep } from "./plan.ts";

/** A warning about the last attempt at a step, named by its id. */
export interface AttemptWarning {
  readonly step: string;
  readonly message: string;
}

/** What the warnings read of an attempt: how it ended and how many files it gave on each output. */
export type AttemptCounts = Pick<StepRecord, "status" | "counts">;

const SEPARATOR = " › ";

/**
 * How many files arrived on an input of `step` in the last attempts: the sum of what its sources gave there (a
 * source that was skipped gave nothing). Undefined where that is not known: nothing is connected, or a source
 * has no attempt as it is now or one remembered from before the files were counted.
 */
export function arrivedOn(step: FlatStep, port: string, attempts: (id: string) => AttemptCounts | undefined): number | undefined {
  const sources = step.inputs[port] ?? [];
  if (sources.length === 0) return undefined;
  let total = 0;
  for (const source of sources) {
    const attempt = attempts(source.step);
    if (attempt === undefined || attempt.status === "error") return undefined;
    if (attempt.status === "skipped") continue;
    const count = attempt.counts?.[source.port];
    if (count === undefined) return undefined;
    total += count;
  }
  return total;
}

const done = (attempt: AttemptCounts | undefined): attempt is AttemptCounts =>
  attempt !== undefined && (attempt.status === "completed" || attempt.status === "cached");

/**
 * The warnings of the last attempts at `steps`:
 * - a Select by header that was given files and picked none of them (its filter, or a row of its "Other keywords"
 *   that a copied workflow brought, matches nothing here): everything after it is skipped;
 * - a Calibrate whose "Master flat" has a line and to which no master flat arrived: it calibrated without flats.
 */
export function attemptWarnings(
  steps: ReadonlyMap<string, FlatStep>,
  attempts: (id: string) => AttemptCounts | undefined,
): AttemptWarning[] {
  const warnings: AttemptWarning[] = [];
  for (const step of steps.values()) {
    const attempt = attempts(step.id);
    if (!done(attempt)) continue;
    const name = step.label.split(SEPARATOR).at(-1) ?? step.label;
    if (step.tool.id === SELECT.id) {
      const given = arrivedOn(step, "in_files", attempts);
      if (given !== undefined && given > 0 && attempt.counts?.["out_files"] === 0)
        warnings.push({
          step: step.id,
          message:
            `“${name}” picks none of the ${given} file${given === 1 ? "" : "s"} that arrive, so the steps after it get nothing: ` +
            `check its filter and its “Other keywords” rows`,
        });
    } else if (step.tool.id === CALIBRATE.id) {
      const flat = CALIBRATE.inputs.find((port) => port.id === "in_flat");
      if (flat !== undefined && (step.inputs[flat.id] ?? []).length > 0 && arrivedOn(step, flat.id, attempts) === 0)
        warnings.push({ step: step.id, message: `“${name}” calibrated without flats: no master flat arrives on “${flat.label}”` });
    }
  }
  return warnings;
}
