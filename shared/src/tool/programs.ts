// The tools that need a program of their own beside Siril, by the program (docs/editor.md, "StarNet missing").

import { REDUCE_STARS, reducesWithStarX } from "./custom.ts";
import { STARNET } from "./siril.ts";

/** The tools that run StarNet (through Siril's script StarNet.py): the star removal, and Reduce stars. */
export const STARNET_TOOLS: ReadonlySet<string> = new Set([STARNET.id, REDUCE_STARS.id]);

/** Whether a step of the tool with these settings runs StarNet: Reduce stars does unless it is set to StarXTerminator. */
export function runsStarNet(toolId: string, params: Readonly<Record<string, unknown>>): boolean {
  return STARNET_TOOLS.has(toolId) && !(toolId === REDUCE_STARS.id && reducesWithStarX(params));
}
