// Inverting a mask at the port it arrives on: a setting every step with a mask port has, "Invert mask". It is
// no setting of what the step runs, which never sees the mask: the worker blends the step's result with the
// image that arrived through the mask, and, told `maskInverted`, through the mask turned round
// (server/worker/masking.py). One field id for every such tool, so that everything that applies a mask (the
// worker, the real preview, the sketches in the editor, the overlay on the step's picture) reads the same
// setting.
//
// Where it comes from: every tool with a mask port has it written into its definition, beside the port
// (siril.ts, custom.ts).
import type { FieldDefinition } from "./field.ts";

/** The input a step's mask arrives on: the same on every tool that takes one. */
export const MASK_PORT = "in_mask";

/** The id of the setting, on every tool that has a mask port. */
export const INVERT_MASK = "invertMask";

/** The setting itself: off, the mask is applied as it arrives (white lets the step act, black keeps it off). */
export const INVERT_MASK_FIELD = { type: "boolean", label: "Invert mask", default: false } as const satisfies FieldDefinition;

/** Whether a tool takes a mask: whether its steps have the setting. */
export function hasMaskPort(tool: { readonly inputs: readonly { readonly id: string }[] }): boolean {
  return tool.inputs.some((port) => port.id === MASK_PORT);
}

/** Whether a step with these settings has its mask applied the other way round. */
export function maskInverted(params: Readonly<Record<string, unknown>>): boolean {
  return Object.hasOwn(params, INVERT_MASK) && params[INVERT_MASK] === true;
}

/**
 * The settings of a tool but "Invert mask": what a step body that lists settings itself lists, since the
 * step's frame shows that one, beside the mask (the arrangement of layout.ts leaves it out likewise).
 */
export function withoutMaskInversion(fields: Readonly<Record<string, FieldDefinition>>): Readonly<Record<string, FieldDefinition>> {
  if (!Object.hasOwn(fields, INVERT_MASK)) return fields;
  return Object.fromEntries(Object.entries(fields).filter(([id]) => id !== INVERT_MASK));
}
