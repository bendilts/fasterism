// The image arriving at a step whose steps before have not been generated, where they need not be: a step whose
// kernel is the step's own arithmetic (sketch/stages.ts: the stretches) is worked out in the browser instead,
// from every pixel of the image arriving at it, and what it gives stands in for its picture. So several such
// steps in a row are set one after the other, each with its live picture, and generated once at the end.
//
// This file is which image that is, and its name. An image worked out live has an address like a picture's
// (`live:7`), which says what it is worked out from: the step's tool and settings, the address of the image
// arriving at it (a picture the engine made, or another live image: the step before that), and of its mask. The
// same step with the same settings on the same image has the same address, so what was worked out for it is
// found again, and a change anywhere before it gives another. PictureData (picture-values.ts) answers for such an
// address as it does for a picture's, with what live-images.ts works out.
import type { Linearity } from '@fasterism/shared/execution/linearity';
import type { FlatSource, FlatStep } from '@fasterism/shared/execution/plan';
import { isOutputPortId } from '@fasterism/shared/workflow/ids';
import { entry } from '../lookup';
import { liveStageOf } from './sketch/stages';
import { PM_IMAGES } from '@fasterism/shared/tool/sirilpm';
import { PM, SPLIT } from '@fasterism/shared/tool/siril';

/** What an image worked out live is worked out from. */
export interface LiveImage {
  /** The tool of the step that gives it, and the step's settings. */
  readonly tool: string;
  readonly params: Readonly<Record<string, unknown>>;
  /** The address of the image arriving at that step: a picture's, or another live image's. */
  readonly image: string;
  /** The address of the mask arriving at it, if one does. */
  readonly mask: string | undefined;
  /**
   * The address of the stars arriving at it (sketch/stages.ts `stars`), for the stars it gives stretched: this image
   * is then that output of the step, not its result. Undefined for its result.
   */
  readonly stars?: string;
  /** Whether the workflow says the step's result is linear or stretched (linearity.ts `pictureKindOn`): what its screen stretch goes by. */
  readonly kind: Linearity;
  /** How many steps are worked out live to make it: this one, and those before it that are. */
  readonly steps: number;
}

const PREFIX = 'live:';
/** So many steps in a row are worked out live at the most. */
export const MOST_LIVE_STEPS = 16;

const addresses = new Map<string, string>();
const images = new Map<string, LiveImage>();

/** Whether this is the address of an image worked out live, and not of a picture the engine made. */
export function isLiveAddress(address: string): boolean {
  return address.startsWith(PREFIX);
}

/** What the image at a live address is worked out from; undefined for any other address. */
export function liveImageAt(address: string): LiveImage | undefined {
  return images.get(address);
}

/** The address of an image worked out from this: the same for the same. */
export function liveAddressOf(image: LiveImage): string {
  const key = JSON.stringify([image.tool, image.params, image.image, image.mask ?? null, image.kind, image.stars ?? null]);
  let address = addresses.get(key);
  if (address === undefined) {
    address = `${PREFIX}${addresses.size + 1}`;
    addresses.set(key, address);
    images.set(address, image);
  }
  return address;
}

/** What is known of the workflow where the image arriving is looked for. */
export interface LiveWorkflow {
  readonly steps: ReadonlyMap<string, FlatStep>;
  /** The address of the picture of what an output gave at its last attempt as it is now, if it gave an image. */
  picture(source: FlatSource): string | undefined;
  /** Whether a step has been generated as it is now. */
  generated(step: string): boolean;
  /** What the picture of an output is to be made as (linearity.ts `pictureKindOn`). */
  kind(source: FlatSource): Linearity;
}

/**
 * The address of the one image arriving on an input of a step (by its flat id): the picture of what the output
 * connected there gave, or, where that step has not been generated as it is now and can be worked out live from
 * what arrives at it in turn, the live image it gives. Undefined if nothing or more than one thing is connected,
 * or a step on the way has to be generated first.
 */
export function arrivingLive(workflow: LiveWorkflow, step: string, port: string, depth = 0): string | undefined {
  const [source, ...more] = entry(workflow.steps.get(step)?.inputs ?? {}, port) ?? [];
  if (!source || more.length > 0) return undefined;
  return workflow.picture(source) ?? given(workflow, source, depth);
}

