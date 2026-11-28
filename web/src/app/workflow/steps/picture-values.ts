// The real values of the images the pictures are of, for the step editors: the browser's side of
// shared/src/picture/values.ts (what is kept, and why) and shared/src/picture/stretch.ts (the arithmetic).
//
// A picture is named by its address, as StepStatuses.arriving and PreviewedStep.arriving give it. Of the image
// it is of there are three things to be had, each fetched when first asked for and not before:
//
//   values      PictureValues: the reduced image (the size of the small picture), each channel a Float32Array
//               of width × height samples in [0,1], linear if the image is;
//   histogram   PictureHistogram: 65536 counts for each channel, of the image at its full size;
//   statistics  PictureStatistics: median, MAD, minimum, maximum and mean of each channel at full size, and
//               the screen stretch the engine gave the picture (null if none).
//
// and, asked for by a sketch that works on every pixel (`whole`, `crop`), the values of the image itself at full
// size, or of a part of it, from regionValuesUrl: a whole image in memory shared with workers where it can be.
//
// How a step body gets at them, from the most to the least done for it:
//
//  - A body that extends PreviewedStep declares what it wants of the image arriving on a port, as a field:
//
//        private readonly statistics = this.arrivingStatistics('in_image');
//        private readonly histogram = this.arrivingHistogram('in_image');
//
//    Each is a signal of a Fetched: `idle` (nothing arrives, or the preview is not open), `loading`, `ready`
//    with the `value`, or `missing` (the picture was made before these were kept, or the fetch failed: the
//    step before has to be generated again). valueOf(this.statistics()) is the value or undefined.
//
//  - A sketch is an <app-live-values-picture> (live-values-picture.ts), whose `read` gets the values of the
//    whole image at full size and the statistics of each picture, and whose drawing is the sketch engine's
//    (sketch/sketcher.ts).
//
//  - Anything else asks the service: inject(PictureData).values(url) and so on give promises, and
//    fetched(() => url, (url) => service.values(url)) makes a signal of one.
//
// A picture's address may also be that of an image worked out live in place of generating the step that gives it
// (live-arriving.ts, `live:7`): every one of these is then answered from what live-images.ts works out, the
// last few of which are kept.
//
// What was fetched is kept for a while (the values of a few pictures, the rest of many): a body that is shown
// again, or two that want the same picture, fetch once.
import { computed, effect, Injectable, signal, type Signal } from '@angular/core';
import {
  decodeHistogram,
  decodeValues,
  isPictureStatistics,
  pictureHistogramUrl,
  pictureStatisticsUrl,
  pictureValuesUrl,
  type PictureHistogram,
  type PictureStatistics,
  type PictureValues,
} from '@fasterism/shared/picture/values';
import { isPictureSize, pictureSizeUrl, type PictureSize } from '@fasterism/shared/generation';
import { regionValuesUrl } from '@fasterism/shared/picture/regionstatistics';
import { apiGet } from '../../api';
import { isLiveAddress } from './live-arriving';
import { LiveImages, partOf } from './live-images';
import { cropBox, type Crop } from './picture-crop';
import { canShare, shareValues } from './sketch/shared-memory';

/** What is known of something that is fetched when it is asked for. */
export type Fetched<T> =
  /** Nothing is asked for: there is no picture, or it is not wanted now. */
  | { readonly state: 'idle' }
  | { readonly state: 'loading' }
  /** It cannot be had: the picture was made before this was kept (generating the step before again makes it), or the server did not answer. */
  | { readonly state: 'missing' }
  | { readonly state: 'ready'; readonly value: T };

const IDLE = { state: 'idle' } as const;
const LOADING = { state: 'loading' } as const;
const MISSING = { state: 'missing' } as const;

/** What was fetched, if it is there. */
export function valueOf<T>(fetched: Fetched<T>): T | undefined {
  return fetched.state === 'ready' ? fetched.value : undefined;
}

/**
 * A signal of what `load` gives for the address `url` gives: fetched anew when the address becomes another,
 * `idle` while there is none. For a field of a component (it needs an injection context).
 */
export function fetched<T>(url: () => string | undefined, load: (url: string) => Promise<T>): Signal<Fetched<T>> {
  const state = signal<Fetched<T>>(IDLE);
  // (the address itself: whatever else `url` reads changes nothing while it gives the same one)
  const address = computed(url);
  effect((onCleanup) => {
    const from = address();
    if (from === undefined) {
      state.set(IDLE);
      return;
    }
    state.set(LOADING);
    let current = true;
    onCleanup(() => (current = false));
    load(from).then(
      (value) => {
        if (current) state.set({ state: 'ready', value });
      },
      () => {
        if (current) state.set(MISSING);
      },
    );
  });
  return state.asReadonly();
}

/** The last `size` things that were asked for, by address. One that could not be had is forgotten, and asked for again the next time. */
class Recent<T> {
  private readonly kept = new Map<string, Promise<T>>();
  private readonly size: number;
  private readonly load: (url: string) => Promise<T>;

  constructor(size: number, load: (url: string) => Promise<T>) {
    this.size = size;
    this.load = load;
  }

