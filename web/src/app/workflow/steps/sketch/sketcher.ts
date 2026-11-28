// The sketch engine, as a live picture beside a step uses it: what the step's kernel (kernels.ts) makes of the
// images arriving, worked out from every pixel of them at their full size and only then averaged down to the
// size of the picture. A curve applied to an average is not the average of the curve applied: the noise that a
// reduced copy has averaged away changes what a curve makes of each channel (a noisier red and blue lifted more
// than green turn a grey sky magenta), so a sketch of a reduced copy is not what the step will give.
//
// Where the browser has WebGPU and the kernel has a GPU version (gpu-kernels.ts), the drawing is worked out on
// the GPU (gpu-sketcher.ts), far faster; if that fails, the workers draw it and every drawing after. Otherwise,
// where the page can share memory with workers (shared-memory.ts) and the images are in it (PictureData puts a
// whole image there), every pass is split over the workers (pool.ts) and a drawing is a promise: the page stays
// free while they work. Otherwise, and once a worker has failed, it is done on the page's thread, at once.
//
// What a preview does with it, in its `draw`:
//
//     return after(this.sketcher.draw({ kernel: 'ghs', params: settings, images: [image], mask }, target), (sketched) => {
//       toRgba(sketched.shown, null, target.data);
//     });
//
// and `arriving(image, target)` for the image as it arrives, averaged down the same way (kept: it does not change).
//
// Every drawing's report also counts the samples of each channel of the result at 0 and blown, at full size
// (band.ts `tallied`, and the GPU's run pass), and `arrivingMeasured` gives the same of the image as it arrives:
// what is said of the health of the two under the picture (../live-health.ts).
//
// `drawChain` draws several steps in a row as one picture, each applied to what the one before gives at full
// size: on the GPU without that image leaving it (gpu-sketcher.ts, `keep`), on the workers from one sketcher to
// the next. What a composite shows of its result while one of its settings is dragged (composite-picture.ts).
import type { ValuedPicture } from '../live-values-picture';
import { BandMemory, reportOf, tallied, workBand, type BandDone, type Pass, type SketchJob } from './band';
import { gpuDrew, gpuFailed, gpuUsable } from './gpu';
import { GpuRefused, GpuSketcher } from './gpu-sketcher';
import type { ImagesOnGpu } from './gpu';
import type { ChannelStatistics, PictureStatistics } from '@fasterism/shared/picture/values';
import { KERNELS, type KernelName, type KernelParams } from './kernels';
import type { Kernel, Report } from './kernel';
import { channelStatistics, driveHere, driveThere, sketchPlan, type Plan, type Planned } from './plan';
import { sketchPool } from './pool';
import { reducedSize, reductionFactor } from './reduce';
import { canShare, isShared, sharedChannels } from './shared-memory';

/** A value, or a promise of it: what a drawing gives, at once on this thread or later from the workers. */
export type Maybe<T> = T | Promise<T>;

/** `then` applied to a value at once, or to a promise when it is kept. */
export function after<T, R>(value: Maybe<T>, then: (value: T) => R): Maybe<R> {
  return value instanceof Promise ? value.then(then) : then(value);
}

/** Two values, or a promise of both where either is a promise. */
export function both<A, B>(a: Maybe<A>, b: Maybe<B>): Maybe<readonly [A, B]> {
  return a instanceof Promise || b instanceof Promise ? Promise.all([a, b]) : [a, b];
}

/** What a drawing is asked for. */
export interface SketchRequest<K extends KernelName> {
  readonly kernel: K;
  readonly params: KernelParams<K>;
  /** The images, the one the step is applied to first, all of one size. */
  readonly images: readonly ValuedPicture[];
  /** The mask, at the size of the images, applied to the result as the engine applies a step's mask (masked.ts). */
  readonly mask?: readonly Float32Array[];
  readonly inverted?: boolean;
  /** How many channels the result has, if not as many as the first image. */
  readonly channels?: number;
  /** The median and MAD of each channel of the result are wanted (for a screen stretch of the picture). */
  readonly statistics?: boolean;
  /**
   * The images are a draft (draft.ts): every second pixel each way of an image of this size, whose picture of
   * `target`'s size is drawn from them. On the GPU only.
   */
  readonly full?: PictureSize;
}

