// The steps whose result can be worked out in the browser in place of generating them (live-arriving.ts,
// live-images.ts): those whose kernel (kernels.ts) is the step's own arithmetic, so that what it makes of every
// pixel of the image arriving is the image the step will give. For each, by its tool: the ports the image arrives
// on and leaves by, and the drawing its kernel is asked for with the step's settings, as the step's own live
// picture asks for it.
//
// Colourize makes three channels of what arrives (`channels`). Remove green noise, Saturation, Pixel math and
// Background neutralization are here too: a formula and the
// colour taken out after it are set together, each seeing what the other makes (Pixel math only of its image I1
// alone, nothing on I2 … I10). Some of what these do is found from the whole image arriving, at its full size:
// a statistic of an image in a formula (med(I1)), Saturation's background threshold, the backgrounds of a
// neutralization. They are given that image (`whole`) where it is had: the first step drawn, applied to a
// picture of a generated step or to an image worked out live whole (live-images.ts). A step drawn after another
// in one drawing (Sketcher.drawChain) is not: its image is on the GPU or with the workers, and only five
// statistics of it are measured there (`readsStatistics`), so such a step is never put after another
// (live-arriving.ts `liveChain`: its chain starts at it), but for a Background neutralization, which has what it
// reads measured there (`measured`: the medians of the background's pixels alone).
//
// A step that is not here has to be generated before the step after it can show a live picture.
import type { PictureStatistics, PictureValues } from '@fasterism/shared/picture/values';
import { BLEND, COLORIZE, CURVES, FLATTEN, NEUTRALIZE } from '@fasterism/shared/tool/custom';
import {
  blockFactor,
  blockMeans,
  flattenSettingsOf,
  largeScalesOfBlocks,
  WHOLE_IMAGE,
  type LargeScales,
  type Placement,
} from '@fasterism/shared/tool/flatten';
import { BLEND_SLOTS, blendExpression, blendSettingsOf } from '@fasterism/shared/tool/blend';
import { colorizeSettingsOf } from '@fasterism/shared/tool/colorize';
import { curvesSettingsOf } from '@fasterism/shared/tool/curves';
import { ghsSettingsOf, resolvedGhs } from '@fasterism/shared/tool/ghs';
import { mtfSettingsOf } from '@fasterism/shared/tool/mtf';
import { ASINH, GHT, MTF, PM, RGBCOMP, RMGREEN, SATU } from '@fasterism/shared/tool/siril';
import { PM_IMAGES, pmSettingsOf } from '@fasterism/shared/tool/sirilpm';
import { namedImages, pmError, resultChannels, statisticKey, statisticsUsed } from '@fasterism/shared/tool/sirilpm-evaluate';
import { sirilStatistic } from '@fasterism/shared/tool/sirilpm-statistics';
import { needsStatistics, sirilNumber, sirilScript } from '@fasterism/shared/tool/sirilscript';
import { arcsinhSettingsOf } from '../arcsinh/arcsinh';
import { neutralDrawing, neutralFrom, neutralizeSettingsOf, neutralSample } from '../neutralize/neutralize';
import { removeGreenSettingsOf } from '../rmgreen/rmgreen';
import { greenStatistics, saturationDrawing, saturationSettingsOf } from '../saturation/satu';
import { STARS_IN, STARS_OUT } from '@fasterism/shared/tool/stretchstars';
import type { KernelName, KernelParams } from './kernels';

/** The kernel a stage is worked out by, and its settings: paired by `stage`, which is the only thing that makes one. */
export interface StageRequest {
  readonly kernel: KernelName;
  readonly params: unknown;
  /** How many channels the result has, where not as many as the image arriving (Colourize: three of one). */
  readonly channels?: number;
}

const stage = <K extends KernelName>(kernel: K, params: KernelParams<K>, channels?: number): StageRequest =>
  channels === undefined ? { kernel, params } : { kernel, params, channels };

