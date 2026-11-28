import { signal } from '@angular/core';
import { healthFindings, healthOf, type HealthFinding, type ImageHealth } from '@fasterism/shared/picture/health';
import type { ValuedPicture } from './live-values-picture';
import { tallyNames } from './sketch/band';
import type { Report } from './sketch/kernel';
import type { Arrived, Maybe, PictureSize, Sketcher } from './sketch/sketcher';

/**
 * Of a block of the picture, about so many pixels are looked at for its median (shared: blockMedians): the map
 * is made again with every drawing, on the page's own thread.
 */
const BLOCK_SAMPLES = 256;

/** The share of each channel's samples at 0 and blown, from what a drawing counted of an image of `pixels` pixels (band.ts `tallied`). */
function tallyOf(report: Report, channels: number, pixels: number): { readonly atZero: number[]; readonly blown: number[] } {
  const share = (name: string): number => (pixels > 0 ? (report[name] ?? 0) / pixels : 0);
  const all = Array.from({ length: channels }, (_, c) => tallyNames(c));
  return { atZero: all.map((names) => share(names.zero)), blown: all.map((names) => share(names.blown)) };
}

/**
 * Where the result of a drawing is crushed and where it is blown, for the picture to show: for each pixel of the
 * picture (`width` × `height`), how strongly to mark it, 0 (none of the image's pixels it stands for) to 255.
 */
export interface HealthMarks {
  readonly width: number;
  readonly height: number;
  readonly crushed: Uint8Array;
  readonly blown: Uint8Array;
}

/**
 * A plane of shares (band.ts `markInto`) as strengths of a mark: the square root of the share, so that one
 * pixel in a block of sixteen is seen, and a block that is all of it is solid. A copy: the plane is the sketcher's.
 */
function strengths(plane: Float32Array | undefined, length: number): Uint8Array {
  const out = new Uint8Array(length);
  if (plane) for (let i = 0; i < length; i++) out[i] = Math.round(255 * Math.sqrt(Math.min(1, Math.max(0, plane[i] ?? 0))));
  return out;
}

/** The health of what a drawing gave (or of the image as it arrived): `shown` is it at the size of the picture. */
function healthOfDrawing(
  drawn: { readonly shown: readonly Float32Array[]; readonly report: Report },
  target: PictureSize,
  pixels: number,
  linear: boolean,
): ImageHealth {
  return healthOf(
    tallyOf(drawn.report, drawn.shown.length, pixels),
    { width: target.width, height: target.height, channels: drawn.shown },
    linear,
    BLOCK_SAMPLES,
  );
}

/**
 * What a live picture says of the health of what it shows (shared/src/picture/health.ts), kept up with every
 * drawing: how much of the result is blown and crushed, held against the image as it arrived at the step, and
 * of a stretched result where its sky and its subject sit. A preview has one beside its sketcher, tells it of
 * each drawing of the result, and hands `findings` to its picture:
 *
 *     private readonly health = new LiveHealth(this.sketcher);
 *     …
 *     return after(sketched, (done) => {
 *       toRgba(done.shown, stretch, target.data);
 *       this.health.drawn(image, done, target, stretch !== null);
 *     });
 *     …
 *     <app-live-values-picture … [health]="health" />
 *
 * The picture shows `findings` in a row of tags, and while the pointer is on Blown or Crushed, `marks` over
 * itself: where those pixels are, as the drawing said (band.ts `markInto`, the GPU's run pass).
 *
 * Blown and crushed are counted at the image's full size by the drawing itself (the workers' passes and the
 * GPU's), and the sky and the subject are read off the picture it gave; of the image arriving the same, in the
 * pass that averages it down for the held picture (Sketcher.arrivingMeasured), once for an image.
 */
export class LiveHealth {
  /** What to say under the picture; undefined until a drawing has been told of, and while the image as it arrives is shown. */
  readonly findings = signal<readonly HealthFinding[] | undefined>(undefined);
  /** Where the result drawn last is crushed and where blown; undefined where `findings` is, and of a drawing that made none. */
  readonly marks = signal<HealthMarks | undefined>(undefined);
  /** The health of the image as it arrived, of the image and the picture size it was worked out for. */
  private arrived:
    { readonly of: Float32Array | undefined; readonly size: number; readonly health: Maybe<ImageHealth | undefined> } | undefined;
  /** The drawing told of last: one whose arriving image comes later than a newer drawing says nothing. */
  private latest = 0;

  constructor(private readonly sketcher: Sketcher) {}

  /**
   * A drawing of the result is done. `image`: the image the step is applied to, as loaded. `linear`: the result
   * is a linear image (it is shown through a screen stretch), of which only blown and crushed are said. `drawn`:
   * how many pixels the drawing was made of, where not as many as the image has (a draft, of every second pixel
   * each way: sketch/draft.ts), what its counts are shares of.
   */
  drawn(
    image: ValuedPicture,
    done: { readonly shown: readonly Float32Array[]; readonly report: Report; readonly marks?: readonly Float32Array[] },
    target: PictureSize,
    linear: boolean,
    drawn?: number,
  ): void {
    const turn = ++this.latest;
    const length = target.width * target.height;
    this.marks.set(
      done.marks && done.marks.length >= 2
        ? { width: target.width, height: target.height, crushed: strengths(done.marks[0], length), blown: strengths(done.marks[1], length) }
        : undefined,
    );
    const pixels = drawn ?? image.values.width * image.values.height;
    // (worked out now: the drawing's picture is the sketcher's own, and holds something else after the next one)
    const health = healthOfDrawing(done, target, pixels, linear);
    const before = this.arriving(image, target);
    const say = (arriving: ImageHealth | undefined): void => {
      if (turn === this.latest) this.findings.set(healthFindings(health, arriving));
    };
    if (before instanceof Promise) before.then(say, () => say(undefined));
    else say(before);
  }

  /** The image as it arrives is what is shown (the picture is held, or the step shows its "before"): nothing is said of it. */
  cleared(): void {
    this.latest++;
    this.findings.set(undefined);
    this.marks.set(undefined);
  }

  private arriving(image: ValuedPicture, target: PictureSize): Maybe<ImageHealth | undefined> {
    const of = image.values.channels[0];
    const size = target.width * target.height;
    const kept = this.arrived;
    if (kept && kept.of === of && kept.size === size) return kept.health;
    const pixels = image.values.width * image.values.height;
    const linear = image.statistics.stretch !== null;
    const from = (arrived: Arrived): ImageHealth => healthOfDrawing(arrived, target, pixels, linear);
    let measured: Maybe<Arrived>;
    try {
      measured = this.sketcher.arrivingMeasured(image, target);
    } catch {
      return undefined;
    }
    const health = measured instanceof Promise ? measured.then(from, () => undefined) : from(measured);
    this.arrived = { of, size, health };
    return health;
  }
}