/** The drawing of one step of a chain, but for the image, which is what the step before gives. */
export type ChainDrawing<K extends KernelName = KernelName> = Omit<SketchRequest<K>, 'images' | 'statistics' | 'full'>;

/**
 * One step of a chain (Sketcher.drawChain): its drawing (or for the first, the image the chain is drawn on).
 * Where what it does depends on the statistics of the image arriving at it (an automatic stretch: stages.ts
 * `readsStatistics`), `given` makes the drawing from them: the step before is then measured where its result is
 * (on the GPU, or by the workers), all five statistics of it at full size, and nothing else of it read back.
 * Otherwise it is told only how many channels the image has, and the drawing is the link itself.
 */
export type ChainLink<K extends KernelName = KernelName> = ChainDrawing<K> & {
  readonly given?: (arriving: PictureStatistics) => ChainDrawing;
  /**
   * Its images, in their order, in place of the link before's result and `others`: the result of an earlier link
   * of the chain by its index (−1: the image the chain is drawn on), or a picture loaded at that image's size. So a
   * chain is a graph: a step that reads several images worked out in the same drawing (the stars a stretch carries
   * beside its image, into a blend) is given each where it is, on the GPU or from the sketcher that drew it.
   */
  readonly inputs?: readonly ChainInput[];
  /** `given` is given the statistics of this earlier result (−1: the chain's image), not of its first image. */
  readonly givenFrom?: number;
  /**
   * The step's other images, after the one arriving (Blend's B …: stages.ts `others`), loaded at the size of the
   * image the chain is drawn on; none for a step that reads only what arrives.
   */
  readonly others?: readonly ValuedPicture[];
};

/** An image of a link of a chain: an earlier link's result by its index (−1: the chain's image), or a picture. */
export type ChainInput = number | ValuedPicture;

/** Where each link's images come from: its own `inputs`, or the link before's result and its `others`. */
function sourcesOf(link: ChainLink, index: number): readonly ChainInput[] {
  return link.inputs ?? [index - 1, ...(link.others ?? [])];
}

/** The result whose statistics a link's `given` is given. */
function statisticsSourceOf(link: ChainLink, index: number): ChainInput | undefined {
  return link.givenFrom ?? sourcesOf(link, index)[0];
}

/** The size of the picture a drawing is made for: an ImageData's, or the image's own for a result at full size. */
export interface PictureSize {
  readonly width: number;
  readonly height: number;
}

/** The image as it arrives, averaged down to the size of a picture, and what was counted of it at full size (band.ts `tallied`). */
export interface Arrived {
  readonly shown: readonly Float32Array[];
  readonly report: Report;
}

export interface Sketched extends Planned {
  /** The result, averaged down to the size of the picture: the sketcher's own, until the next drawing. */
  readonly shown: readonly Float32Array[];
  /**
   * Where the result is at 0 and where it is blown (band.ts `markInto`): for each pixel of the picture, the
   * share of the image's pixels it stands for that are at 0 in a channel, and the share that are blown in one.
   * The sketcher's own, until the next drawing. Absent from a sketcher that makes none (`marks: false`).
   */
  readonly marks?: readonly Float32Array[];
}

/**
 * What a step after the first of a chain is told of the image it is applied to: its size and its channels (as
 * many as `channels`, or as the image the chain is drawn on), and of its statistics only their number. The
 * values themselves are what the step before gives, on the GPU or from a sketcher of its own.
 */
