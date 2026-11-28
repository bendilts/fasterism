// How many steps run at once: the slots that the steps of every generation take turns in (docs/engine.md,
// "Steps at once"). A step that has to run takes a slot before it starts and gives it back when it is done; a
// step found cached takes none. Who waits longest is not who goes first: the step of the generation asked for
// first is (`priority`, lower first), and among those of one generation the one that asked first. So a later
// generation fills the slots an earlier one has no use for, and never keeps a step of it waiting.
//
// A step may say it is of a kind of which only one runs at a time (`exclusive`: the tools that take the
// graphics processor for themselves, gpu.ts). While one of the kind has a slot, the others of it are passed
// over, and the slots go to whoever is next: they wait without a slot, not in one.
//
// How many slots there are is asked each time one is wanted or given back (the setting may have changed): more
// let the waiting in at once, fewer take effect as the running steps end.

interface Waiting {
  readonly priority: number;
  readonly order: number;
  readonly exclusive: string | undefined;
  readonly grant: (release: () => void) => void;
  readonly refuse: (reason: unknown) => void;
  readonly signal: AbortSignal;
  readonly aborted: () => void;
}

export class StepLimiter {
  readonly #max: () => Promise<number> | number;
  #taken = 0;
  #order = 0;
  #waiting: Waiting[] = [];
  /** The kinds of which a step has a slot now. */
  readonly #exclusive = new Set<string>();
  /** The last number of slots heard of: what is gone by until `max` answers again. */
  #slots = 1;

  constructor(max: () => Promise<number> | number = () => 1) {
    this.#max = max;
  }

  /** How many steps hold a slot now. */
  get running(): number {
    return this.#taken;
  }

  /**
   * Resolves with the way to give the slot back (once: again does nothing) when one is free for this step.
   * Rejects with the signal's reason if that aborts while it waits. With `exclusive`, it is not given one
   * while another step that said the same has one.
   */
  acquire(priority: number, signal: AbortSignal, exclusive?: string): Promise<() => void> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      const waiting: Waiting = {
        priority,
        order: this.#order++,
        exclusive,
        grant: resolve,
        refuse: reject,
        signal,
        aborted: () => {
          this.#waiting = this.#waiting.filter((other) => other !== waiting);
          reject(signal.reason);
        },
      };
      signal.addEventListener("abort", waiting.aborted, { once: true });
      this.#waiting.push(waiting);
      void this.#admit();
    });
  }

  async #admit(): Promise<void> {
    try {
      const max = await this.#max();
      if (Number.isFinite(max)) this.#slots = Math.max(1, Math.floor(max));
    } catch {
      // (settings that cannot be read just now: as many as before)
    }
    for (;;) {
      if (this.#taken >= this.#slots) return;
      const may = this.#waiting.filter((waiting) => waiting.exclusive === undefined || !this.#exclusive.has(waiting.exclusive));
      if (may.length === 0) return;
      const next = may.reduce((first, other) =>
        other.priority < first.priority || (other.priority === first.priority && other.order < first.order) ? other : first,
      );
      this.#waiting = this.#waiting.filter((other) => other !== next);
      next.signal.removeEventListener("abort", next.aborted);
      this.#taken += 1;
      if (next.exclusive !== undefined) this.#exclusive.add(next.exclusive);
      let released = false;
      next.grant(() => {
        if (released) return;
        released = true;
        this.#taken -= 1;
        if (next.exclusive !== undefined) this.#exclusive.delete(next.exclusive);
        void this.#admit();
      });
    }
  }
}
