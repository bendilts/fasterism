// Which of the user's filters what a port carries was taken through: the names shown in the port's dot
// (docs/editor.md, "What a port carries"). Nothing of it is stored: it follows from the steps and the lines.
//
// A step that says its filter (a composite's one filter choice, a setting `filter`) gives what was taken through
// that filter on every output. Any other step gives what it was given: the filters of all its inputs, each
// once, in the order the user's filters are in (the settings), whichever input each arrives on. So a stretch, an integration of one filter's frames and a calibration whose
// darks are of no filter give the one filter, and a combination of channels all of them: S, H and O on the
// channels of a combination give S, H, O, and a luminance put onto that L, S, H, O. Inputs that are
// beside the image rather than the image (ASIDE: a mask, a reference to register to, a calibration master, the
// other channels of a common crop) do not count, and a Coalesce, which gives one of its inputs and combines
// nothing, gives a filter only where its inputs carry the same. A composite
// that says no one filter (it has no filter choice, or several: one for each channel it combines) is looked
// into: each Input step inside carries what arrives on its port outside, and each of the composite's outputs
// what arrives at its Output step.
//
// An input with several lines carries the filters of all of them.
import type { UserFilter } from "../filters.ts";
import { COALESCE_FILE, COALESCE_FILESET, COMPOSITE, INPUT, MATCH_CALIBRATION, OUTPUT } from "../tool/custom.ts";
import { MASK_PORT } from "../tool/mask.ts";
import type { ReadonlyGraph as Graph, ReadonlyStepNode as StepNode } from "./graph.ts";
import { boundaryInputPort, boundaryOutputPort, nodeAt, portsOf } from "./ports.ts";
import { promotedSettings } from "./promoted.ts";

/**
 * The place among `filters` of the filter a step says it is for: the one a composite's filter choice is set to,
 * or a step's setting `filter`. A composite with several filter choices (a combination of channels, with the
 * filter of each) is for no one filter.
 */
export function filterOf(step: StepNode, filters: readonly UserFilter[]): number | undefined {
  if (filters.length === 0) return undefined;
  let name: unknown;
  if (step.tool === COMPOSITE.id) {
    const choices = promotedSettings(step.params, filters).filter((setting) => setting.filter !== undefined);
    const [choice] = choices;
    name = choices.length === 1 && choice && !choice.mixed ? choice.value : undefined;
  } else {
    const params: Readonly<Record<string, unknown>> = step.params;
    name = Object.hasOwn(params, "filter") ? params["filter"] : undefined;
  }
  const index = filters.findIndex((filter) => filter.name === name);
  return index < 0 ? undefined : index;
}

/**
 * Inputs whose image is not what the step works on, by port id: what the step gives is not named after what
 * arrives there, and a channel registered to a reference of another filter keeps its own. They are the masks,
 * the references (to register, fit or normalize to), the other channels a crop is made to fit, the calibration masters, and the second images a
 * tool is helped by (a PSF, a guide image). Every other input of every tool is an image the result is made of: the channels of an RGB or LRGB
 * composition, the images of a blend, a pixel math's I2 … I10.
 */
const ASIDE: ReadonlySet<string> = new Set([MASK_PORT, "in_reference", "in_others", "in_bias", "in_dark", "in_flat", "in_psf", "in_guide"]);
/** The same for the inputs of one tool: Match calibration frames gives frames of its library, not the frames they are matched to. */
const ASIDE_OF: Readonly<Record<string, ReadonlySet<string>>> = { [MATCH_CALIBRATION.id]: new Set(["in_frames"]) };
/** Whether this input of a step of this tool is beside the image (above) rather than an image its result is made of. */
export function besideTheImage(tool: string, port: string): boolean {
  return ASIDE.has(port) || ASIDE_OF[tool]?.has(port) === true;
}

/** The tools that give one of their inputs as it is, which one being known only when they run: no combination of them. */
const ONE_OF: ReadonlySet<string> = new Set([COALESCE_FILE.id, COALESCE_FILESET.id]);