function standIn(image: ValuedPicture, channels: number | undefined, measured?: readonly ChannelStatistics[]): ValuedPicture {
  const { width, height } = image.values;
  const count = channels ?? image.values.channels.length;
  const [first] = image.statistics.channels;
  const statistic = first ?? { median: 0, mad: 0, minimum: 0, maximum: 1, mean: 0 };
  return {
    values: { width, height, channels: Array.from({ length: count }, () => new Float32Array(0)) },
    statistics: {
      channels: measured ? [...measured] : Array.from({ length: count }, (_, c) => image.statistics.channels[c] ?? statistic),
      stretch: null,
    },
  };
}

/** A step's drawing on its images: from the statistics of the image it is `given` them of (`statistics`, else its first). */
function requestOf(link: ChainLink, images: readonly ValuedPicture[], statistics?: PictureStatistics): SketchRequest<KernelName> {
  const { given, others: _others, inputs: _inputs, givenFrom: _givenFrom, ...own } = link;
  const [first] = images;
  const of = statistics ?? first?.statistics;
  return { ...(given && of ? given(of) : own), images };
}

/** What the links of a chain are drawn from: the image, and what each link gave as far as it is known. */
class ChainState {
  /** How many channels each link's result has. */
  readonly channels: number[] = [];
  /** The statistics of a link's result, where they were measured. */
  readonly measured: (readonly ChannelStatistics[] | undefined)[] = [];
  constructor(
    readonly image: ValuedPicture,
    readonly links: readonly ChainLink[],
    /** Of a draft: the size of the image it is a draft of (SketchRequest.full). */
    readonly full?: PictureSize,
  ) {
    links.forEach((link, index) => {
      const [first] = sourcesOf(link, index);
      this.channels.push(link.channels ?? this.channelsOf(first));
    });
  }
  channelsOf(input: ChainInput | undefined): number {
    if (input === undefined) return this.image.values.channels.length;
    if (typeof input !== 'number') return input.values.channels.length;
    return input < 0 ? this.image.values.channels.length : (this.channels[input] ?? this.image.values.channels.length);
  }
  /** Whether a link after this one is `given` the statistics of its result. */
  wanted(index: number): boolean {
    return this.links.some((link, at) => at > index && link.given !== undefined && statisticsSourceOf(link, at) === index);
  }
  /** What a link is told of an image: the image itself, or a stand-in for an earlier result (its values are elsewhere). */
  told(input: ChainInput, values?: readonly Float32Array[]): ValuedPicture {
    if (typeof input !== 'number') return input;
    if (input < 0) return this.image;
    const stood = standIn(this.image, this.channels[input], this.measured[input]);
    return values ? { values: { ...stood.values, channels: values }, statistics: stood.statistics } : stood;
  }
  /** The drawing of a link, told its images (`values`: of each earlier result, where they are had here). */
  request(index: number, values?: (index: number) => readonly Float32Array[] | undefined): SketchRequest<KernelName> {
    const link = this.links[index];
    if (!link) throw new Error('a chain needs a step');
    const images = sourcesOf(link, index).map((input) =>
      this.told(input, typeof input === 'number' && input >= 0 ? values?.(input) : undefined),
    );
    const source = statisticsSourceOf(link, index);
    const request = requestOf(link, images, source === undefined ? undefined : this.told(source).statistics);
    return this.full ? { ...request, full: this.full } : request;
  }
}

export class Sketcher {
  private readonly memory = new BandMemory();
  private readonly kept = new Map<string, Float32Array[]>();
  private readonly sources = new WeakMap<Float32Array, number>();
  private sourceCount = 0;
  private arrived: { readonly of: Float32Array; readonly size: number; readonly made: Maybe<Arrived> } | undefined;

  private gpu: GpuSketcher | undefined;
  /** For the steps of a chain before its last: a sketcher each, which keeps what that step gives until the next drawing. */
  private readonly gpuLinks: GpuSketcher[] = [];
  private readonly links: Sketcher[] = [];

  /**
   * `gpu: false`: never on the GPU (what the GPU's drawings are compared with, in its specs). `marks: false`: where
   * the result is at 0 and blown is not wanted (a step of a chain before its last, drawn at full size).
   */
  constructor(private readonly options: { readonly gpu?: boolean; readonly marks?: boolean } = {}) {}