/** The live image an output of a step that has not been generated gives, if the step can be worked out live. */
function given(workflow: LiveWorkflow, source: FlatSource, depth: number): string | undefined {
  if (workflow.generated(source.step)) return undefined;
  const image = stageGiving(workflow, source, depth);
  return image && liveAddressOf(image);
}

/**
 * What an output of a step is worked out from, if the step can be worked out live: its settings and the image
 * arriving at it, which may be worked out live in turn. Whether or not the step has been generated: for a
 * picture of what it gives that follows its settings as they are changed (a composite's, composite-preview.ts),
 * which is that step's kernel drawn on the image arriving.
 */
export function stageGiving(workflow: LiveWorkflow, source: FlatSource, depth = 0): LiveImage | undefined {
  if (depth >= MOST_LIVE_STEPS) return undefined;
  const step = workflow.steps.get(source.step);
  const stage = step && liveStageOf(step.tool.id);
  // (a step run over a set gives a set, whose first image is not what it makes of the first to arrive)
  const ofStars = stage?.stars !== undefined && source.port === stage.stars.output;
  if (!step || !stage || step.mapped !== undefined || (source.port !== stage.output && !ofStars)) return undefined;
  if (stage.without?.some((port) => entry(step.inputs, port) !== undefined)) return undefined;
  // (an image worked out live is of the image arriving alone: a step with other images is drawn in a chain only)
  if (stage.others?.some((port) => entry(step.inputs, port) !== undefined)) return undefined;
  const image = arrivingLive(workflow, step.id, stage.input, depth + 1);
  if (image === undefined) return undefined;
  let mask: string | undefined;
  if (entry(step.inputs, 'in_mask') !== undefined) {
    if (stage.mask === undefined) return undefined;
    mask = arrivingLive(workflow, step.id, stage.mask, depth + 1);
    if (mask === undefined) return undefined;
  }
  // (the stars it gives stretched are of the stars arriving with the image)
  const stars = ofStars && stage.stars ? arrivingLive(workflow, step.id, stage.stars.input, depth + 1) : undefined;
  if (ofStars && stars === undefined) return undefined;
  const before = Math.max(
    liveImageAt(image)?.steps ?? 0,
    mask === undefined ? 0 : (liveImageAt(mask)?.steps ?? 0),
    stars === undefined ? 0 : (liveImageAt(stars)?.steps ?? 0),
  );
  return {
    tool: step.tool.id,
    params: step.node.params,
    image,
    mask,
    kind: workflow.kind(source),
    steps: 1 + before,
    ...(stars === undefined ? {} : { stars }),
  };
}

/** One step of a LiveChain: what it is, its settings, and the address of its mask if one arrives. */
export interface ChainStep {
  readonly tool: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly mask: string | undefined;
  /** What the workflow says its result is, linear or stretched. */
  readonly kind: Linearity;
  /** The addresses of its other images (stages.ts `others`), in their order: undefined for an input not connected. None for a step that reads no others. */
  readonly others?: readonly (string | undefined)[];
  /**
   * Which of its images the image of the chain arrives on, by its place among the stage's input and `others`
   * (Blend's B is 1): `others` are then the rest, in that order. The stage's input where not said.
   */
  readonly via?: number;
  /** For Pixel math whose images are the channels of a Split before it (`splitInto`): which channel each name is. */
  readonly views?: Readonly<Record<string, number>>;
  /**
   * Where the image it is applied to comes from, where that is not the step before it in the chain (or the
   * chain's image, for the first): an earlier step of the chain, or the address of an image.
   */
  readonly flow?: ChainRef | string;
  /** Its other images that are steps of the chain, by their place in `others` (whose entry is then undefined). */
  readonly lanes?: readonly (ChainRef | undefined)[];
  /** Of a stretch given the stars of its image (sketch/stages.ts `stars`): where they come from. */
  readonly stars?: ChainRef | string;
}

/** A step of a LiveChain, by its place in it: its result, or (`stars`) the stars it carries, stretched. */
export interface ChainRef {
  readonly step: number;
  readonly stars?: true;
}

/** The channel each output of a Split into RGB gives. */
const SPLIT_CHANNELS: Readonly<Record<string, number>> = { out_r: 0, out_g: 1, out_b: 2 };

/**
 * A Pixel math step whose every image is a channel of the same Split into RGB (I1, I2, I3 its R, G and B, in
 * whatever order): drawn live as one step on the image arriving at the Split, its images read as channels of
 * that (PmDrawing.views). What arrives at the Split, and which channel each name is; undefined for any other step.
 */