/** The filters' names that each port of the steps of one graph carries, in the order the user's filters are in; empty where none is known. */
export interface Carried {
  output(node: string, port: string): readonly string[];
  input(node: string, port: string): readonly string[];
}

const NOTHING: readonly string[] = [];
const NONE: ReadonlyMap<string, readonly string[]> = new Map();

/**
 * What the ports of the steps of `graph` carry. `arriving` says what arrives from outside on an Input step,
 * where the graph is the inside of a composite.
 */
export function carried(
  graph: Graph,
  filters: readonly UserFilter[],
  arriving: (inputStep: string) => readonly string[] = () => NOTHING,
): Carried {
  const lines = new Map<string, { node: string; port: string }[]>();
  for (const edge of Object.values(graph.edges)) {
    const end = `${edge.to.node} ${edge.to.port}`;
    lines.set(end, [...(lines.get(end) ?? []), edge.from]);
  }
  const place = new Map(filters.map((filter, index) => [filter.name, index]));
  /** The names of all the `lists`, each once, in the order the user's filters are in. */
  const together = (lists: readonly (readonly string[])[]): readonly string[] =>
    [...new Set(lists.flat())].sort((a, b) => (place.get(a) ?? 0) - (place.get(b) ?? 0));
  const given = new Map<string, ReadonlyMap<string, readonly string[]>>();
  const input = (node: string, port: string): readonly string[] =>
    together((lines.get(`${node} ${port}`) ?? []).map((from) => outputsOf(from.node).get(from.port) ?? NOTHING));
  const outputsOf = (id: string): ReadonlyMap<string, readonly string[]> => {
    const known = given.get(id);
    if (known) return known;
    given.set(id, NONE); // (there are no loops; were there one, it ends here)
    const node = nodeAt(graph, id);
    if (!node) return NONE;
    const names = new Map<string, readonly string[]>();
    const { inputs, outputs } = portsOf(node, { graph, id });
    const all = (list: readonly string[]): void => {
      if (list.length > 0) for (const port of outputs) names.set(port.id, list);
    };
    const own = filterOf(node, filters);
    const said = own === undefined ? undefined : filters[own]?.name;
    if (node.tool === INPUT.id) all(arriving(id));
    else if (said !== undefined) all([said]);
    else if (node.tool === COMPOSITE.id) {
      const inside = carried(node.params.graph, filters, (step) => input(id, boundaryInputPort(step)));
      for (const [inner, step] of Object.entries(node.params.graph.nodes)) {
        const list = step.tool === OUTPUT.id ? inside.input(inner, OUTPUT.inputs[0].id) : NOTHING;
        if (list.length > 0) names.set(boundaryOutputPort(inner), list);
      }
    } else {
      const aside = ASIDE_OF[node.tool];
      const lists = inputs.filter((port) => !ASIDE.has(port.id) && !aside?.has(port.id)).map((port) => input(id, port.id));
      // (one of several: what they all carry, where those that carry anything carry the same)
      const known = lists.filter((list) => list.length > 0);
      const same = known.every((list) => list.join("\n") === known[0]?.join("\n"));
      all(ONE_OF.has(node.tool) ? (same ? (known[0] ?? NOTHING) : NOTHING) : together(lists));
    }
    given.set(id, names);
    return names;
  };
  return { input, output: (node, port) => outputsOf(node).get(port) ?? NOTHING };
}

/**
 * What the ports carry inside the composite that `path` leads to from `graph` (the ids of the composites
 * entered, outermost first), with what arrives on it from outside; of `graph` itself for an empty path.
 * Undefined if the path does not lead to a composite.
 */
export function carriedAt(graph: Graph, path: readonly string[], filters: readonly UserFilter[]): Carried | undefined {
  let level = carried(graph, filters);
  let around = graph;
  for (const id of path) {
    const node = nodeAt(around, id);
    if (node?.tool !== COMPOSITE.id) return undefined;
    const outside = level;
    level = carried(node.params.graph, filters, (step) => outside.input(id, boundaryInputPort(step)));
    around = node.params.graph;
  }
  return level;
}
