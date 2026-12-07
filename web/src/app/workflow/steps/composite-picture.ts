import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { autoStretch, toRgba } from '@fasterism/shared/picture/stretch';
import type { PictureStatistics, PictureValues } from '@fasterism/shared/picture/values';
import { maskInverted } from '@fasterism/shared/tool/mask';
import { starsLuminanceOf, starsProblem } from '@fasterism/shared/tool/stretchstars';
import { DEFAULT_MTF } from '@fasterism/shared/tool/mtf';
import type { ChainRef, ChainStep, LiveChain } from './live-arriving';
import { LiveHealth } from './live-health';
import { LiveValuesPicture, type ValuedPicture } from './live-values-picture';
import { PictureData } from './picture-values';
import { displayStretch } from './pixelmath/render';
import type { KernelName, KernelParams } from './sketch/kernels';
import { after, Sketcher, type ChainDrawing, type ChainInput, type ChainLink, type Maybe } from './sketch/sketcher';
import { liveStageOf, type StageRequest } from './sketch/stages';
import { DRAFT_STRIDE, draftable, draftPicture, draftValues } from './sketch/draft';
import { gpuUsable } from './sketch/gpu';
import { WHOLE_IMAGE, type Placement } from '@fasterism/shared/tool/flatten';

/** The image the first step of the chain is applied to, as loaded, and the mask of each step (undefined: none). */
export interface Source {
  readonly image: ValuedPicture;
  readonly masks: readonly (readonly Float32Array[] | undefined)[];
  /** Each step's other images (Blend's B …), in its order: undefined for an input not connected, or one that is a step of the chain. */
  readonly others: readonly (readonly (ValuedPicture | undefined)[])[];
  /** Each step's image where that is a picture and not the step before (ChainStep.flow), and its stars where they are one (ChainStep.stars). */
  readonly flows: readonly (ValuedPicture | undefined)[];
  readonly stars: readonly (ValuedPicture | undefined)[];
  /** Where the image's pixels are in the whole image, where the image does not say (a draft: every second pixel of it). */
  readonly place?: Placement;
}

/**
 * What a composite step gives, redrawn while a setting it shows is being changed: the picture beside the
 * composite that follows its sliders through every step inside between the setting and the result, where each
 * of them can be worked out in the browser (sketch/stages.ts). `chain` says what it is drawn from
 * (StepStatuses.liveGiving): the steps from the one whose setting is dragged to the one that gives the result,
 * with their settings as dragged, and the image arriving at the first.
 *
 * They are drawn as one picture (Sketcher.drawChain): every pixel at full size through each step in turn and
 * averaged down at the end, as a step's own live picture is, and on the GPU without the image between two steps
 * leaving it. So it is as quick as the live picture of one step. A step after the first whose settings depend on
 * the statistics of what arrives at it (an automatic stretch, a formula with med(I1): stages.ts `readsStatistics`)
 * is drawn from the statistics of the step before's result, found where that result is (on the GPU, or by the
 * workers) as the engine finds them for a picture. The first step is given the whole image it is applied to
 * where what it does is found from it (a formula's med(I1), Saturation's threshold, the backgrounds of a
 * neutralization: stages.ts `readsWhole`), fetched at full size even while the picture is zoomed in; a step after
 * the first is never one that needs it (live-arriving.ts `liveChain`), but for a Background neutralization, whose
 * backgrounds are measured in the step before's result where that is (`linksOf`, stages.ts `measured`).
 *
 * It is shown as the engine will show the result: through a screen stretch if the workflow says it is linear, or
 * where it does not say and the image arriving was shown stretched, if it looks linear. Pressing on the picture
 * shows the image as it arrives at the first of the steps. Under it is said how much of the result is blown and
 * crushed, held against that image, and where its sky and its subject sit (live-health.ts).
 */
