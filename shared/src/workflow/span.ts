// How tall a step is expected to be, in rows: the span a new step gets (docs/canvas.md, "Rows and spans").
//
// The rows of the canvas are all of one height, and a step is as many of them tall as its span in the layout
// says; what does not fit in that scrolls inside the step. So a new step is given the span its content is
// expected to need, and has anything cut off only if that was short or the user makes it smaller. It is known
// here, from the step alone, because every edit that adds a step needs it, the server's as much as the
// editor's: for a tool whose steps were measured on the page (measured.ts, which scripts/measure-steps.ts
// writes: run it again after a change to how steps are drawn), that height; for anything else (a composite,
// whose height goes by what it shows; a tool added since the table was written) an estimate from its ports,
// whether it shows a picture and how many settings it shows first, whose numbers below are the drawing's sizes
// in pixels (web/src/app/workflow/node-frame.*, the step bodies) and are to be changed with it.
import { BLEND, COMPOSITE, DISPLAY_IMAGE, DISPLAY_STATUS, INPUT, OUTPUT, SELECT_SUBFRAMES, WRITE_UP } from "../tool/custom.ts";
import type { FieldDefinition } from "../tool/field.ts";
import { defaultParams } from "../tool/definition.ts";
import { connectedPorts, layoutOf } from "../tool/layout.ts";
import { MASK_PORT } from "../tool/mask.ts";
import { findTool } from "../tool/registry.ts";
import type { ReadonlyStepNode } from "./graph.ts";
import type { ReadonlyWorkflow } from "./workflow.ts";

/**
 * Where a step is, for what its height owes to that: the graph it is in and its id there. With lines to its
 * ports a step shows settings it does not show otherwise (and "Invert mask" with one to its mask), and an Output
 * or display step shows the picture of what it is brought.
 */
export interface Around {
  readonly graph: ReadonlyWorkflow["graph"];
  readonly id: string;
}
import { MEASURED_HEIGHTS } from "./measured.ts";
import { compositeDisplay, nodeAt, portsOf } from "./ports.ts";
import { shownPorts } from "./shown.ts";
import { promotedSettings } from "./promoted.ts";

/** The height of every row of the canvas, in pixels (where no more lines pass between two rows than fit in the gap). */
export const ROW_HEIGHT = 96;
/** The space a cell leaves above and below its step, in pixels: half of the gap between two steps, on each side. */
export const ROW_PADDING = 16;
/** The most rows a new step is given. */
export const MAX_EXPECTED_SPAN = 20;

/** The height of a step that spans `span` rows, in pixels. */
export function spanHeight(span: number): number {
  return span * ROW_HEIGHT - 2 * ROW_PADDING;
}

/** The fewest rows a step of `height` pixels fits in. */
export function spanFor(height: number): number {
  return Math.max(1, Math.ceil((height + 2 * ROW_PADDING) / ROW_HEIGHT));
}

/** The title bar; a row of ports (and what is around all of them); the picture, 3 to 2 at the step's width; a status line. */
const HEADER = 34;
const PORT_ROW = 20;
const PORTS_EDGE = 8;
const PICTURE = 268;
const STATUS = 28;
/** Around a body; a setting in it, by the kind of control; the button for the rest of the settings; "Open in Siril". */
const BODY_EDGE = 16;
const SETTING = 27;
const WIDE_SETTING = 110;
const MORE = 30;
const OPEN_IN_SIRIL = 46;
/** A line of words under a setting of a composite: that it is set differently inside, or for none of the user's filters. */
const NOTE = 32;

/**
 * What the bodies that are a control of their own take, in pixels, by tool: in place of the settings a generic
 * step would show first. A body that is the generic settings with something beside or under them is in `EXTRA`.
 */
const OWN: Readonly<Record<string, number>> = {
  // (the channels, the graph, its three numbers, and the row of Auto stretch and Reset)
  tool_siril_mtf: 520,
  // (zoom and Logarithmic scale, the graph, the position, the channels with grid and interpolation, the point's ID, X and Y, Clip, Preview and Reset)
  tool_app_curves: 620,
  // (its graph, then nine settings: the stretch, Automatic stretch, its five numbers, the colour model, the channels)
  tool_siril_ght: 663,
  tool_siril_pm: 440,
};
/**
 * What a body adds to the generic settings, in pixels, by tool: a line of words, a button. (A slider adds
 * nothing: it is on its setting's row.)
 */
