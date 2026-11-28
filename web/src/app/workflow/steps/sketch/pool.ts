// The workers that work out the live pictures (sketch.worker.ts): one per thread the machine has
// (navigator.hardwareConcurrency, 4 where it does not say), made the first time a picture needs them and shared
// by every picture after. A pass (band.ts) is split into a band of rows for each; what the bands found comes
// back in their order. Bands of different pictures' passes take their turn in each worker.
import type { BandDone, SketchJob } from './band';

/** What a worker is sent: one band of one pass. */
export interface BandMessage {
  readonly id: number;
  readonly job: SketchJob;
  readonly top: number;
  readonly bottom: number;
}

/** What it says back. */
export interface BandAnswer {
  readonly id: number;
  readonly done?: BandDone;
  /** Why the band could not be worked out, if it could not. */
  readonly error?: string;
}

/**
 * The rows of an image of `height` split into at most `count` bands of whole blocks of `factor` rows, as even as
 * they can be: [top, bottom) of each.
 */
export function bandsOf(height: number, factor: number, count: number): (readonly [number, number])[] {
  const blocks = Math.ceil(height / factor);
  const each = Math.ceil(blocks / Math.max(1, count));
  const bands: (readonly [number, number])[] = [];
  for (let block = 0; block < blocks; block += each) bands.push([block * factor, Math.min(height, (block + each) * factor)]);
  return bands;
}

interface Waiting {
  readonly resolve: (done: BandDone) => void;
  readonly reject: (error: Error) => void;
}

export class SketchPool {
  private readonly workers: Worker[];
  private readonly waiting = new Map<number, Waiting>();
  private ids = 0;
  /** A worker failed: the pictures are worked out on the page's own thread from now on. */
  broken = false;

  constructor(count: number) {
    this.workers = Array.from({ length: Math.max(1, count) }, () => {
      const worker = new Worker(new URL('./sketch.worker', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<BandAnswer>) => this.answered(data);
      worker.onerror = () => this.fail(new Error('a worker of the live pictures failed'));
      return worker;
    });
  }

  /** Works out a pass, a band to each worker (one band in all, to one worker, for a kernel that needs the whole image). */
  run(job: SketchJob, whole: boolean): Promise<readonly BandDone[]> {
    if (this.broken) return Promise.reject(new Error('the workers of the live pictures have failed'));
    const bands = whole
      ? [[0, job.height] as const]
      : bandsOf(job.height, job.pass.kind === 'run' || job.pass.kind === 'reduce' ? job.factor : 1, this.workers.length);
    // (a whole-image band goes to a worker of its own turn, so that not every whole-image sketch queues on the first)
    const offset = whole ? this.ids % this.workers.length : 0;
    return Promise.all(
      bands.map(
        ([top, bottom], index) =>
          new Promise<BandDone>((resolve, reject) => {
            const id = ++this.ids;
            this.waiting.set(id, { resolve, reject });
            this.workers[(index + offset) % this.workers.length]?.postMessage({ id, job, top, bottom } satisfies BandMessage);
          }),
      ),
    );
  }

  private answered({ id, done, error }: BandAnswer): void {
    const waiting = this.waiting.get(id);
    if (!waiting) return;
    this.waiting.delete(id);
    if (done) waiting.resolve(done);
    else waiting.reject(new Error(error ?? 'a band of a live picture could not be worked out'));
  }

  private fail(error: Error): void {
    this.broken = true;
    for (const waiting of this.waiting.values()) waiting.reject(error);
    this.waiting.clear();
  }
}

let shared: SketchPool | undefined;

/** The workers every live picture shares, made the first time they are asked for. */
export function sketchPool(): SketchPool {
  shared ??= new SketchPool(navigator.hardwareConcurrency ?? 4);
  return shared;
}