@Component({
  selector: 'app-composite-picture',
  imports: [LiveValuesPicture],
  styles: `
    :host {
      display: block;
    }
  `,
  template: `
    <app-live-values-picture
      [urls]="urls()"
      [read]="read()"
      [draw]="draw()"
      [health]="health"
      [warning]="failed()"
      [hint]="hint()"
      [held]="held()"
    />
  `,
})
export class CompositePicture {
  /** What the composite's result is drawn from. */
  readonly chain = input.required<LiveChain>();
  /** What the first step of what is drawn is called: said where the picture shows the image as it arrives there. */
  readonly first = input('the first step');

  /** The chain, the same while its steps and image are. */
  private readonly drawn = computed(() => this.chain(), {
    equal: (a, b) => a.image === b.image && JSON.stringify(a.steps) === JSON.stringify(b.steps),
  });
  /** The masks the steps have, in their order: what is loaded besides the image. */
  private readonly masks = computed(() => this.drawn().steps.flatMap((step) => (step.mask === undefined ? [] : [step.mask])));
  /** The other images the steps read (Blend's B …), in their order: loaded after the masks, at the image's size and crop. */
  private readonly others = computed(() =>
    this.drawn().steps.flatMap((step) => (step.others ?? []).flatMap((other) => (other === undefined ? [] : [other]))),
  );
  /** The images of steps whose image or stars come from elsewhere than the chain (ChainStep.flow, .stars): loaded after the others. */
  private readonly flowsAndStars = computed(() =>
    this.drawn().steps.flatMap((step) => [step.flow, step.stars].flatMap((one) => (typeof one === 'string' ? [one] : []))),
  );
  protected readonly urls = computed(() => [this.drawn().image, ...this.masks(), ...this.others(), ...this.flowsAndStars()]);
  protected readonly read = computed(() => {
    const steps = this.drawn().steps;
    const maskCount = this.masks().length;
    return ([image, ...rest]: readonly ValuedPicture[]): Source => {
      if (!image) throw new Error('no picture');
      const masks = rest.slice(0, maskCount);
      const loaded = rest.slice(maskCount);
      let next = 0;
      let other = 0;
      const masked = steps.map((step) => (step.mask === undefined ? undefined : masks[next++]?.values.channels));
      const others = steps.map((step) => (step.others ?? []).map((address) => (address === undefined ? undefined : loaded[other++])));
      const flows: (ValuedPicture | undefined)[] = [];
      const stars: (ValuedPicture | undefined)[] = [];
      for (const step of steps) {
        flows.push(typeof step.flow === 'string' ? loaded[other++] : undefined);
        stars.push(typeof step.stars === 'string' ? loaded[other++] : undefined);
      }
      return { image, masks: masked, others, flows, stars };
    };
  });
  protected readonly hint = computed(() => `Hold to see the image as it arrives at ${this.first()}`);
  protected readonly held = computed(() => `As it arrives at ${this.first()}.`);
  /** Why the last drawing is not of the result (a step would fail with these settings); undefined if it is. */
  protected readonly failed = signal<string | undefined>(undefined);

  private readonly data = inject(PictureData);
  /** The address of the image the first step is applied to, where that step needs it whole (stages.ts `readsWhole`). */
  private readonly wholeWanted = computed(() => {
    const { image, steps } = this.drawn();
    const [first] = steps;
    return first && liveStageOf(first.tool)?.readsWhole?.(first.params) === true ? image : undefined;
  });
  /** That image at its full size, once fetched. */
  private readonly whole = signal<{ readonly url: string; readonly values: PictureValues } | undefined>(undefined);

  constructor() {
    effect(() => {
      const url = this.wholeWanted();
      if (url === undefined || untracked(this.whole)?.url === url) return;
      this.data.whole(url).then(
        (values) => {
          if (this.wholeWanted() === url) this.whole.set({ url, values });
        },
        (error: unknown) =>
          this.failed.set(`${error instanceof Error ? error.message : String(error)}: the picture shows the image as it arrives.`),
      );
    });
  }

