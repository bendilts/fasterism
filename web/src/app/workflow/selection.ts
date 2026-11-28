import { computed, inject, Injectable, signal } from '@angular/core';
import type { EdgeId, FrameId, NodeId } from '@fasterism/shared/workflow/ids';
import { sameMembers } from './stable';
import { WorkflowStore } from './workflow-store';

const NOTHING: ReadonlySet<never> = new Set();

/**
 * What is selected on the canvas: steps, lines and frames. Like the zoom, this is how the workflow is looked at and
 * not part of it, so it is not an edit and undo does not touch it. A step or line that is no longer in the
 * workflow (deleted, or undone away) is not in `nodes` / `edges` either, and is back if it comes back.
 *
 * A selection belongs to the place it was made in (the workflow itself, or the inside of one composite step:
 * the store's `level`), as ids only mean something there. Anywhere else nothing is selected.
 */
@Injectable({ providedIn: 'root' })
export class Selection {
  private readonly store = inject(WorkflowStore);
  readonly #nodes = signal<ReadonlySet<NodeId>>(new Set());
  readonly #edges = signal<ReadonlySet<EdgeId>>(new Set());
  readonly #frames = signal<ReadonlySet<FrameId>>(new Set());
  /** The frame whose title is being typed, if one is: the one that was just made, or was asked to be renamed. */
  readonly renaming = signal<FrameId | undefined>(undefined);
  /** Where the selection was made. */
  readonly #level = signal('');

  /**
   * The same set for as long as it has the same members: the workflow is another object after every edit, and
   * a change to a setting must not look like a change to what is selected.
   */
  readonly nodes = computed(
    (): ReadonlySet<NodeId> => {
      if (this.#level() !== this.store.level()) return NOTHING;
      const { nodes } = this.store.workflow().graph;
      return new Set([...this.#nodes()].filter((id) => Object.hasOwn(nodes, id)));
    },
    { equal: sameMembers },
  );
  readonly edges = computed(
    (): ReadonlySet<EdgeId> => {
      if (this.#level() !== this.store.level()) return NOTHING;
      const { edges } = this.store.workflow().graph;
      return new Set([...this.#edges()].filter((id) => Object.hasOwn(edges, id)));
    },
    { equal: sameMembers },
  );
  readonly frames = computed(
    (): ReadonlySet<FrameId> => {
      if (this.#level() !== this.store.level()) return NOTHING;
      const frames = this.store.workflow().layout.frames ?? {};
      return new Set([...this.#frames()].filter((id) => Object.hasOwn(frames, id)));
    },
    { equal: sameMembers },
  );
  readonly empty = computed(() => this.nodes().size + this.edges().size + this.frames().size === 0);

  set(nodes: Iterable<NodeId>, edges: Iterable<EdgeId>, frames: Iterable<FrameId> = []): void {
    this.#nodes.set(new Set(nodes));
    this.#edges.set(new Set(edges));
    this.#frames.set(new Set(frames));
    this.#level.set(this.store.level());
  }

  clear(): void {
    if (!this.empty()) this.set([], []);
  }

  /** Selects what is not selected and deselects what is: what a click with Shift, Ctrl or Cmd does. */
  toggle(item: { readonly node: NodeId } | { readonly edge: EdgeId } | { readonly frame: FrameId }): void {
    const flipped = <T>(set: ReadonlySet<T>, id: T): Set<T> => {
      const next = new Set(set);
      if (!next.delete(id)) next.add(id);
      return next;
    };
    if ('node' in item) this.set(flipped(this.nodes(), item.node), this.edges(), this.frames());
    else if ('edge' in item) this.set(this.nodes(), flipped(this.edges(), item.edge), this.frames());
    else this.set(this.nodes(), this.edges(), flipped(this.frames(), item.frame));
  }
}
