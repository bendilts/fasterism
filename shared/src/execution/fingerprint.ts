// What a step is, as one short text: its fingerprint.
//
// Two steps have the same fingerprint exactly when they would be asked to do the same thing: the same tool in
// the same version with the same settings, fed on each input by steps that themselves have the same
// fingerprints. So a step's fingerprint changes when the step, or anything upstream of it, is edited in a way
// that matters to what it produces, and at no other time: not when it is renamed or moved, not when something
// downstream or beside it changes, and it is what it was again when the edit is undone. The one thing
// downstream that counts is a line from an output the step makes only when something reads it (the stars of a
// star remover: tool/outputs.ts), since the step then makes more.
//
// This is what the status of a step on the canvas hangs on: the server remembers how the last attempt at each
// fingerprint ended, and the editor asks about the fingerprints of the steps it shows. (It is not the cache
// key: that is made of the content of the files that arrive, which is known only when the steps before have
// run. A fingerprint is known from the workflow alone.)
import { canonicalJson } from "../delta.ts";
import { extrasMade } from "../tool/outputs.ts";
import { revisionPart } from "../tool/revisions.ts";
import type { FlatStep } from "./plan.ts";

/**
 * Settings that tools gained after steps of them had been made, each with the value at which the tool does what
 * it did before: a step that holds that value is keyed as if it did not hold the setting at all, so that the
 * steps saved before keep their fingerprints and cache keys. Add one whenever a tool gets a setting.
 */
const GAINED_SETTINGS: readonly { readonly tool?: string; readonly field: string; readonly value: unknown }[] = [
  { tool: "tool_app_autocrop", field: "everySub", value: true },
];

/**
 * The settings of a step of `tool` as they identify it: in its fingerprint here, in its cache key (the engine),
 * and in what a Write-up says it describes. The same object when nothing is left out or taken in.
 */
export function keyedParams(tool: string, params: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  const left = GAINED_SETTINGS.filter(
    (gained) =>
      (gained.tool === undefined || gained.tool === tool) && Object.hasOwn(params, gained.field) && params[gained.field] === gained.value,
  );
  if (left.length === 0) return params;
  const kept: Record<string, unknown> = { ...params };
  for (const gained of left) delete kept[gained.field];
  return kept;
}

/** cyrb53: 53 well-mixed bits of a text, as 14 hex digits. */
function hash53(text: string, seed: number): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}

/** Not a cryptographic hash (this code runs in the browser too, synchronously): 106 bits, plenty to tell the steps of a workflow's history apart. */
function hash(text: string): string {
  return hash53(text, 0) + hash53(text, 1);
}

/** The fingerprint of every step of `steps` (what `flatten` gives), by step id. */
export function fingerprints(steps: ReadonlyMap<string, FlatStep>): Map<string, string> {
  const prints = new Map<string, string>();
  const visiting = new Set<string>();
  const of = (id: string): string => {
    const known = prints.get(id);
    if (known !== undefined) return known;
    const step = steps.get(id);
    // (a valid workflow has no loops and no lines from nowhere; this only keeps a broken one from hanging)
    if (!step || visiting.has(id)) return "";
    visiting.add(id);
    const inputs: Record<string, string[]> = {};
    for (const [port, sources] of Object.entries(step.inputs)) {
      // a set has no order and no duplicates
      inputs[port] = [...new Set(sources.map((source) => `${of(source.step)}:${source.port}`))].sort();
    }
    visiting.delete(id);
    // what else it makes, where that hangs on its lines (tool/outputs.ts): left out where it makes nothing else
    const extras = extrasMade(step.tool.id, step.read ?? []).flatMap((extra) => (extra.made === "read" ? [extra.port] : []));
    const print = hash(
      canonicalJson({
        tool: step.tool.id,
        version: step.tool.version,
        // (left out for a tool with no revision: the fingerprints from before revisions existed stay)
        ...revisionPart(step.tool.id),
        params: keyedParams(step.tool.id, step.node.params),
        inputs,
        ...(extras.length > 0 ? { extras } : {}),
        // run over a set (FlatStep.mapped) or once: which follows from upstream already, but is what makes its
        // outputs sets, so it is said (left out for a step run once: the fingerprints of those stay)
        ...(step.mapped === undefined ? {} : { over: step.mapped }),
      }),
    );
    prints.set(id, print);
    return print;
  };
  for (const id of steps.keys()) of(id);
  return prints;
}