  /** The result of a drawing into a picture of `target`'s size. */
  draw<K extends KernelName>(request: SketchRequest<K>, target: PictureSize): Maybe<Sketched> {
    if (this.options.gpu === false || !gpuUsable() || !GpuSketcher.can(request)) return this.drawHere(request, target);
    this.gpu ??= new GpuSketcher();
    const drawn = this.gpu.draw(request, target).then((done) => {
      gpuDrew();
      return done;
    });
    return drawn.catch((err: unknown) => {
      // the GPU refused this kernel's WGSL: the workers draw it (gpu-sketcher.ts remembers); anything else, every picture
      if (err instanceof GpuRefused) console.warn('A live picture could not be worked out on the GPU; the workers work it out.', err);
      else {
        console.warn('Live pictures could not be worked out on the GPU; the workers work them out from now on.', err);
        gpuFailed(err);
      }
      return this.drawHere(request, target);
    });
  }

  /**
   * Gives up what is kept for the next drawing (the result at full size, the buffers on the GPU): for a sketcher
   * that makes one drawing and no more (live-images.ts). What its last drawing gave is then the caller's alone.
   */
  release(): void {
    this.kept.clear();
    this.arrived = undefined;
    this.gpu?.release();
    this.gpu = undefined;
    for (const link of this.gpuLinks) link.release();
    this.gpuLinks.length = 0;
    for (const link of this.links) link.release();
    this.links.length = 0;
  }

  /**
   * Several steps in a row drawn as one picture of `target`'s size: the first applied to `image`, each after it
   * to what the one before gives, every pixel at full size, and only the last averaged down. `statistics`: the
   * median and MAD of the last one's result are wanted.
   */
  drawChain(
    image: ValuedPicture,
    links: readonly ChainLink[],
    target: PictureSize,
    statistics = false,
    full?: PictureSize,
  ): Maybe<Sketched> {
    // (as far as they can be told before the steps before them are drawn: which kernels, for the GPU's say)
    const state = new ChainState(image, links, full);
    const requests = links.map((_, index) => state.request(index));
    const [only, ...more] = requests;
    if (!only) throw new Error('a chain needs a step');
    const gpu = this.options.gpu !== false && gpuUsable() && requests.every((request) => GpuSketcher.can(request));
    if (full && !gpu) throw new Error('a draft is drawn on the GPU only');
    if (more.length === 0 && !full) return this.draw({ ...only, statistics }, target);
    if (!gpu) return this.chainHere(image, links, target, statistics);
    const drawn = this.chainOnGpu(image, links, target, statistics, full).then((done) => {
      gpuDrew();
      return done;
    });
    return drawn.catch((err: unknown) => {
      if (err instanceof GpuRefused) console.warn('A live picture could not be worked out on the GPU; the workers work it out.', err);
      else {
        console.warn('Live pictures could not be worked out on the GPU; the workers work them out from now on.', err);
        gpuFailed(err);
      }
      if (full) throw err;
      return this.chainHere(image, links, target, statistics);
    });
  }

  /**
   * A chain on the GPU: each link but the last kept there at full size by a sketcher of its own (and measured
   * there, for a link after it that is `given` its statistics), and each link drawn from the results it reads
   * where they are.
   */
  private async chainOnGpu(
    image: ValuedPicture,
    links: readonly ChainLink[],
    target: PictureSize,
    statistics: boolean,
    full?: PictureSize,
  ): Promise<Sketched> {
    const state = new ChainState(image, links, full);
    const kept: (ImagesOnGpu | undefined)[] = [];
    const placed = (index: number): (ImagesOnGpu | undefined)[] =>
      (links[index] ? sourcesOf(links[index], index) : []).map((input) =>
        typeof input === 'number' && input >= 0 ? kept[input] : undefined,
      );
    for (let index = 0; index < links.length - 1; index++) {
      const sketcher = (this.gpuLinks[index] ??= new GpuSketcher());
      const done = await sketcher.keep(state.request(index), target, placed(index), state.wanted(index));
      kept[index] = done.kept;
      state.measured[index] = done.statistics;
    }
    const last = links.length - 1;
    this.gpu ??= new GpuSketcher();
    return this.gpu.draw({ ...state.request(last), statistics }, target, placed(last));
  }