export interface LiveStage {
  /** The input the image the step is applied to arrives on, and the output its result leaves by. */
  readonly input: string;
  readonly output: string;
  /** The input of its mask, where the kernel's result goes through one as the step's does (masked.ts); none: a step with a mask connected is not worked out live. */
  readonly mask?: string;
  /** Inputs that change what the step does in a way the kernel does not follow: with one of them connected the step is not worked out live. */
  readonly without?: readonly string[];
  /**
   * Other images it reads, by their inputs, in this order (Blend's B to H): drawn with the image arriving, each
   * that is connected after it (ChainLink.others), and `request` told which are (`others`, their statistics, or
   * undefined for one not connected). Each must be had as it is, generated or worked out live, and not changed by
   * what changes the step (live-arriving.ts `liveChain`).
   */
  readonly others?: readonly string[];
  /**
   * The stars of the image, by their input and the output they leave by stretched (shared/src/tool/stretchstars.ts):
   * the stars image is worked out live by drawing the step on the image and on the image with the stars screened
   * onto it, with the settings found from the image (live-images.ts). None for a step that takes no stars.
   */
  readonly stars?: { readonly input: string; readonly output: string };
  /**
   * The drawing that is the step's result, for its settings and the statistics of the image arriving at its
   * full size, and that image itself where it is had (`whole`: see above). Throws where the step itself would
   * fail, and where what it needs of the whole image is not given.
   */
  request(
    params: Readonly<Record<string, unknown>>,
    arriving: PictureStatistics,
    whole?: PictureValues,
    others?: readonly (PictureStatistics | undefined)[],
    /** Where the pixels drawn are in the whole image (a picture zoomed in); the whole image where not said. */
    at?: Placement,
    /**
     * The images the step reads that are channels of the image arriving, by name and channel: a Split before
     * Pixel math, drawn as part of it (live-arriving.ts `splitInto`). Pixel math only.
     */
    views?: Readonly<Record<string, number>>,
    /** Which of its images the image arriving is, by its place among `input` and `others` (Blend's B: 1); the input where not said. `others` are then the rest. */
    via?: number,
  ): StageRequest;
  /** What `request` makes of these settings needs the whole image arriving (`whole`), not only its statistics. Never, if left out. */
  readsWhole?(params: Readonly<Record<string, unknown>>): boolean;
  /**
   * What `request` makes of these settings depends on the statistics of the image arriving, not only on its
   * number of channels (an automatic stretch, a formula with med(I1)): drawn after another step in one drawing
   * (Sketcher.drawChain), it would not have them, and the image arriving is worked out whole first. Never, if
   * left out.
   */
  readsStatistics?(params: Readonly<Record<string, unknown>>): boolean;
  /**
   * For a step that reads the whole image (`readsWhole`), after another step in one drawing, where that image is
   * never had on the page: `sample` is a drawing on the image arriving (the step before's result) of what the
   * step measures of it, whose pixels drawn are at `at` in the whole image, and `request` the step's own drawing
   * from the statistics of that drawing's result. Without it such a step is drawn only as the first of a chain
   * (live-arriving.ts `liveChain`).
   */
  readonly measured?: {
    sample(params: Readonly<Record<string, unknown>>, at: Placement): StageRequest;
    request(params: Readonly<Record<string, unknown>>, sampled: PictureStatistics): StageRequest;
  };
}

const IMAGE = { input: 'in_image', output: 'out_image' } as const;
/** The images of a Channel combination in their order, R first, each with its weight. */
const COMBINED = [
  { label: 'R', weight: 'kR' },
  { label: 'G', weight: 'kG' },
  { label: 'B', weight: 'kB' },
] as const;
/** What the image arriving at a Split is called in a drawing of Pixel math whose images are its channels (no expression can name it). */
const ARRIVING = '#split';
const MASK = 'in_mask';
/** A stretch's stars, carried through it (stretchstars.ts). */
const STARS = { input: STARS_IN, output: STARS_OUT } as const;

/**
 * Throws what building the commands of a step of a Siril tool throws (shared/src/tool/sirilscript.ts), for an
 * image like the one arriving: where Siril cannot do what the settings ask, the step itself fails so.
 */
function runnable(
  tool: typeof GHT | typeof MTF | typeof RMGREEN | typeof SATU,
  params: Readonly<Record<string, unknown>>,
  arriving: PictureStatistics,
): void {
  sirilScript(tool, params, {
    connected: new Set([IMAGE.input]),
    image: { width: 1, height: 1, channels: arriving.channels.length },
    statistics: arriving.channels,
  });
}

