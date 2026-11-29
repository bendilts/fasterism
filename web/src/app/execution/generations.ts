import { computed, DestroyRef, inject, Injectable, Injector, signal } from '@angular/core';
import { coveringTargets, PlanError } from '@fasterism/shared/execution/plan';
import { isFinished, isGenerationEvent, isGenerationList, type GenerateRequest, type Generation } from '@fasterism/shared/generation';
import type { NodeId } from '@fasterism/shared/workflow/ids';
import { apiPost, errorMessage } from '../api';
import { WorkflowFile } from '../files/workflow-file';
import { Selection } from '../workflow/selection';
import { WorkflowStore } from '../workflow/workflow-store';

/** How often running times on the page move on. */
const TICK_MS = 250;
/** How long after the browser has given up on the event stream a new one is tried. */
const RECONNECT_MS = 2000;

/**
 * The generations: what has been asked to be generated, and what became of it.
 *
 * All of it lives in the server (its queue). This holds only the copy the server sends: everything when the
 * connection opens, then each change as it happens. So a page that is reloaded shows what it showed before, a
 * generation that is still running included, and nothing here is ever changed except by what the server says.
 */
@Injectable({ providedIn: 'root' })
export class Generations {
  private readonly store = inject(WorkflowStore);
  private readonly selection = inject(Selection);
  // (WorkflowFile needs this service: it is asked for only when it is wanted)
  private readonly injector = inject(Injector);

