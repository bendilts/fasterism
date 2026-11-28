// A worker of the live pictures: works out the bands of passes it is sent (band.ts) on channels the page shares
// with it, and says what each found. What it keeps between drawings (lookup tables, what a kernel works out of
// the images once) is its own.
import { BandMemory, workBand } from './band';
import type { BandAnswer, BandMessage } from './pool';

/** What this file needs of the worker's global scope (the DOM's types are those of a window). */
interface WorkerScope {
  onmessage: ((event: MessageEvent<BandMessage>) => void) | null;
  postMessage(message: BandAnswer, transfer?: Transferable[]): void;
}

const scope = globalThis as unknown as WorkerScope;
const memory = new BandMemory();

scope.onmessage = ({ data: { id, job, top, bottom } }) => {
  try {
    const done = workBand(job, top, bottom, memory);
    // (what a histogram or a collect pass found is the worker's own: handed over, not copied)
    const transfer: Transferable[] = [...(done.counts ?? []), ...(done.values ?? [])].map((array) => array.buffer);
    scope.postMessage({ id, done }, transfer);
  } catch (error) {
    scope.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
