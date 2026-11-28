import { computed, effect, inject, Injectable, signal } from '@angular/core';
import type { Edge } from '@fasterism/shared/workflow/graph';
import type { NodeId } from '@fasterism/shared/workflow/ids';
import type { StepPorts } from '@fasterism/shared/workflow/ports';
import { Canvas } from './canvas';

/** Which way along the lines to go from a step: to what it is given, or to what it gives. */
export type Direction = 'previous' | 'next';

/** What the walk from one step to the next with a picture needs to know of the canvas. */
export interface PictureNeighbourhood {
  readonly edges: Readonly<Record<string, Edge>>;
  readonly ports: ReadonlyMap<NodeId, StepPorts>;
  readonly places: ReadonlyMap<NodeId, { readonly column: number; readonly row: number }>;
  readonly hasPicture: (id: NodeId) => boolean;
}

/**
 * The step to show the picture of after `from`'s, going `direction` along the lines: `previous`, the step on
 * the topmost of its inputs; `next`, the step its topmost output leads to (of several on one port, the
 * topmost on the canvas). Only steps with a picture count: where the step there has none (a step that gives
 * no image, an Input step), the one beyond it does, and so on, nearest first and in the same order. Undefined
 * where there is none.
 */
export function neighbourWithPicture(from: NodeId, direction: Direction, canvas: PictureNeighbourhood): NodeId | undefined {
  const edges = Object.values(canvas.edges);
  const place = (id: NodeId): { readonly column: number; readonly row: number } =>
    canvas.places.get(id) ?? { column: Infinity, row: Infinity };
  /** The steps one line away from `id`: by the order of its ports, then from the top of the canvas down. */
  const nextTo = (id: NodeId): NodeId[] => {
    const ports = canvas.ports.get(id);
    const order: readonly string[] = (direction === 'previous' ? ports?.inputs : ports?.outputs)?.map((port) => port.id) ?? [];
    const rank = (port: string): number => {
      const at = order.indexOf(port);
      return at < 0 ? order.length : at;
    };
    const ends: { readonly port: string; readonly step: NodeId }[] = [];
    for (const edge of edges) {
      if (direction === 'previous' && edge.to.node === id) ends.push({ port: edge.to.port, step: edge.from.node });
      if (direction === 'next' && edge.from.node === id) ends.push({ port: edge.from.port, step: edge.to.node });
    }
    return ends
      .sort((a, b) => rank(a.port) - rank(b.port) || place(a.step).row - place(b.step).row || place(a.step).column - place(b.step).column)
      .map((end) => end.step);
  };
  // nearest first: every step one line away, in order, before any two lines away
  const seen = new Set<NodeId>([from]);
  const queue = nextTo(from);
  for (const id of queue) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (canvas.hasPicture(id)) return id;
    queue.push(...nextTo(id));
  }
  return undefined;
}

/**
 * The step of the canvas whose picture is shown large, in a dialog over the window (a click on a step's
 * picture), if one is. One for the whole canvas rather than one for each step, so that the dialog can go on
 * to the picture of the step before or after (the arrow keys in it), along the lines: a way to walk through a
 * chain of steps and see what each one did. How the canvas is looked at, like the selection: not an edit.
 */
@Injectable({ providedIn: 'root' })
export class EnlargedPicture {
  private readonly canvas = inject(Canvas);

  readonly #step = signal<NodeId | undefined>(undefined);
  readonly step = this.#step.asReadonly();
  /**
   * The dialog shows the picture at the image's own size (PictureModal `fullResolution`) rather than the
   * bigger picture, which is quicker to have. Kept while the dialog goes on from step to step, so that the
   * detail of one can be held against the next; each time it is opened it starts with the quick one.
   */
  readonly #fullResolution = signal(false);
  readonly fullResolution = this.#fullResolution.asReadonly();

  private readonly neighbourhood = computed((): PictureNeighbourhood => {
    const runs = this.canvas.runs();
    return {
      edges: this.canvas.edges(),
      ports: this.canvas.ports(),
      places: this.canvas.places(),
      hasPicture: (id) => runs.get(id)?.shown.image !== undefined,
    };
  });
  /** The steps the dialog can go on to, either way; undefined where there is none, or no dialog. */
  readonly previous = computed(() => this.neighbour('previous'));
  readonly next = computed(() => this.neighbour('next'));

  constructor() {
    // a step that has lost its picture, or left the canvas, has none to show large; one it gets later is not asked for
    effect(() => {
      const id = this.#step();
      if (id !== undefined && this.canvas.runs().get(id)?.shown.image === undefined) this.#step.set(undefined);
    });
  }

  show(id: NodeId): void {
    this.#step.set(id);
    this.#fullResolution.set(false);
  }

  close(): void {
    this.#step.set(undefined);
    this.#fullResolution.set(false);
  }

  setFullResolution(on: boolean): void {
    this.#fullResolution.set(on);
  }

  /** Goes on to the picture of the step before or after, if there is one. */
  go(direction: Direction): void {
    const to = this.neighbour(direction);
    if (to !== undefined) this.#step.set(to);
  }

  private neighbour(direction: Direction): NodeId | undefined {
    const id = this.#step();
    return id === undefined ? undefined : neighbourWithPicture(id, direction, this.neighbourhood());
  }
}