  /**
   * Whether the picture is drawn at full size: not while the chain changes (a slider moving), when every second
   * pixel each way is drawn (sketch/draft.ts), a quarter of the work; again at full size once it has rested for
   * `SETTLE_MS`.
   */
  private readonly fine = signal(true);
  private settling: ReturnType<typeof setTimeout> | undefined;
  private readonly settles = effect((onCleanup) => {
    this.drawn();
    untracked(() => this.fine.set(false));
    clearTimeout(this.settling);
    this.settling = setTimeout(() => this.fine.set(true), SETTLE_MS);
    onCleanup(() => clearTimeout(this.settling));
  });

  private readonly sketcher = new Sketcher();
  /** What is said of the health of the result under the picture, held against the image arriving at the first step (live-health.ts). */
  protected readonly health = new LiveHealth(this.sketcher);
  protected readonly draw = computed(() => {
    const { steps } = this.drawn();
    const last = steps.at(-1);
    const wanted = this.wholeWanted();
    const had = this.whole();
    const whole = wanted !== undefined && had?.url === wanted ? had.values : undefined;
    const fine = this.fine();
    return (arrived: Source, target: ImageData, comparing: boolean): Maybe<void> => {
      // (while a slider moves: a draft, where the images are reduced for the picture by an even factor and the
      // first step needs nothing of the whole image)
      const drafting =
        !fine &&
        wanted === undefined &&
        gpuUsable() &&
        arrived.image.place === undefined &&
        draftable(arrived.image.values.width, arrived.image.values.height, target);
      const { image, masks, others, flows, stars } = drafting ? draftSource(arrived) : arrived;
      const own = arrived.image;
      const arriving = (): Maybe<void> =>
        after(this.sketcher.arriving(own, target), (shown) => toRgba(shown, own.statistics.stretch, target.data));
      if (comparing || !last) return arriving();
      if (wanted !== undefined && whole === undefined) {
        // (until the whole image is had: it is fetched once, and the picture drawn again then)
        this.health.cleared();
        return arriving();
      }
      const failed = (error: unknown): Maybe<void> => {
        this.health.cleared();
        this.failed.set(`${error instanceof Error ? error.message : String(error)}: the picture shows the image as it arrives.`);
        return arriving();
      };
      let links: ChainLink[];
      try {
        // (those after the first are told the channels of the image they read, and nothing else of it: linksOf)
        const channels: PictureStatistics = { channels: image.statistics.channels, stretch: null };
        links = linksOf(steps, { image, masks, others, flows, stars }, channels, whole);
      } catch (error) {
        return failed(error);
      }
      // the screen stretch it is shown through, and whether the median and MAD of the result are wanted for it
      const linear = last.kind === 'linear' || (last.kind === 'unknown' && image.statistics.stretch !== null);
      let sketched: ReturnType<Sketcher['drawChain']>;
      try {
        sketched = this.sketcher.drawChain(image, links, target, linear, drafting ? own.values : undefined);
      } catch (error) {
        return failed(error);
      }
      const shown = after(sketched, (done) => {
        this.failed.set(undefined);
        const measured = done.statistics ?? [];
        const stretch = !linear ? null : last.kind === 'linear' ? autoStretch(measured) : displayStretch(measured);
        toRgba(done.shown, stretch, target.data);
        // (a draft's counts are of its own pixels: shares of as many)
        this.health.drawn(own, done, target, stretch !== null, drafting ? image.values.width * image.values.height : undefined);
      });
      // (a step that fails on what arrives at it, found only once the step before is drawn: said, as above)
      return shown instanceof Promise ? shown.catch(failed) : shown;
    };
  });
}

/** How long the chain must stay the same before the picture is drawn again at full size, in milliseconds. */
const SETTLE_MS = 150;

/** What a draft is drawn from (sketch/draft.ts): every image and mask at every second pixel each way. */
function draftSource(source: Source): Source {
  const thin = (picture: ValuedPicture | undefined): ValuedPicture | undefined => picture && draftPicture(picture);
  const { width, height } = source.image.values;
  return {
    image: draftPicture(source.image),
    place: { left: 0, top: 0, step: DRAFT_STRIDE },
    masks: source.masks.map((mask) => mask && draftValues({ width, height, channels: [...mask] }).channels),
    others: source.others.map((others) => others.map(thin)),
    flows: source.flows.map(thin),
    stars: source.stars.map(thin),
  };
}