const STAGES: Readonly<Record<string, LiveStage>> = {
  [GHT.id]: {
    ...IMAGE,
    mask: MASK,
    stars: STARS,
    readsStatistics: (params) => needsStatistics(GHT, params),
    request(params, arriving) {
      runnable(GHT, params, arriving);
      // (the automatic black point and stretch, found from the image arriving as the worker finds them)
      return stage('ghs', resolvedGhs(ghsSettingsOf(params), arriving.channels));
    },
  },
  [MTF.id]: {
    ...IMAGE,
    stars: STARS,
    request(params, arriving) {
      runnable(MTF, params, arriving);
      return stage('histogram', mtfSettingsOf(params));
    },
  },
  [ASINH.id]: {
    ...IMAGE,
    mask: MASK,
    stars: STARS,
    request: (params) => stage('arcsinh', arcsinhSettingsOf(params)),
  },
  [CURVES.id]: {
    ...IMAGE,
    mask: MASK,
    stars: STARS,
    request: (params) => stage('curves', curvesSettingsOf(params)),
  },
  [RMGREEN.id]: {
    ...IMAGE,
    mask: MASK,
    request(params, arriving) {
      runnable(RMGREEN, params, arriving);
      return stage('rmgreen', removeGreenSettingsOf(params));
    },
  },
  [SATU.id]: {
    ...IMAGE,
    mask: MASK,
    readsWhole: (params) => saturationSettingsOf(params).backgroundFactor !== 0,
    request(params, arriving, whole) {
      runnable(SATU, params, arriving);
      const settings = saturationSettingsOf(params);
      if (settings.backgroundFactor === 0) return stage('saturation', saturationDrawing(settings, undefined));
      // (the threshold is of the green of the whole image arriving, as Siril works its statistics out, which a
      // step drawn after another does not have)
      const green = whole?.channels[1];
      if (!whole || !green)
        throw new Error(
          'The background threshold is worked out from the whole image arriving: generate the step before this one, or set the background factor to 0',
        );
      return stage('saturation', saturationDrawing(settings, greenStatistics({ values: green, width: whole.width, height: whole.height })));
    },
  },
  [PM.id]: {
    ...IMAGE,
    mask: MASK,
    // (I2 to I10, each read as it is beside the image arriving: a palette made of two stretched channels)
    others: PM_IMAGES.filter((image) => image.port !== IMAGE.input).map((image) => image.port),
    readsWhole: (params) => statisticsUsed(pmSettingsOf(params)).length > 0,
    request(params, arriving, whole, others = [], _at, views, via = 0) {
      const settings = pmSettingsOf(params);
      // (with a Split before it drawn as part of it, its images are channels of what arrives at the Split, named
      // apart from them: PmDrawing.views)
      const viewed = Object.entries(views ?? {});
      // every image (I1 to I10): the one arriving at its place, the others in theirs
      const rest = [...others];
      const slots: (PictureStatistics | undefined)[] =
        viewed.length > 0 ? [] : PM_IMAGES.map((_, index) => (index === via ? arriving : rest.shift()));
      const own = PM_IMAGES[via]?.name ?? 'I1';
      const named = viewed.length > 0 ? ARRIVING : own;
      const images: Record<string, { channels: number }> =
        viewed.length > 0
          ? Object.fromEntries(viewed.map(([name]) => [name, { channels: 1 }]))
          : Object.fromEntries(
              slots.flatMap((one, index) => (one === undefined ? [] : [[PM_IMAGES[index]?.name ?? '', { channels: one.channels.length }]])),
            );
      // what Siril would refuse, the step fails with
      const error = pmError(settings, { connected: new Set(Object.keys(images)), images });
      if (error !== undefined) throw new Error(error);
      // (the result has the channels the formulas make: three expressions on grey images make a colour one)
      const made = resultChannels(settings, images, namedImages(settings));
      if (viewed.length > 0 && made !== arriving.channels.length)
        throw new Error('Three expressions make a colour image of a grey one: generate the step');
      // a statistic is of the whole image arriving, worked out from every pixel of it as Siril works it out (kept for the image)
      const statistics: Record<string, number> = {};
      const uses = statisticsUsed(settings);
      if (uses.length > 0 && !whole)
        throw new Error('A statistic of an image is worked out from the whole image arriving: generate the step before this one');
      // (and of no other image: of those only the picture is had here)
      if (viewed.length === 0 && uses.some((use) => use.image !== own))
        throw new Error('A statistic of another image than the one that changes is worked out from the whole of it: generate the step');
      for (const use of uses) {
        const channel = views && Object.hasOwn(views, use.image) ? views[use.image] : undefined;
        const of = channel === undefined ? (whole?.channels ?? []) : [whole?.channels[channel]].flatMap((one) => (one ? [one] : []));
        of.forEach((values, index) => {
          const value = whole && sirilStatistic({ values, width: whole.width, height: whole.height }, use.statistic);
          if (value !== undefined && value !== null) statistics[statisticKey(use.image, index, use.statistic)] = value;
        });
      }
      if (viewed.length > 0)
        return stage('pixelMath', {
          settings,
          names: [named],
          counts: { [named]: arriving.channels.length },
          statistics,
          views: Object.fromEntries(viewed.map(([name, channel]) => [name, { image: ARRIVING, channel }])),
        });
      // (the drawing's images: the one arriving first, then the others in their order)
      const names = Object.keys(images);
      const ordered = [own, ...names.filter((name) => name !== own)];
      const counts = Object.fromEntries(ordered.map((name) => [name, images[name]?.channels ?? 1]));
      return stage('pixelMath', { settings, names: ordered, counts, statistics }, made === arriving.channels.length ? undefined : made);
    },
  },
  // (Pixel math's kernel on the blend's expression, as the step's own picture draws it: blend-step.ts)
  [BLEND.id]: {
    input: 'in_a',
    output: 'out_image',
    others: BLEND_SLOTS.slice(1).map((slot) => `in_${slot}`),
    request(params, arriving, _whole, others = [], _at, _views, via = 0) {
      // every slot's image (A to H): the one arriving at its place, the others in theirs
      const rest = [...others];
      const slots: (PictureStatistics | undefined)[] = BLEND_SLOTS.map((_, index) => (index === via ? arriving : rest.shift()));
      const names = slots.map((one, index) => (one === undefined ? undefined : `I${index + 1}`));
      if (names[0] === undefined) throw new Error('A blend needs an image on A');
      if (names[1] === undefined) throw new Error('A blend needs an image on B');
      const counts: Record<string, number> = {};
      slots.forEach((one, index) => {
        if (one !== undefined) counts[`I${index + 1}`] = one.channels.length;
      });
      // (the drawing's images: the one arriving first, then the others in their order)
      const ordered = [names[via], ...names.filter((_, index) => index !== via)].flatMap((name) => (name === undefined ? [] : [name]));
      const settings = pmSettingsOf({ expression: blendExpression(blendSettingsOf(params), names) });
      // (a grey image blended with a colour one is in colour)
      const made = resultChannels(
        settings,
        Object.fromEntries(ordered.map((name) => [name, { channels: counts[name] ?? 1 }])),
        namedImages(settings),
      );
      return stage(
        'pixelMath',
        { settings, names: ordered, counts, statistics: {}, clip: true },
        made === arriving.channels.length ? undefined : made,
      );
    },
  },
  // (a combination as a formula for each channel: the image on a port times its weight, cut off at white as the
  // step cuts it, and nothing for a channel with no image: sirilscript.ts `channelFiles`, combination/render.ts)
  [RGBCOMP.id]: {
    input: 'in_r',
    output: 'out_image',
    others: ['in_g', 'in_b'],
    request(params, arriving, _whole, others = [], _at, _views, via = 0) {
      const rest = [...others];
      const slots: (PictureStatistics | undefined)[] = COMBINED.map((_, index) => (index === via ? arriving : rest.shift()));
      const counts: Record<string, number> = {};
      const expressions = COMBINED.map(({ label, weight }, index) => {
        const one = slots[index];
        if (one === undefined) return '0';
        if (one.channels.length !== 1) throw new Error(`The image on ${label} is in colour: Siril takes an image of one channel there`);
        counts[`I${index + 1}`] = 1;
        const factor = params[weight];
        return `I${index + 1}*${sirilNumber(typeof factor === 'number' && Number.isFinite(factor) ? Math.max(0, factor) : 1)}`;
      });
      const names = COMBINED.map((_, index) => `I${index + 1}`);
      // (the drawing's images: the one arriving first, then the others in their order)
      const ordered = [names[via], ...names.filter((_, index) => index !== via)].flatMap((name) =>
        name !== undefined && counts[name] !== undefined ? [name] : [],
      );
      const settings = pmSettingsOf({
        singleExpression: false,
        expressionRed: expressions[0],
        expressionGreen: expressions[1],
        expressionBlue: expressions[2],
      });
      return stage('pixelMath', { settings, names: ordered, counts, statistics: {}, clip: true }, 3);
    },
  },
  [FLATTEN.id]: {
    ...IMAGE,
    // (its large scales are of the whole image arriving)
    readsWhole: () => true,
    request(params, arriving, whole, _others, at = WHOLE_IMAGE) {
      if (!whole) throw new Error('The large scales are of the whole image arriving: generate the step before this one');
      const settings = flattenSettingsOf(params);
      const scales = whole.channels.map((channel) => scalesOf(channel, whole.width, whole.height, settings.sigma));
      return stage('flatten', { key: `${imageKey(whole)}:${settings.sigma}`, share: settings.share, scales, place: at });
    },
  },
  [COLORIZE.id]: {
    ...IMAGE,
    request(params, arriving) {
      if (arriving.channels.length === 2) throw new Error('The image has two channels: Colourize takes a greyscale image or a colour one');
      return stage('colorize', colorizeSettingsOf(params), 3);
    },
  },
  [NEUTRALIZE.id]: {
    ...IMAGE,
    // (its backgrounds are of the whole image arriving, in a region of it)
    readsWhole: () => true,
    request(params, arriving, whole) {
      if (arriving.channels.length !== 3)
        throw new Error('Background neutralization takes a colour image: a grey one has no colour to neutralize');
      if (!whole) throw new Error('The background is measured in a region of the whole image arriving: generate the step before this one');
      return stage('neutralize', neutralDrawing(whole, neutralizeSettingsOf(params)));
    },
    // (after another step: its backgrounds are the medians of the background's pixels of that step's result)
    measured: {
      sample: (params, at) => stage('neutralSample', neutralSample(neutralizeSettingsOf(params), at)),
      request: (params, sampled) => stage('neutralize', neutralFrom(sampled.channels, neutralizeSettingsOf(params))),
    },
  },
};