export function splitInto(
  steps: ReadonlyMap<string, FlatStep>,
  step: FlatStep,
): { readonly arriving: FlatSource; readonly split: string; readonly views: Readonly<Record<string, number>> } | undefined {
  if (step.tool.id !== PM.id) return undefined;
  let split: string | undefined;
  const views: Record<string, number> = {};
  for (const image of PM_IMAGES) {
    const sources = entry(step.inputs, image.port);
    if (sources === undefined || sources.length === 0) continue;
    const [one, ...more] = sources;
    const channel = one ? SPLIT_CHANNELS[one.port] : undefined;
    if (!one || more.length > 0 || channel === undefined || (split !== undefined && one.step !== split)) return undefined;
    split = one.step;
    views[image.name] = channel;
  }
  const at = split === undefined ? undefined : steps.get(split);
  if (!at || at.tool.id !== SPLIT.id || (at.node.params as Readonly<Record<string, unknown>>)['space'] !== 'rgb' || at.mapped !== undefined)
    return undefined;
  const [arriving, ...more] = entry(at.inputs, 'in_image') ?? [];
  return arriving && more.length === 0 && split !== undefined ? { arriving, split, views } : undefined;
}

/**
 * Steps in a row that are all worked out live and drawn as one picture (Sketcher.drawChain): `image` is the
 * address of what arrives at the first (a picture, or an image worked out live that does not change while
 * they do), and each step after it is applied to what the one before gives.
 */
export interface LiveChain {
  readonly image: string;
  readonly steps: readonly ChainStep[];
}

/**
 * What an output of a step gives, as the steps that a draft changes, from the first of them to this one, each
 * worked out live (sketch/stages.ts), and the image the first is applied to; undefined if the step is not
 * changed or one of them cannot be worked out live. A step before that is not changed stands as it is: its
 * picture, or the image worked out live in its place, which stays the same while the drafts change.
 *
 * It is a graph, in an order that has every step after those it reads: each image a step reads that the drafts
 * change is another step of the chain (`flow`, `lanes`), and so is the stars a stretch carries beside its image
 * (`stars`, read by a blend or a Pixel math of the stars as `{ step, stars: true }`). Each is drawn in the same
 * drawing, at full size, on the GPU where there is one: the blend of a stretched image and its stars follows a drag
 * of any stretch before both. An image that changes and is no step of the chain (the result of a step run over a
 * set …) is had as an image worked out live with the drafts in it, whole.
 */