/**
 * The links the sketch engine draws for the steps of a chain (live-arriving.ts `liveChain`): one for each step, on
 * the images it reads where they are (an earlier link's result, or a picture), and, for a stretch whose stars a
 * step reads, three more after it that give them its curve as the worker does (shared/src/tool/stretchstars.ts):
 * the image with the stars screened onto it, the stretch drawn again on that with the numbers found from the
 * image, and the stars that screened onto the stretched image give it.
 */
export function linksOf(
  steps: readonly ChainStep[],
  source: Source,
  channels: PictureStatistics,
  whole: PictureValues | undefined,
): ChainLink[] {
  const links: ChainLink[] = [];
  const main: number[] = [];
  const flowOf: ChainInput[] = [];
  const drawings: ChainLink[] = [];
  const lanes = new Map<number, number>();
  // (how many channels each link's result has: its own `channels`, else as many as its first image, as
  // Sketcher.drawChain counts them; a Colourize, or a blend of a grey image with a colour one, makes three of one)
  const counts: number[] = [];
  const countOf = (input: ChainInput | undefined): number =>
    input === undefined || input === -1
      ? source.image.values.channels.length
      : typeof input === 'number'
        ? (counts[input] ?? source.image.values.channels.length)
        : input.values.channels.length;
  // (what a step is told of an image that is a step of the chain: its channels, and nothing else of it)
  const toldOf = (input: ChainInput): PictureStatistics => {
    const count = countOf(input);
    const [first] = channels.channels;
    if (count === channels.channels.length || !first) return channels;
    return { channels: Array.from({ length: count }, (_, c) => channels.channels[c] ?? first), stretch: null };
  };
  const told = (input: ChainInput): ValuedPicture => ({ values: source.image.values, statistics: toldOf(input) });
  const push = (link: ChainLink): number => {
    counts.push(link.channels ?? countOf(link.inputs?.[0]));
    return links.push(link) - 1;
  };
  const inputOf = (ref: ChainRef): number => (ref.stars ? laneOf(ref.step) : (main[ref.step] ?? -1));
  const laneOf = (index: number): number => {
    const known = lanes.get(index);
    if (known !== undefined) return known;
    const step = steps[index];
    const own = drawings[index];
    const image = flowOf[index];
    const result = main[index];
    if (!step || !own || image === undefined || result === undefined || step.stars === undefined)
      throw new Error('the stars of a step are read where it carries none');
    const stars: ChainInput | undefined = typeof step.stars === 'string' ? source.stars[index] : inputOf(step.stars);
    if (stars === undefined) throw new Error('the stars arriving at a step are not to be had');
    const problem = starsProblem(step.tool, step.params);
    if (problem !== undefined) throw new Error(problem);
    const screen = push({ kernel: 'stars', params: { mode: 'screen', luminance: false }, inputs: [image, stars] });
    // (the stretch as the step's own link draws it, its numbers found from the image without its stars)
    const { inputs: _inputs, others: _others, ...drawing } = own;
    const again = push({ ...drawing, inputs: [screen], ...(typeof image === 'number' && drawing.given ? { givenFrom: image } : {}) });
    const made = push({
      kernel: 'stars',
      params: { mode: 'unscreen', luminance: starsLuminanceOf(step.params) },
      inputs: [again, result, stars],
    });
    lanes.set(index, made);
    return made;
  };
  steps.forEach((step, index) => {
    const flow: ChainInput | undefined =
      step.flow === undefined
        ? index === 0
          ? -1
          : main[index - 1]
        : typeof step.flow === 'string'
          ? source.flows[index]
          : inputOf(step.flow);
    if (flow === undefined) throw new Error('the image arriving at a step is not to be had');
    const loaded = source.others[index] ?? [];
    // (the other images: a picture, or a step of the chain; for the stage, what each is)
    const inputs: ChainInput[] = [flow];
    const others = (step.others ?? []).map((_, slot) => {
      const lane = step.lanes?.[slot];
      if (lane) {
        const input = inputOf(lane);
        inputs.push(input);
        return told(input);
      }
      const picture = loaded[slot];
      if (picture) inputs.push(picture);
      return picture;
    });
    const arriving = flow === -1 ? source.image.statistics : typeof flow === 'number' ? undefined : flow.statistics;
    const stage = liveStageOf(step.tool);
    const measured = index > 0 && stage?.readsWhole?.(step.params) === true ? stage.measured : undefined;
    if (measured) {
      // (the whole image arriving is not had: what the step measures of it is drawn from the step before's
      // result, where that is, and the step's own drawing made from the statistics of that)
      const sample = push({
        ...drawingOf(measured.sample(step.params, source.place ?? source.image.place ?? WHOLE_IMAGE)),
        inputs: [flow],
      });
      const mask = source.masks[index];
      const masked = mask ? { mask, inverted: maskInverted(step.params) } : {};
      const given = (sampled: PictureStatistics): ChainDrawing => ({ ...drawingOf(measured.request(step.params, sampled)), ...masked });
      // (what it is drawn as before then: its kernel, for whether the GPU can draw it)
      let first: ChainDrawing;
      try {
        first = given(toldOf(flow));
      } catch {
        first = { kernel: 'histogram', params: DEFAULT_MTF };
      }
      const link: ChainLink = { ...first, given, givenFrom: sample };
      drawings[index] = link;
      flowOf[index] = flow;
      main[index] = push({ ...link, inputs });
      return;
    }
    const link = linkOf(
      step,
      source.masks[index],
      arriving,
      toldOf(flow),
      index === 0 ? whole : undefined,
      others,
      index === 0 ? source.image.place : undefined,
    );
    drawings[index] = link;
    flowOf[index] = flow;
    main[index] = push({ ...link, inputs });
  });
  return links;
}