  /** A chain by the workers (or on this thread): each link but the last at full size by a sketcher of its own, each drawn on the results it reads. */
  private async chainHere(image: ValuedPicture, links: readonly ChainLink[], target: PictureSize, statistics: boolean): Promise<Sketched> {
    const { width, height } = image.values;
    const state = new ChainState(image, links);
    const made: (readonly Float32Array[] | undefined)[] = [];
    const values = (index: number): readonly Float32Array[] | undefined => made[index];
    for (let index = 0; index < links.length - 1; index++) {
      const sketcher = (this.links[index] ??= new Sketcher({ gpu: false, marks: false }));
      const request = state.request(index, values);
      // (what the links before gave is in the same channels each drawing, with other values: nothing kept of them holds)
      for (const one of request.images) if (one !== image) sketcher.forget(one.values.channels);
      const done = await sketcher.draw(request, { width, height });
      made[index] = [...done.shown];
      // (for a link after it that is `given` them: all five statistics of what this one gave, by the workers)
      if (state.wanted(index)) state.measured[index] = await sketcher.measure([...done.shown], width, height);
    }
    const last = state.request(links.length - 1, values);
    if (links.length > 1) for (const one of last.images) if (one !== image) this.forget(one.values.channels);
    return this.drawHere({ ...last, statistics }, target);
  }

  /** All five statistics of each of these channels, of an image at full size: by the workers where it is shared with them. */
  private measure(channels: readonly Float32Array[], width: number, height: number): Promise<ChannelStatistics[]> {
    const job: Omit<SketchJob, 'pass'> = {
      kernel: 'histogram',
      params: [],
      source: 0,
      images: [channels],
      statistics: [],
      mask: undefined,
      inverted: false,
      result: channels,
      shown: channels,
      width,
      height,
      factor: 1,
    };
    return Promise.resolve(this.drive(channelStatistics(channels.length), job, this.sharing([channels], undefined), false));
  }

  /** Forgets what kernels kept of these channels: they hold other values now. */
  private forget(channels: readonly Float32Array[]): void {
    for (const channel of channels) this.sources.delete(channel);
  }

  /** The result of a drawing by the workers, or on this thread. */
  private drawHere<K extends KernelName>(request: SketchRequest<K>, target: PictureSize): Maybe<Sketched> {
    const [first] = request.images;
    if (!first) throw new Error('a sketch needs an image');
    const { width, height } = first.values;
    const factor = this.factor(width, height, target);
    const channels = request.channels ?? first.values.channels.length;
    const images = request.images.map((picture) => picture.values.channels);
    const shared = this.sharing(images, request.mask);
    const result = this.buffer('result', channels, width * height, shared);
    const shown = factor === 1 ? result : this.buffer('shown', channels, target.width * target.height, shared);
    const marks = this.options.marks === false ? undefined : this.buffer('marks', 2, target.width * target.height, shared);
    // (every kernel kernels.ts names takes the params it was registered with: `request` pairs them)
    const own = KERNELS[request.kernel] as Kernel<unknown>;
    const job: Omit<SketchJob, 'pass'> = {
      kernel: request.kernel,
      params: request.params,
      source: this.sourceOf(images[0]?.[0]),
      images,
      statistics: request.images.map((picture) => picture.statistics.channels),
      mask: request.mask,
      inverted: request.inverted ?? false,
      result,
      shown,
      ...(marks ? { marks } : {}),
      width,
      height,
      factor,
    };
    return after(
      this.drive(sketchPlan(own, request.params, channels, request.statistics ?? false), job, shared, own.whole === true),
      (planned) => ({
        ...planned,
        shown,
        ...(marks ? { marks } : {}),
      }),
    );
  }

