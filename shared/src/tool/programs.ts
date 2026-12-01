// The tools that need a program of their own beside Siril, by the program (docs/editor.md, "StarNet missing").

import { REDUCE_STARS } from "./custom.ts";
import { STARNET } from "./siril.ts";

/** The tools that run StarNet (through Siril's script StarNet.py): the star removal, and Separate stars. */
export const STARNET_TOOLS: ReadonlySet<string> = new Set([STARNET.id, REDUCE_STARS.id]);