const EXTRA: Readonly<Record<string, number>> = {
  tool_siril_asinh: 42,
  tool_siril_crop: 30,
  tool_siril_rotate: 34,
  tool_siril_resample: 40,
  tool_app_stack: 74,
  tool_app_calibrate: 74,
  tool_app_register: 34,
  tool_app_skymatch: 34,
  tool_app_blurxterminator: 60,
  [SELECT_SUBFRAMES.id]: 160,
};

/**
 * What a body says of what it is brought, once a line ends on one of its inputs, in pixels, by tool: which
 * masters are connected.
 */
const CONNECTED: Readonly<Record<string, number>> = {
  tool_app_calibrate: 40,
};

/**
 * What a step shows only once it has been generated, beyond its line of status, in pixels, by tool: room that a
 * new step has from the start, since it is what the step is for. The write-up: its buttons, the box its text
 * is read in (which scrolls, and is at most 18rem tall) and the line that opens its Markdown, in place of the
 * line that says to generate it.
 */
const GENERATED: Readonly<Record<string, number>> = {
  [WRITE_UP.id]: 330,
};

/**
 * How many of the ports a step does not show at first (shown.ts) a new step has room for, on each side: the
 * ones in use and one more show as lines are drawn, and a step is not made taller for a line.
 */
const PORTS_TO_COME = 2;
/** What a body shows for each such input once it is there, in pixels, by tool: a blend, the weight of the image. */
const PORT_SETTING: Readonly<Record<string, number>> = {
  [BLEND.id]: SETTING,
};

/**
 * The rows of ports a step has room for, and how many of them a new step shows: the ports it shows with no line
 * on it, with room for a few of those that come as lines are drawn (`PORTS_TO_COME`), and no fewer than it
 * shows where it is (`around`).
 */
function portRows(step: ReadonlyStepNode, around: Around | undefined): { rows: number; fresh: number; inputsToCome: number } {
  const all = portsOf(step);
  const fresh = shownPorts(all, step, new Set());
  const now = around ? shownPorts(all, step, connectedPorts(around.graph.edges, around.id)) : fresh;
  const side = (key: "inputs" | "outputs"): number =>
    Math.max(fresh[key].length + Math.min(PORTS_TO_COME, all[key].length - fresh[key].length), now[key].length);
  return {
    rows: Math.max(side("inputs"), side("outputs")),
    fresh: Math.max(fresh.inputs.length, fresh.outputs.length),
    inputsToCome: side("inputs") - fresh.inputs.length,
  };
}

function settingHeight(field: FieldDefinition): number {
  return field.type === "table" || field.type === "json" || field.type === "numbers" ? WIDE_SETTING : SETTING;
}

/** The height of the body of a step of a tool with settings, in pixels: what it shows before it is asked for more. */
function bodyHeight(step: ReadonlyStepNode): number {
  const tool = findTool(step.tool);
  if (!tool || tool.kind === "composite") return 0;
  // (the port's name; and for an input, whether it is shown only once the port above is in use)
  if (tool.id === INPUT.id) return BODY_EDGE + 2 * SETTING;
  if (tool.id === OUTPUT.id) return BODY_EDGE + SETTING;
  if (tool.id === DISPLAY_IMAGE.id || tool.id === DISPLAY_STATUS.id) return BODY_EDGE + SETTING;
  const own = Object.hasOwn(OWN, tool.id) ? OWN[tool.id] : undefined;
  if (own !== undefined) return BODY_EDGE + own;
  const layout = layoutOf(tool, step.params);
  const settings = layout.essentials.reduce((sum, entry) => sum + settingHeight(entry.field), 0);
  const more = layout.total > layout.essentials.length ? MORE : 0;
  const extra = (Object.hasOwn(EXTRA, tool.id) ? EXTRA[tool.id] : undefined) ?? 0;
  return BODY_EDGE + Math.max(SETTING, settings) + more + extra;
}

/** The height of the settings a step of a tool shows first, in pixels, with the settings it has and the lines to these of its ports. */
function settingsHeight(step: ReadonlyStepNode, connected: ReadonlySet<string> | undefined): number {
  const tool = findTool(step.tool);
  if (!tool || tool.kind === "composite") return 0;
  return layoutOf(tool, step.params, connected).essentials.reduce((sum, entry) => sum + settingHeight(entry.field), 0);
}