  /** The image as it arrives, averaged down to the size of the picture the same way: worked out once for an image. */
  arriving(image: ValuedPicture, target: PictureSize): Maybe<readonly Float32Array[]> {
    return after(this.arrivingMeasured(image, target), (arrived) => arrived.shown);
  }

  /**
   * The image as it arrives, averaged down to the size of the picture, and how many samples of each of its
   * channels are at 0 and blown, counted at its full size in the same pass: worked out once for an image.
   */
  arrivingMeasured(image: ValuedPicture, target: PictureSize): Maybe<Arrived> {
    const { width, height, channels } = image.values;
    const factor = this.factor(width, height, target);
    const of = channels[0];
    const size = target.width * target.height;
    if (of && this.arrived?.of === of && this.arrived.size === size) return this.arrived.made;
    // (as small as its picture: itself, counted here)
    if (factor === 1) {
      const made: Arrived = { shown: channels, report: tallied(channels) };
      if (of) this.arrived = { of, size, made };
      return made;
    }
    const shared = this.sharing([channels], undefined);
    // (its own channels, not the drawing's: it is kept)
    const shown = shared ? sharedChannels(channels.length, size) : channels.map(() => new Float32Array(size));
    const job: Omit<SketchJob, 'pass'> = {
      kernel: 'histogram',
      params: [],
      source: this.sourceOf(of),
      images: [channels],
      statistics: [image.statistics.channels],
      mask: undefined,
      inverted: false,
      result: channels,
      shown,
      width,
      height,
      factor,
    };
    const made = after(
      this.drive(
        (function* (): Plan<Report> {
          return reportOf(yield { kind: 'reduce' });
        })(),
        job,
        shared,
        false,
      ),
      (report): Arrived => ({ shown, report }),
    );
    if (of) this.arrived = { of, size, made };
    // (one that failed is not kept: it is asked for again)
    if (made instanceof Promise)
      made.catch(() => {
        if (this.arrived?.made === made) this.arrived = undefined;
      });
    return made;
  }

  /** The passes of a plan, on the workers or on this thread. */
  private drive<R>(plan: Plan<R>, job: Omit<SketchJob, 'pass'>, shared: boolean, whole: boolean): Maybe<R> {
    if (!shared) return driveHere(plan, (pass: Pass): readonly BandDone[] => [workBand({ ...job, pass }, 0, job.height, this.memory)]);
    const pool = sketchPool();
    return driveThere(plan, (pass) => pool.run({ ...job, pass }, whole && pass.kind === 'run'));
  }

  /** Whether the workers can work on these: memory is shared with them, and the images and the mask are in it. */
  private sharing(images: readonly (readonly Float32Array[])[], mask: readonly Float32Array[] | undefined): boolean {
    return canShare() && !sketchPool().broken && images.every(isShared) && (mask === undefined || isShared(mask));
  }

  /** The factor an image of this size is averaged down by to a picture of `target`'s size (1 for the same size). */
  private factor(width: number, height: number, target: PictureSize): number {
    if (target.width === width && target.height === height) return 1;
    const factor = reductionFactor(width, height);
    const size = reducedSize(width, height, factor);
    if (size.width !== target.width || size.height !== target.height) throw new Error('the canvas is not the size of the picture');
    return factor;
  }

  /** Channels kept from one drawing to the next, by what they are for: an image at full size is tens of MB. */
  private buffer(name: string, count: number, length: number, shared: boolean): Float32Array[] {
    let found = this.kept.get(name);
    if (!found || found.length !== count || found[0]?.length !== length || isShared(found) !== shared) {
      found = shared ? sharedChannels(count, length) : Array.from({ length: count }, () => new Float32Array(length));
      this.kept.set(name, found);
    }
    return found;
  }

  /** A number for the images a channel is of, for what kernels keep of them between drawings. */
  private sourceOf(channel: Float32Array | undefined): number {
    if (!channel) return 0;
    let id = this.sources.get(channel);
    if (id === undefined) this.sources.set(channel, (id = ++this.sourceCount));
    return id;
  }
}