export function liveChain(workflow: DraftedWorkflow, source: FlatSource, depth = 0): LiveChain | undefined {
  if (depth >= MOST_LIVE_STEPS || !workflow.changed(source.step)) return undefined;
  const root = workflow.steps.get(source.step);
  const rootStage = root && liveStageOf(root.tool.id);
  if (!rootStage || source.port !== rootStage.output) return undefined;
  const steps: ChainStep[] = [];
  const built = new Map<string, number | null>();
  let image: string | undefined;
  const single = (step: FlatStep, port: string): FlatSource | undefined => {
    const [one, ...rest] = entry(step.inputs, port) ?? [];
    return one && rest.length === 0 ? one : undefined;
  };
  /** An output of a step the drafts change, as a step of the chain. */
  const refOf = (from: FlatSource, at: number): ChainRef | undefined => {
    const index = build(from.step, at);
    const step = workflow.steps.get(from.step);
    const stage = step && liveStageOf(step.tool.id);
    if (index === undefined || !stage) return undefined;
    if (from.port === stage.output) return { step: index };
    if (stage.stars && from.port === stage.stars.output && steps[index]?.stars !== undefined) return { step: index, stars: true };
    return undefined;
  };
  /** What arrives on a port of a step: a step of the chain, or (not changed, or no step of it) an address. */
  const arriving = (step: FlatStep, port: string, one: FlatSource, at: number): ChainRef | string | undefined =>
    (workflow.changed(one.step) ? refOf(one, at) : undefined) ?? arrivingLive(workflow, step.id, port);
  const build = (id: string, at: number): number | undefined => {
    const seen = built.get(id);
    if (seen !== undefined) return seen ?? undefined;
    built.set(id, null); // (no loops in a workflow; and none here either way)
    const index = at >= MOST_LIVE_STEPS || steps.length >= 4 * MOST_LIVE_STEPS ? undefined : buildStep(id, at);
    built.set(id, index ?? null);
    return index;
  };
  const buildStep = (id: string, at: number): number | undefined => {
    const step = workflow.steps.get(id);
    const stage = step && liveStageOf(step.tool.id);
    if (!step || !stage || step.mapped !== undefined) return undefined;
    const split = splitInto(workflow.steps, step);
    if (!split && stage.without?.some((port) => entry(step.inputs, port) !== undefined)) return undefined;
    // the image that flows: the first of its images that changes (Blend's B: the stars changed, A as it is);
    // where none does (the step is the one changed), its input, or the first of its images that has a line
    // where the input need not have one (a Channel combination without an image on R)
    const ports = split ? [] : [stage.input, ...(stage.others ?? [])];
    const changes = ports.findIndex((port) => {
      const one = single(step, port);
      return one !== undefined && workflow.changed(one.step);
    });
    const lined = single(step, stage.input) ? 0 : ports.findIndex((port) => single(step, port) !== undefined);
    const via = Math.max(0, changes >= 0 ? changes : lined);
    // a step that reads the whole image arriving (stages.ts `readsWhole`) has it only as the first of the chain,
    // on an image that is had whole: after a step that changes it is drawn only where it can measure that step's
    // result where it is (`measured`), and otherwise on that step's result worked out live, whole
    const wholly = stage.readsWhole?.(step.node.params) === true && !stage.measured;
    let flow: ChainRef | string | undefined;
    if (wholly) flow = arrivingLive(workflow, step.id, split ? 'in_image' : (ports[via] ?? stage.input));
    else if (split)
      flow = workflow.changed(split.arriving.step) ? refOf(split.arriving, at + 1) : arrivingLive(workflow, split.split, 'in_image');
    else {
      const port = ports[via] ?? stage.input;
      const one = single(step, port);
      flow = one && arriving(step, port, one, at + 1);
    }
    if (flow === undefined) return undefined;
    let mask: string | undefined;
    if (entry(step.inputs, 'in_mask') !== undefined) {
      if (stage.mask === undefined) return undefined;
      mask = arrivingLive(workflow, step.id, stage.mask);
      if (mask === undefined) return undefined;
    }
    // its other images, in the order of its images without the one that flows: an address, or a step of the chain
    const others: (string | undefined)[] = [];
    const lanes: (ChainRef | undefined)[] = [];
    for (const [index, port] of ports.entries()) {
      if (index === via) continue;
      const sources = entry(step.inputs, port);
      if (sources === undefined || sources.length === 0) {
        others.push(undefined);
        lanes.push(undefined);
        continue;
      }
      const one = single(step, port);
      if (!one) return undefined;
      const had = arriving(step, port, one, at + 1);
      if (had === undefined) return undefined;
      others.push(typeof had === 'string' ? had : undefined);
      lanes.push(typeof had === 'string' ? undefined : had);
    }
    // the stars it carries, where a line brings them: drawn only if a step of the chain reads them
    const starsSource = stage.stars ? single(step, stage.stars.input) : undefined;
    const stars = stage.stars && starsSource ? arriving(step, stage.stars.input, starsSource, at + 1) : undefined;
    const index = steps.length;
    // (and one that reads the whole image is the first: nothing its other images or stars made a step is before it)
    if (wholly && index !== 0) return undefined;
    const own: ChainStep = {
      tool: step.tool.id,
      params: step.node.params,
      mask,
      kind: workflow.kind(outputOf(step, stage.output) ?? source),
      ...(stage.others === undefined ? {} : { others }),
      ...(lanes.some((lane) => lane !== undefined) ? { lanes } : {}),
      ...(via > 0 ? { via } : {}),
      ...(split ? { views: split.views } : {}),
      ...(stars === undefined ? {} : { stars }),
    };
    if (typeof flow === 'string') {
      if (index === 0) image = flow;
      else steps.push({ ...own, flow });
    } else if (flow.step !== index - 1 || flow.stars) steps.push({ ...own, flow });
    if (steps.length === index) steps.push(own);
    return index;
  };
  const last = build(source.step, depth);
  if (last === undefined || image === undefined || last !== steps.length - 1) return undefined;
  return { image, steps };
}

