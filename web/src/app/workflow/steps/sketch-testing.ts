// For the tests of steps with a live picture: jsdom has no canvas to draw on and no frames, and the pictures
// come from a server. What stands in for them is here.
import { cropBox, type Crop } from './picture-crop';
import type { GenerationEvent } from '@fasterism/shared/generation';
import type { PictureHistogram, PictureStatistics, PictureValues } from '@fasterism/shared/picture/values';
import type { NodeId } from '@fasterism/shared/workflow/ids';
import type { PictureData } from './picture-values';

/** What was put on a canvas: the size and the bytes of the pixels. */
export interface Drawn {
  readonly width: number;
  readonly height: number;
  readonly data: number[];
}

export interface FakeCanvas {
  /** Everything put on any canvas, in order. */
  readonly put: Drawn[];
  /** Lets the frames that are waiting come: what was asked to be drawn is drawn. */
  frame(): void;
  /** Puts back what was there: for `afterEach`. */
  restore(): void;
}

/** Puts a canvas that notes what is put on it in place of jsdom's, and frames that come when told to. */
export function fakeCanvas(): FakeCanvas {
  const getContext = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext');
  const request = globalThis.requestAnimationFrame;
  const cancel = globalThis.cancelAnimationFrame;
  const frames = new Map<number, FrameRequestCallback>();
  const put: Drawn[] = [];
  let next = 0;
  globalThis.requestAnimationFrame = (callback: FrameRequestCallback): number => {
    frames.set(++next, callback);
    return next;
  };
  globalThis.cancelAnimationFrame = (id: number): void => {
    frames.delete(id);
  };
  const context = {
    createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
    putImageData: (target: { width: number; height: number; data: Uint8ClampedArray }) =>
      put.push({ width: target.width, height: target.height, data: [...target.data] }),
  };
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { configurable: true, value: () => context });
  return {
    put,
    frame: () => {
      const waiting = [...frames.values()];
      frames.clear();
      for (const callback of waiting) callback(0);
    },
    restore: () => {
      globalThis.requestAnimationFrame = request;
      globalThis.cancelAnimationFrame = cancel;
      if (getContext) Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', getContext);
    },
  };
}

/** What is kept beside one picture. */
export interface FakePicture {
  readonly values: PictureValues;
  readonly statistics: PictureStatistics;
  readonly histogram?: PictureHistogram;
  /** The image's own size: the values' size, if not given. A crop is cut from the values as they are. */
  readonly size?: { readonly width: number; readonly height: number };
}

/** The part of some values that a crop (fractions) covers, at their own resolution: what the fake gives for a crop. */
export function cutOut(values: PictureValues, crop: Crop): PictureValues {
  const { left, top, right, bottom } = cropBox(crop, values.width, values.height);
  const width = right - left;
  const height = bottom - top;
  const channels = values.channels.map((channel) => {
    const out = new Float32Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[y * width + x] = channel[(top + y) * values.width + left + x] ?? 0;
    return out;
  });
  return { width, height, channels };
}

/**
 * A PictureData that has what it is given, by the address of the picture (`/api/pictures/abc`), and nothing
 * else: to be provided in place of the real one. `asked` notes what was asked for.
 */
export function fakePictureData(
  pictures: Readonly<Record<string, FakePicture>>,
  asked: string[] = [],
): Pick<PictureData, keyof PictureData> {
  const of = (picture: string): FakePicture => {
    const found = Object.hasOwn(pictures, picture) ? pictures[picture] : undefined;
    if (!found) throw new Error(`nothing is kept beside ${picture}`);
    return found;
  };
  return {
    values: async (picture) => (asked.push(`values of ${picture}`), of(picture).values),
    whole: async (picture) => (asked.push(`whole of ${picture}`), of(picture).values),
    statistics: async (picture) => (asked.push(`statistics of ${picture}`), of(picture).statistics),
    size: async (picture) => {
      const { size, values } = of(picture);
      return size ?? { width: values.width, height: values.height };
    },
    crop: async (picture, crop) => {
      asked.push(`crop of ${picture} at ${[crop.x, crop.y, crop.w, crop.h].map((n) => Number(n.toFixed(4))).join(',')}`);
      return cutOut(of(picture).values, crop);
    },
    histogram: async (picture) => {
      asked.push(`histogram of ${picture}`);
      const { histogram } = of(picture);
      if (!histogram) throw new Error(`no histogram is kept beside ${picture}`);
      return histogram;
    },
  };
}

/** A step that was generated, as the server tells of it: with this fingerprint, giving this image on `out_image`. */
export interface GeneratedStep {
  readonly node: NodeId;
  readonly fingerprint: string;
  readonly image: string;
}

/** What the server says when these steps have been generated, each in a generation of its own: for Generations.receive (as JSON). */
export function generatedEvent(steps: readonly GeneratedStep[], now = 2000): GenerationEvent {
  return {
    type: 'snapshot',
    now,
    generations: steps.map(({ node, fingerprint, image }, index) => ({
      id: `generation_${now}_${index}`,
      path: [node],
      label: node,
      workflow: 'Test',
      status: 'completed',
      queuedAt: now - 1000,
      startedAt: now - 1000,
      finishedAt: now,
      error: null,
      steps: [
        {
          id: node,
          label: node,
          tool: node,
          fingerprint,
          status: 'completed',
          startedAt: now - 1000,
          finishedAt: now,
          message: null,
          images: { out_image: image },
        },
      ],
    })),
  };
}