  readonly #generations = signal<readonly Generation[]>([]);
  /** Every generation the server remembers, newest first. */
  readonly generations = this.#generations.asReadonly();
  /** How many are queued or running. */
  readonly active = computed(() => this.#generations().filter((generation) => !isFinished(generation)).length);

  /** Whether the history panel is showing. How the page is looked at, so it is kept here and not in the server. */
  readonly open = signal(false);
  /** Whether the cards leave out the steps done from the cache, and those skipped: what was not worked on (docs/generating.md). */
  readonly hideCached = signal(true);
  readonly hideSkipped = signal(true);
  /** Why the last request (generate, cancel, clear) failed. */
  readonly error = signal<string | undefined>(undefined);
  /** False while the server cannot be reached: what is shown may then be out of date. */
  readonly connected = signal(false);

  /** The server's clock less this one's, so that running times are counted on the clock the start times are from. */
  #offset = 0;
  readonly #now = signal(Date.now());
  /** The time on the server's clock, moving on while anything is running. */
  readonly now = this.#now.asReadonly();

  /**
   * What Generate would generate: the selected steps of what is on the canvas, each as its path from the top
   * of the document, in reading order (column by column), which is also the order they are run in.
   */
  readonly targets = computed((): NodeId[][] => {
    const selected = this.selection.nodes();
    if (selected.size === 0) return [];
    const inside = this.store.path().map((level) => level.id);
    const { layout } = this.store.workflow();
    const targets: NodeId[][] = [];
    for (const column of layout.columns) {
      for (const row of layout.rows) {
        const id = layout.cells[column]?.[row];
        if (id !== undefined && selected.has(id)) targets.push([...inside, id]);
      }
    }
    return targets;
  });

  /**
   * What Generate queues: the fewest of the selected steps that between them generate all of them. A step that
   * another selected step reads, however far before it, is generated on the way to that one, so it is not
   * queued by itself (`coveringTargets`).
   */
  readonly queued = computed((): NodeId[][] => {
    const targets = this.targets();
    if (targets.length < 2) return targets;
    try {
      return coveringTargets(this.store.document(), targets);
    } catch (err) {
      // a selected step that is no step of the document: left to the server to say
      if (err instanceof PlanError) return targets;
      throw err;
    }
  });

  /**
   * What "All" would generate: the steps of the document that nothing reads (no line leaves them), which between
   * them need every step that leads anywhere: the final results. They are steps of the top of the document,
   * whatever is on the canvas just now (the inside of a composite, say), each as its path, in reading order. A
   * composite step is one of them as a whole.
   */
  readonly sinks = computed((): NodeId[][] => {
    const { graph, layout } = this.store.document();
    const read = new Set(Object.values(graph.edges).map((edge) => edge.from.node));
    const sinks: NodeId[][] = [];
    for (const column of layout.columns) {
      for (const row of layout.rows) {
        const id = layout.cells[column]?.[row];
        if (id !== undefined && Object.hasOwn(graph.nodes, id) && !read.has(id)) sinks.push([id]);
      }
    }
    return sinks;
  });

  constructor() {
    // (no EventSource where the tests run)
    if (typeof EventSource === 'undefined') return;
    let events: EventSource;
    let reconnect: ReturnType<typeof setTimeout> | undefined;
    const connect = (): void => {
      events = new EventSource('/api/generations/events');
      events.onopen = () => this.connected.set(true);
      events.onerror = () => {
        this.connected.set(false);
        // The browser connects again by itself, and the server then sends everything anew. Unless it has given
        // up (an answer that was no event stream, as from a server just starting): then it is for us to try again.
        if (events.readyState !== EventSource.CLOSED) return;
        clearTimeout(reconnect);
        reconnect = setTimeout(connect, RECONNECT_MS);
      };
      events.onmessage = (message: MessageEvent<string>) => this.receive(message.data);
    };
    connect();
    const timer = setInterval(() => {
      if (this.active() > 0) this.#now.set(Date.now() + this.#offset);
    }, TICK_MS);
    inject(DestroyRef).onDestroy(() => {
      events.close();
      clearTimeout(reconnect);
      clearInterval(timer);
    });
  }

  /** One message of the event stream. */
  receive(text: string): void {
    let event: unknown;
    try {
      event = JSON.parse(text);
    } catch {
      return;
    }
    if (!isGenerationEvent(event)) return;
    this.sync(event.now);
    if (event.type === 'snapshot') this.#generations.set(event.generations);
    else this.merge([event.generation]);
  }

  /**
   * Queues the generation of every selected step, as the fewest generations that do them all (`queued`), or of
   * the steps given. The history panel is left as it is:
   * its button in the editor's toolbar counts what is queued or running, and opens it. The steps of `rerun` (a composite: every step inside it) are run again even if they are cached (GenerateRequest.rerun).
   */
  async generate(targets: readonly (readonly NodeId[])[] = this.queued(), rerun: readonly (readonly NodeId[])[] = []): Promise<void> {
    if (targets.length === 0) return;
    // sound: the store's document is a valid workflow, here read-only
    const file = this.injector.get(WorkflowFile).path();
    const request = {
      workflow: this.store.document(),
      ...(file === undefined ? {} : { file }),
      targets,
      ...(rerun.length > 0 ? { rerun } : {}),
    } as GenerateRequest;
    await this.request('/api/generations', request);
  }

  /**
   * Generates one step of what is on the canvas with its cache entry thrown away and replaced: it is run again
   * though it is generated as it is now (a runner whose code changed). What it reads stays as cached.
   */
  regenerate(id: NodeId): Promise<void> {
    const path = [...this.store.path().map((level) => level.id), id];
    return this.generate([path], [path]);
  }

  /** Queues the generation of everything: every step that nothing reads, and with each all that leads to it. */
  generateAll(): Promise<void> {
    return this.generate(this.sinks());
  }

  async cancel(id: string): Promise<void> {
    await this.request('/api/generations/cancel', { id });
  }

  /** Forgets the finished generations. */
  async clear(): Promise<void> {
    this.error.set(undefined);
    try {
      const response = await fetch('/api/generations', { method: 'DELETE' });
      const list: unknown = await response.json();
      if (!response.ok || !isGenerationList(list)) throw new Error('The history could not be cleared.');
      this.sync(list.now);
      this.#generations.set(list.generations);
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  private async request(path: string, body: unknown): Promise<void> {
    this.error.set(undefined);
    try {
      const list = await apiPost(isGenerationList, path, body);
      this.sync(list.now);
      // the event stream says the same; whichever comes first is shown
      this.merge(list.generations);
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  private sync(serverNow: number): void {
    this.#offset = serverNow - Date.now();
    this.#now.set(serverNow);
  }

  /**
   * Puts newer states of generations in place of older ones; unknown ones are new, and go on top. One that is
   * known to have finished stays so: the answer to a request can arrive after the events that followed it, and
   * no later event would put right a finished generation shown as running again.
   */
  private merge(changed: readonly Generation[]): void {
    const finished = new Set(
      this.#generations()
        .filter(isFinished)
        .map((generation) => generation.id),
    );
    const byId = new Map(
      changed
        .filter((generation) => isFinished(generation) || !finished.has(generation.id))
        .map((generation) => [generation.id, generation]),
    );
    const known = new Set(this.#generations().map((generation) => generation.id));
    const added = changed.filter((generation) => !known.has(generation.id)).reverse();
    this.#generations.set([...added, ...this.#generations().map((generation) => byId.get(generation.id) ?? generation)]);
  }
}