/** A workflow as it would be with other settings in some of its steps, and which steps that changes. */
export interface DraftedWorkflow extends LiveWorkflow {
  /** Whether a step gives something else for the drafts: it is one of those steps, or something arrives at it from one. */
  changed(step: string): boolean;
}

/**
 * The workflow as it would be with `drafts` in its steps (by flat id: the settings that differ, a slider being
 * dragged; none of them, for a step that is only to be worked out live): those steps and everything after them
 * count as not generated, and have no picture, so that what they give is worked out live from the drafts where
 * it can be. Nothing of this is kept anywhere: it is for a picture that follows a drag.
 */
export function drafted(workflow: LiveWorkflow, drafts: ReadonlyMap<string, Readonly<Record<string, unknown>>>): DraftedWorkflow {
  const steps = new Map(workflow.steps);
  for (const [id, draft] of drafts) {
    const step = steps.get(id);
    if (!step) continue;
    const params: Readonly<Record<string, unknown>> = step.node.params;
    // Sound: the step keeps its tool, and a draft holds values its fields take (a slider's, on the way to an edit).
    steps.set(id, { ...step, node: { ...step.node, params: { ...params, ...draft } } } as FlatStep);
  }
  const known = new Map<string, boolean>();
  const changed = (id: string): boolean => {
    const seen = known.get(id);
    if (seen !== undefined) return seen;
    known.set(id, false); // (no loops in a workflow; and none here either way)
    const step = steps.get(id);
    const is = drafts.has(id) || (!!step && Object.values(step.inputs).some((sources) => sources.some((source) => changed(source.step))));
    known.set(id, is);
    return is;
  };
  return {
    steps,
    picture: (source) => (changed(source.step) ? undefined : workflow.picture(source)),
    generated: (step) => !changed(step) && workflow.generated(step),
    kind: (source) => workflow.kind(source),
    changed,
  };
}

/** A step after another whose result can be drawn live as that one's settings change (`liveFollowers`). */
export interface LiveFollower extends FlatSource {
  /** How many steps are drawn for it: the one whose settings change, those between, and this one. */
  readonly steps: number;
}

/**
 * The steps after `from` (a flat id) whose result follows its settings live: each with every step between the
 * two is worked out in the browser (sketch/stages.ts), on the image passed from one to the next, so that what it
 * gives can be drawn as one picture (`liveChain`, with a draft for `from`) while a setting of `from` is dragged.
 * The nearest first. Not `from` itself; and not a step that the change reaches by its mask only.
 */
export function liveFollowers(workflow: LiveWorkflow, from: string): LiveFollower[] {
  if (!liveStageOf(workflow.steps.get(from)?.tool.id ?? '')) return [];
  const changing = drafted(workflow, new Map([[from, {}]]));
  /** How many steps the image passes through from `from` to this one, both counted; undefined if it does not. */
  const passed = (id: string): number | undefined => {
    let count = 1;
    for (let at = id; at !== from; count++) {
      const step = changing.steps.get(at);
      const stage = step && liveStageOf(step.tool.id);
      const split = step && splitInto(changing.steps, step);
      const candidates = split
        ? [split.arriving]
        : stage
          ? [stage.input, ...(stage.others ?? []), ...(stage.stars ? [stage.stars.input] : [])].flatMap(
              (port) => entry(step.inputs, port) ?? [],
            )
          : [];
      // (the image that changes, on whichever of the step's images it arrives)
      const arriving = candidates.find((source) => changing.changed(source.step));
      if (!arriving || !changing.changed(arriving.step) || count > MOST_LIVE_STEPS) return undefined;
      at = arriving.step;
    }
    return count;
  };
  const found: LiveFollower[] = [];
  for (const step of changing.steps.values()) {
    const stage = step.id === from || !changing.changed(step.id) ? undefined : liveStageOf(step.tool.id);
    if (!stage) continue;
    const source = outputOf(step, stage.output);
    const steps = source && liveChain(changing, source) ? passed(step.id) : undefined;
    if (source && steps !== undefined) found.push({ ...source, steps });
  }
  return found.sort((a, b) => a.steps - b.steps);
}

/** The output of a step by the id of its port, as a source: undefined if the tool has no such output. */
function outputOf(step: FlatStep, port: string): FlatSource | undefined {
  return isOutputPortId(port) ? { step: step.id, port } : undefined;
}