  get(url: string): Promise<T> {
    let found = this.kept.get(url);
    this.kept.delete(url);
    if (!found) {
      const loading = this.load(url);
      found = loading;
      loading.catch(() => {
        if (this.kept.get(url) === loading) this.kept.delete(url);
      });
    }
    // (a Map keeps the order its entries were put in: the first is the one not asked for the longest)
    this.kept.set(url, found);
    for (const oldest of this.kept.keys()) {
      if (this.kept.size <= this.size) break;
      this.kept.delete(oldest);
    }
    return found;
  }
}

/** The id of a picture from its address (previewUrl): what the server knows the image by. */
function pictureIdOf(picture: string): string | undefined {
  const match = /^\/api\/pictures\/([0-9a-f]{64})$/.exec(picture);
  return match?.[1];
}

async function binary(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} is not to be had (${response.status})`);
  return response.arrayBuffer();
}

/** Values put where the workers of the live pictures can read them, where they can be had (sketch/shared-memory.ts). */
function sharedWherePossible(values: PictureValues): PictureValues {
  return canShare() ? shareValues(values) : values;
}

/**
 * Fetches what is kept beside the pictures (the header of this file). `picture` is the address of the small
 * picture: previewUrl(id), which is what PreviewedStep.arriving gives. Each promise rejects if the server has
 * none (a picture from before these were kept: 404) or gave something else.
 */
@Injectable({ providedIn: 'root' })
export class PictureData {
  // (the values of a colour picture are 5 MB: those of a combination's inputs and a few more)
  private readonly valuesKept = new Recent(8, async (url: string) => decodeValues(await binary(url)));
  private readonly histogramsKept = new Recent(24, async (url: string) => decodeHistogram(await binary(url)));
  private readonly statisticsKept = new Recent(200, (url: string) => apiGet(isPictureStatistics, url));
  private readonly sizesKept = new Recent(200, (url: string) => apiGet(isPictureSize, url));
  // (a crop is up to MOST_CROP_SAMPLES pixels: 6 MB of a colour image)
  private readonly cropsKept = new Recent(6, async (url: string) => sharedWherePossible(decodeValues(await binary(url))));
  // (a whole image at full size is tens of MB: enough for the inputs of one step, a combination's five or
  // a Pixel math step's image, mask and three others)
  private readonly wholesKept = new Recent(6, async (url: string) => sharedWherePossible(decodeValues(await binary(url))));

  // (an image worked out live is as large as one fetched whole: the one a step is given, and those it was made from)
  private readonly live = new LiveImages({ whole: (address) => this.whole(address), statistics: (address) => this.statistics(address) });
  private readonly liveKept = new Recent(3, (address: string) => this.live.workOut(address));

  /** The real values of the reduced image. */
  values(picture: string): Promise<PictureValues> {
    if (isLiveAddress(picture)) return this.liveKept.get(picture).then((worked) => worked.reduced());
    return this.valuesKept.get(pictureValuesUrl(picture));
  }

  /** The histogram of the image at its full size. */
  histogram(picture: string): Promise<PictureHistogram> {
    if (isLiveAddress(picture)) return this.liveKept.get(picture).then((worked) => worked.histogram);
    return this.histogramsKept.get(pictureHistogramUrl(picture));
  }

  /** The statistics of the image at its full size, and the screen stretch its picture was given. */
  statistics(picture: string): Promise<PictureStatistics> {
    if (isLiveAddress(picture)) return this.liveKept.get(picture).then((worked) => worked.statistics);
    return this.statisticsKept.get(pictureStatisticsUrl(picture));
  }

  /** The size of the image itself, in pixels. */
  size(picture: string): Promise<PictureSize> {
    if (isLiveAddress(picture)) return this.liveKept.get(picture).then(({ values }) => ({ width: values.width, height: values.height }));
    return this.sizesKept.get(pictureSizeUrl(picture));
  }

  /**
   * The values of a part of the image (fractions of it: picture-crop.ts) at its full size, from the image itself
   * (regionValuesUrl): what a live picture zoomed in on a part is worked out from. Rejects for an address that
   * is not a picture's.
   */
  async crop(picture: string, crop: Crop): Promise<PictureValues> {
    if (isLiveAddress(picture)) {
      // (cut from the image worked out, as the server cuts a part from an image: of the whole image's arithmetic)
      const { values } = await this.liveKept.get(picture);
      return sharedWherePossible(partOf(values, cropBox(crop, values.width, values.height)));
    }
    const id = pictureIdOf(picture);
    if (id === undefined) throw new Error(`${picture} is not the address of a picture`);
    const { width, height } = await this.size(picture);
    return this.cropsKept.get(regionValuesUrl(id, cropBox(crop, width, height)));
  }

  /** The values of the whole image at its full size, every pixel (regionValuesUrl over all of it). */
  async whole(picture: string): Promise<PictureValues> {
    if (isLiveAddress(picture)) return (await this.liveKept.get(picture)).values;
    const id = pictureIdOf(picture);
    if (id === undefined) throw new Error(`${picture} is not the address of a picture`);
    const { width, height } = await this.size(picture);
    return this.wholesKept.get(regionValuesUrl(id, { left: 0, top: 0, right: width, bottom: height }, width * height));
  }
}