/** A number for each whole image a drawing is made from, the same while it is: what a drawing's key says of it. */
const imageKeys = new WeakMap<object, number>();
let nextImageKey = 0;
function imageKey(image: PictureValues): number {
  const at = image.channels[0] ?? image;
  let key = imageKeys.get(at);
  if (key === undefined) imageKeys.set(at, (key = ++nextImageKey));
  return key;
}

/**
 * The large scales of a channel for a blur (shared/src/tool/flatten.ts), kept for as long as the channel is: a
 * share dragged redraws without making them again, and a blur dragged makes only the blur again (the block means
 * are kept by their size).
 */
const scalesKept = new WeakMap<
  Float32Array,
  { readonly blocks: Map<number, ReturnType<typeof blockMeans>>; readonly scales: Map<number, LargeScales> }
>();
function scalesOf(channel: Float32Array, width: number, height: number, sigma: number): LargeScales {
  let kept = scalesKept.get(channel);
  if (!kept) scalesKept.set(channel, (kept = { blocks: new Map(), scales: new Map() }));
  const found = kept.scales.get(sigma);
  if (found) return found;
  const factor = Math.min(blockFactor(sigma), width, height);
  let blocks = kept.blocks.get(factor);
  if (!blocks) kept.blocks.set(factor, (blocks = blockMeans(channel, width, height, factor)));
  const made = largeScalesOfBlocks(blocks, factor, sigma);
  // (the few blurs last asked for: a drag goes through many)
  if (kept.scales.size >= 4) kept.scales.delete(kept.scales.keys().next().value ?? sigma);
  kept.scales.set(sigma, made);
  return made;
}

/** How a step of this tool is worked out live, if it can be. */
export function liveStageOf(tool: string): LiveStage | undefined {
  return Object.hasOwn(STAGES, tool) ? STAGES[tool] : undefined;
}