/** Whether what a line brings an Output or display step is an image, of which the step then shows the picture. */
function bringsImage({ graph, id }: Around): boolean {
  const line = Object.values(graph.edges).find((edge) => edge.to.node === id);
  const source = line && nodeAt(graph, line.from.node);
  if (!line || !source) return false;
  const tool = findTool(source.tool);
  if (!tool || tool.kind === "composite" || tool.id === INPUT.id) return true;
  return tool.outputs.some(
    (output) => output.id === line.from.port && output.kind === "file" && !("notImage" in output && output.notImage === true),
  );
}

/**
 * The height a step is expected to take on the canvas, in pixels, with a line of status and (where it shows
 * one) its picture. `around` is where it is, if it is somewhere yet (see Around).
 */
export function expectedHeight(step: ReadonlyStepNode, around?: Around): number {
  const tool = findTool(step.tool);
  const room = portRows(step, around);
  const ports = room.rows > 0 ? PORTS_EDGE + room.rows * PORT_ROW : 0;
  if (step.tool === COMPOSITE.id) {
    const picture = compositeDisplay(step.params).image !== undefined ? PICTURE : 0;
    const shown = promotedSettings(step.params);
    const notes = shown.filter((setting) => setting.mixed || setting.filter !== undefined).length;
    return HEADER + ports + STATUS + picture + BODY_EDGE + shown.length * SETTING + notes * NOTE + MORE;
  }
  if (!tool || tool.kind === "composite") return HEADER + ports + BODY_EDGE + SETTING;
  const boundary = tool.id === INPUT.id || tool.id === OUTPUT.id || tool.id === DISPLAY_IMAGE.id || tool.id === DISPLAY_STATUS.id;
  if (boundary) {
    const shows = around !== undefined && (tool.id === OUTPUT.id || tool.id === DISPLAY_IMAGE.id) && bringsImage(around);
    return HEADER + ports + (shows ? PICTURE : 0) + bodyHeight(step);
  }
  const connected = around && connectedPorts(around.graph.edges, around.id);
  // (measured with its settings at their defaults, no line to it, and before it was generated: a line of status
  // comes with that, and the settings it shows as it is, more or fewer, and "Invert mask" with a line to its mask)
  const measured = Object.hasOwn(MEASURED_HEIGHTS, tool.id) ? MEASURED_HEIGHTS[tool.id] : undefined;
  const mask = connected?.has(MASK_PORT) ? SETTING + PORTS_EDGE : 0;
  if (measured !== undefined) {
    // sound: the defaults of a tool are settings of its steps
    const fresh = { tool: tool.id, params: defaultParams(tool) } as ReadonlyStepNode;
    const fed = around !== undefined && Object.values(around.graph.edges).some((edge) => edge.to.node === around.id);
    const said = fed && Object.hasOwn(CONNECTED, tool.id) ? (CONNECTED[tool.id] ?? 0) : 0;
    const generated = Object.hasOwn(GENERATED, tool.id) ? (GENERATED[tool.id] ?? 0) : 0;
    // (and it was measured showing the ports a new step shows: the ones to come, and what the body shows for each)
    const toCome =
      (room.rows - room.fresh) * PORT_ROW +
      room.inputsToCome * ((Object.hasOwn(PORT_SETTING, tool.id) ? PORT_SETTING[tool.id] : undefined) ?? 0);
    return (
      measured + STATUS + generated + mask + said + toCome + Math.max(0, settingsHeight(step, connected) - settingsHeight(fresh, undefined))
    );
  }
  // (the engine makes a picture of the image that leaves on an output of the kind `file`: StepStatuses.shown in the editor)
  const picture = tool.outputs.some((output) => output.kind === "file" && !("notImage" in output && output.notImage === true))
    ? PICTURE
    : 0;
  return HEADER + ports + STATUS + picture + mask + bodyHeight(step) + (tool.kind === "siril" ? OPEN_IN_SIRIL : 0);
}

/** How many rows a new step is given: the fewest its expected height fits in, and no more than MAX_EXPECTED_SPAN. */
export function expectedSpan(step: ReadonlyStepNode, around?: Around): number {
  return Math.min(MAX_EXPECTED_SPAN, spanFor(expectedHeight(step, around)));
}
