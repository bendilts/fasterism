// A line drawn into a step whose setting must say which kind of image arrives (linearity.ts, `follows`:
// Separate stars's "Linear input", Star removal's "Linear image", StarXTerminator's "Unscreen") sets that
// setting to what the line brings, as part of the same change (docs/editor.md, "Linear and stretched images").
import { insideComposite, setParam, type WorkflowEdit } from "../workflow/edit.ts";
import { settingNotes } from "./linearity.ts";
import { flatten, type FlatSource } from "./plan.ts";

const sourceKeys = (sources: readonly FlatSource[] | undefined): string =>
  (sources ?? [])
    .map((source) => `${source.step} ${source.port}`)
    .sort()
    .join("\n");

const valueText = (value: unknown): string => (value === true ? "on" : value === false ? "off" : JSON.stringify(value));

/**
 * `edit`, a change to the whole document that draws or moves a line (connect, reconnect, addStepConnected,
 * inside the composites it is drawn in), and with it every setting that must say which kind of image arrives on
 * an input set to what arrives there now, on each step whose input the change brought something else (through
 * the ports of composites too). Only where all that arrives is known to be of one kind (`settingNotes`); a
 * setting changed afterwards stays as it is set, and one already right is left alone.
 */
export function withFollowingSettings(edit: WorkflowEdit): WorkflowEdit {
  return (document) => {
    const result = edit(document);
    if (result.workflow === document) return result;
    const before = flatten(document);
    const steps = flatten(result.workflow);
    let workflow = result.workflow;
    const changed: string[] = [];
    for (const note of settingNotes(steps)) {
      const step = steps.get(note.step);
      const id = step?.path.at(-1);
      if (!step || id === undefined) continue;
      if (sourceKeys(before.get(note.step)?.inputs[note.port]) === sourceKeys(step.inputs[note.port])) continue;
      const set = step.path
        .slice(0, -1)
        .reduceRight((inner, around) => insideComposite(around, inner), setParam(id, note.field, note.value));
      workflow = set(workflow).workflow;
      changed.push(`${step.tool.fields[note.field]?.label ?? note.field} ${valueText(note.value)}`);
    }
    return changed.length === 0 ? result : { workflow, label: `${result.label} (${changed.join(", ")})` };
  };
}