/** A stage's drawing as a link of a chain has it. */
function drawingOf({ kernel, params, channels }: StageRequest): ChainDrawing {
  // (a stage pairs a kernel with the params it was registered with: stages.ts `stage`)
  return { kernel, params: params as KernelParams<KernelName>, ...(channels === undefined ? {} : { channels }) };
}

/**
 * A step of the chain as the sketch engine draws it. `arriving`: the statistics of the image it is applied to,
 * known now (the first step's), and `whole`, that image at its full size where the step needs it; otherwise a step whose drawing depends on them is made from them when the step
 * before has been drawn (ChainLink.given), and one that does not is told only the image's channels (`channels`).
 */
function linkOf(
  step: ChainStep,
  mask: readonly Float32Array[] | undefined,
  arriving: PictureStatistics | undefined,
  channels: PictureStatistics,
  whole?: PictureValues,
  others: readonly (ValuedPicture | undefined)[] = [],
  at?: Placement,
): ChainLink {
  const stage = liveStageOf(step.tool);
  if (!stage) throw new Error(`a ${step.tool} step is not worked out live`);
  const extra = others.flatMap((other) => (other === undefined ? [] : [other]));
  const withOthers = (link: ChainLink): ChainLink => (extra.length === 0 ? link : { ...link, others: extra });
  const drawing = (statistics: PictureStatistics): ChainDrawing => {
    const {
      kernel,
      params,
      channels: made,
    } = stage.request(
      step.params,
      statistics,
      whole,
      others.map((other) => other?.statistics),
      at,
      step.views,
      step.via,
    );
    return {
      kernel,
      ...(made === undefined ? {} : { channels: made }),
      // (a stage pairs a kernel with the params it was registered with: stages.ts `stage`)
      params: params as KernelParams<KernelName>,
      ...(mask ? { mask, inverted: maskInverted(step.params) } : {}),
    };
  };
  if (arriving) return withOthers(drawing(arriving));
  if (stage.readsStatistics?.(step.params) !== true) return withOthers(drawing(channels));
  // (what it is drawn as before then: its kernel, for whether the GPU can draw it)
  let first: ChainDrawing;
  try {
    first = drawing(channels);
  } catch {
    first = { kernel: 'histogram', params: DEFAULT_MTF };
  }
  return withOthers({ ...first, given: drawing });
}
