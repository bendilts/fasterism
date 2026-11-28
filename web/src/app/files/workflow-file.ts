import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { sameJson } from '@fasterism/shared/delta';
import {
  isLibrary,
  isOpenedWorkflow,
  isSaveConflict,
  isSaveList,
  isSaveResult,
  isWorkflowVersion,
  libraryNameError,
  libraryPathIn,
  SAVE_CONFLICT_STATUS,
  splitLibraryPath,
  type LiveEvent,
  type OpenedWorkflow,
  type SaveInfo,
  type SaveRequest,
} from '@fasterism/shared/workflow/library';
import type { ReadonlyWorkflow } from '@fasterism/shared/workflow/workflow';
import { apiGet, ApiRequestError, apiPost, apiPut, errorMessage } from '../api';
import { Generations } from '../execution/generations';
import { WorkflowStore } from '../workflow/workflow-store';
import { LiveSocket } from './live-socket';

/** Where the editor is, and how it says which workflow: `/workflow?path=Nebulae/Wizard SHO`. */
export const EDITOR_ROUTE = '/workflow';

const query = (path: string): string => `path=${encodeURIComponent(path)}`;

/**
 * The file of the workflow in the editor (the WorkflowStore's document): which workflow of the library it is,
 * and everything that goes between the document and the server.
 *
 * **Every change is saved.** Whenever the document is another one than the one last saved, it is sent to the
 * server, which replaces the file and adds the change to the file's history. There is no Save button and no
 * unsaved state other than "being sent". Everything sent goes one after another, in order: a save, the rename
 * that follows it, the save after that.
 *
 * **A save that fails is tried again** by itself (the server restarting, the network gone for a moment): after
 * a second, then after twice as long each time, up to half a minute; and at once when the server is heard from
 * again (`Generations.connected`) or the document changes. Not once the workflow can no longer be saved from
 * here (`conflict`, below), which no later try would get past.
 *
 * **Nothing unsaved is left behind without asking.** Before the editor is left, or another workflow opened,
 * what is still to be saved is sent (`mayLeave`). Only if that fails is the user asked, in a dialog the app
 * shell shows for `unsavedQuestion`: stay, or leave and lose the changes.
 *
 * **Several can edit one workflow at once**: other windows, and whatever else saves it through the API or
 * writes its file (a script, an AI). Every save says which revision of the workflow it was made to: the one
 * that was opened here, or that the last save from here left. If the server has another by then, the save is
 * refused, and the refusal has the workflow as it is now. The changes made here are then made to that instead
 * (the store's `rebase`: theirs, with what was done here on top) and saved again. Nobody's work is undone, and
 * nothing is asked.
 * What others save is not only found out by saving: the server says so at once on the live socket
 * (`LiveSocket`), and it is taken in the same way, so the canvas shows what they did as they do it.
 *
 * **What cannot be carried on from** is a `conflict`, after which nothing more is sent: the workflow was moved
 * or deleted by other means (`gone`: a rename or a move made in the app is followed, the address with it), or
 * its file is something that cannot be read as a workflow (`changed`). The editor says so in a dialog, and
 * offers the one way on: back to the workflows, or loading the page again.
 *
 * **The history** is the list of those saves. One of them can be put on the canvas to be looked at (the
 * store's `view`: nothing can be changed there), and `revert` makes it the document again: as a change like
 * any other, so it is saved, can be undone, and takes nothing out of the history.
 */
/** Why this window can no longer save its workflow: see `WorkflowFile.conflict`. */
export type Conflict = 'changed' | 'gone';

/** The HTTP status of a save, or a rename, of a workflow that is not where it was. */
const GONE_STATUS = 404;

/** How long after a save has failed it is tried again: this long after the first failure, twice as long after each further one... */
export const RETRY_FIRST_MS = 1000;
/** ...but never longer than this. */
export const RETRY_MAX_MS = 30_000;

/**
 * How many times in a row a save that was refused as made to an old revision is made again at once, to the
 * revision the refusal gave. Somebody who saves faster than that is waited for like a server that fails.
 */
export const REBASE_TRIES = 5;

/**
 * Whether trying again by itself could help: the server did not answer, or said that it failed (5xx: starting
 * up, no home directory just now). What it refused as wrong (4xx) it would refuse again.
 */
function worthRetrying(err: unknown): boolean {
  if (!(err instanceof ApiRequestError) || err.status === undefined) return true;
  return err.status >= 500 || err.status === 408 || err.status === 429;
}

/** The question whether to leave changes that cannot be saved: its answer, for everyone waiting for it, and how it is given. */
interface Question {
  readonly answer: Promise<boolean>;
  readonly resolve: (leave: boolean) => void;
}

@Injectable({ providedIn: 'root' })
export class WorkflowFile {
  private readonly store = inject(WorkflowStore);
  private readonly router = inject(Router);
  private readonly generations = inject(Generations);
  private readonly live = inject(LiveSocket);

  readonly #path = signal<string | undefined>(undefined);
  /** The library path of the workflow in the editor; undefined when none has been opened (yet). */
  readonly path = this.#path.asReadonly();
  /** Whether a workflow is being read from the server. */
  readonly loading = signal(false);
  /** Why the workflow asked for could not be opened. */
  readonly loadError = signal<string | undefined>(undefined);

  /** The document as the server has it. */
  readonly #saved = signal<ReadonlyWorkflow | undefined>(undefined);
  /** The revision of the workflow that `#saved` is: what the next save says it is a change to. */
  #revision = 0;
  /**
   * What happened to the workflow somewhere else that cannot be carried on from: it is `gone` (deleted, or
   * moved by other means than the app), or it was `changed` into something that cannot be read as a workflow
   * (its file, written by other means). Either way nothing is saved from here any more, and the editor says so
   * and offers the one way on: going back to the workflows, or loading the page again.
   */
  readonly conflict = signal<Conflict | undefined>(undefined);
  /** Why the last save failed; undefined once one has gone through. */
  readonly saveError = signal<string | undefined>(undefined);
  /** Whether there are changes the server does not have yet. */
  readonly unsaved = computed(() => this.#path() !== undefined && this.store.document() !== this.#saved());
  /** How many saves in a row have failed, and the wait for the next try. */
  #failures = 0;
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * The documents of the saves that have failed since the last one that went through. A failure leaves open
   * whether the server wrote the save (it may have been only the answer that was lost), so if the workflow then
   * turns out to be a revision on, it may be one of these that moved it on: see `adopt`.
   */
  #maybeSaved: ReadonlyWorkflow[] = [];

  readonly #unsavedQuestion = signal<string | undefined>(undefined);
  /**
   * Set while the user is being asked whether to leave changes that cannot be saved: why they cannot. The app
   * shell shows the dialog, which is answered with `stay` or `abandon`.
   */
  readonly unsavedQuestion = this.#unsavedQuestion.asReadonly();
  /** The question being asked, for everyone who waits for its answer: whether to leave. */
  #asking: Question | undefined;

  /** Whether the history panel is showing. */
  readonly historyOpen = signal(false);
  /** Every save of this workflow, oldest first; undefined until asked for. */
  readonly saves = signal<readonly SaveInfo[] | undefined>(undefined);
  readonly historyError = signal<string | undefined>(undefined);
  /** The save that is on the canvas instead of the document; undefined when the document itself is. */
  readonly viewing = signal<SaveInfo | undefined>(undefined);
  /** Counts the versions asked for, so that the answer to an earlier click does not replace that to a later one. */
  #asked = 0;

  /** Everything sent to the server on behalf of this file, one after another. */
  #queue: Promise<unknown> = Promise.resolve();

  constructor() {
    effect(() => {
      this.store.document();
      if (untracked(this.unsaved)) this.enqueue(() => this.flush());
    });
    // the server is there again: what could not be saved is not left waiting for its turn
    effect(() => {
      if (!this.generations.connected()) return;
      untracked(() => {
        if (this.saveError() !== undefined && !this.conflict()) void this.retry();
      });
    });
    // what the server says of the workflow takes its turn with what is sent: never in the middle of a save
    this.live.listener = (event) => void this.enqueue(() => Promise.resolve(this.heard(event)));
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', (event) => {
        if (this.unsaved() && !this.conflict()) event.preventDefault(); // the browser asks before leaving with a save still under way
      });
    }
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(task);
    this.#queue = result.catch(() => undefined);
    return result;
  }

  /** Resolves when everything asked for so far has been sent, whether it went through or not. */
  settled(): Promise<void> {
    return this.enqueue(() => Promise.resolve());
  }

  /**
   * Sends the document if the server does not have it. Called by itself after every change, and again a while
   * after a save has failed; `retry` in the editor calls it too. `rebased` counts the saves just before this
   * one that were refused as made to an old revision.
   */
  private async flush(rebased = 0): Promise<void> {
    clearTimeout(this.#retryTimer); // this is the next try, whatever asked for it
    const path = this.#path();
    const workflow = this.store.document();
    if (path === undefined || this.conflict()) return;
    if (workflow === this.#saved()) {
      this.succeeded(); // a save that failed, and then the change undone: there is nothing unsaved any more
      return;
    }
    try {
      // sound: the store's document is a valid workflow, here read-only
      const request = { path, workflow, label: this.store.lastChange, base: this.#revision, client: this.live.client } as SaveRequest;
      const { saves, revision } = await apiPut(isSaveResult, '/api/workflows/file', request);
      this.agreed(workflow, revision);
      this.succeeded();
      this.added(saves);
    } catch (err) {
      const status = err instanceof ApiRequestError ? err.status : undefined;
      let behind = false;
      if (status === SAVE_CONFLICT_STATUS) {
        const current = err instanceof ApiRequestError && isSaveConflict(err.body) ? err.body.current : undefined;
        if (current) {
          // somebody else saved first: what was done here is done to that instead, and saved again
          this.adopt(current);
          if (rebased < REBASE_TRIES) return this.flush(rebased + 1);
          behind = true;
        } else {
          this.conflict.set('changed');
        }
      }
      if (status === GONE_STATUS) this.conflict.set('gone');
      this.saveError.set(errorMessage(err));
      if (this.conflict()) {
        this.stopped();
      } else {
        if (!behind && !this.#maybeSaved.includes(workflow)) this.#maybeSaved.push(workflow);
        this.#failures++;
        if (behind || worthRetrying(err)) {
          const wait = Math.min(RETRY_FIRST_MS * 2 ** (this.#failures - 1), RETRY_MAX_MS);
          this.#retryTimer = setTimeout(() => void this.retry(), wait);
        }
      }
    }
  }

  /** Everything is saved: no error to show, no try to wait for, and no question left to answer. */
  private succeeded(): void {
    clearTimeout(this.#retryTimer);
    this.#failures = 0;
    this.#maybeSaved = [];
    this.saveError.set(undefined);
    if (!this.unsaved()) this.answer(true);
  }

  /** Nothing more is saved from here (`conflict`): no try to wait for, and the question whether to leave no longer stands. */
  private stopped(): void {
    clearTimeout(this.#retryTimer);
    this.#failures = 0;
    this.answer(false); // what there is to say now, the editor's own dialog says
  }

  /** What the server has is this document, and it is this revision of the workflow. */
  private agreed(saved: ReadonlyWorkflow, revision: number): void {
    this.#saved.set(saved);
    this.#revision = revision;
    const path = this.#path();
    if (path !== undefined) this.live.watch(path, revision);
  }

  /**
   * Takes in the workflow as the server has it now, at a revision other than the one here: somebody else saved
   * it. What was changed here and is not saved yet is made to their document instead (the store's `rebase`),
   * and is what there is to save now.
   *
   * Unless it was a save from here after all: one that seemed to fail, when only its answer was lost. So it is
   * if the workflow is exactly one revision on from the one here and is a document that was sent. Then that is
   * what is saved, and there is nobody else's change to take in.
   */
  private adopt({ workflow, revision }: OpenedWorkflow): void {
    const saved = this.#saved();
    if (saved === undefined) return;
    const sent = revision === this.#revision + 1 ? this.#maybeSaved.find((candidate) => sameJson(workflow, candidate)) : undefined;
    this.agreed(sent ?? this.store.rebase(saved, workflow), revision);
    this.#maybeSaved = [];
    if (this.saves()) void this.loadHistory(); // which has saves that were not heard of one by one
  }

  /** What the server says, on the live socket, happened to the workflow that is open here. Runs in the queue. */
  private heard(event: LiveEvent): void {
    const path = this.#path();
    if (path === undefined || this.conflict()) return;
    if (event.type === 'changed') {
      // (one that is not news: the answer to a save from here said as much, and came first)
      if (event.current.path !== path || event.current.revision <= this.#revision) return;
      this.adopt(event.current);
      // what is unsaved here is saved by the effect that watches the document, which the rebase changed
    } else if (event.type === 'moved') {
      if (event.from === path) this.movedTo(event.to);
    } else if (event.path === path) {
      this.conflict.set('gone');
      this.saveError.set('This workflow was deleted.');
      this.stopped();
    }
  }

  /** The workflow has another path now: another name, another folder, or both. Its title is its name there. */
  private movedTo(to: string): void {
    const unsaved = this.unsaved();
    this.#path.set(to);
    this.live.movedTo(to);
    this.store.retitle(splitLibraryPath(to).name);
    // (the title is the name of the file: the server gives it to whatever is saved there, so it is no change to save)
    if (!unsaved) this.#saved.set(this.store.document());
    if (this.router.url.split(/[?#]/)[0] === EDITOR_ROUTE) {
      void this.router.navigate([EDITOR_ROUTE], { queryParams: { path: to }, replaceUrl: true });
    }
  }

  /**
   * The way on after the workflow was changed into something that cannot be carried on from: the page is
   * loaded again, and with it the workflow as it is by then. What was changed here since the last save that
   * went through is lost.
   */
  reload(): void {
    window.location.reload();
  }

  /**
   * The way on after the workflow has gone from where it was: back to the page of all workflows, where it can
   * be found under its new name if it still exists. What was changed here and not saved is lost.
   */
  async leave(): Promise<void> {
    this.forget();
    await this.router.navigateByUrl('/');
  }

  /**
   * Whether the workflow in the editor can be let go of: asked before the editor is left (the route's guard),
   * and before another workflow takes its place. What is still to be saved is sent first. If that fails, the
   * user is asked (`unsavedQuestion`), and the answer is whether to leave; while the question stands the save
   * is still tried again, and one that goes through answers it. Leaving without the save lets go of the
   * workflow for good: what was not saved is lost, as the dialog says.
   *
   * After a conflict there is nothing to ask: what is here cannot be saved any more, and the editor's dialog
   * has said so. But a conflict that only this last save finds is not left behind unseen: the answer is to stay.
   */
  mayLeave(): Promise<boolean> {
    return this.letGo(undefined);
  }

  /** Whether `path` can be made the workflow in the editor: it is that already, or what is there can be let go of. */
  mayOpen(path: string): Promise<boolean> {
    return this.letGo(path);
  }

  private async letGo(unless: string | undefined): Promise<boolean> {
    const known = this.conflict();
    const state = await this.enqueue(async () => (unless !== undefined && unless === this.#path() ? 'free' : this.release(known)));
    return state === 'free' || (state === 'ask' && this.asked());
  }

  /**
   * Sends what is unsaved, and says what stands in the way of letting go of the workflow then: nothing
   * (`free`), a save that fails (`ask` the user), or a conflict that this save found, where `known` is the one
   * there was before (`stay`, for its dialog to be seen). Runs in the queue.
   */
  private async release(known: Conflict | undefined): Promise<'free' | 'ask' | 'stay'> {
    await this.flush();
    if (!this.unsaved() || known) return 'free';
    return this.conflict() ? 'stay' : 'ask';
  }

  /** Asks whether to leave what cannot be saved; everyone who asks while the question stands gets its one answer. */
  private asked(): Promise<boolean> {
    this.#asking ??= this.ask();
    return this.#asking.answer;
  }

  private ask(): Question {
    let resolve: (leave: boolean) => void = () => undefined;
    const answer = new Promise<boolean>((done) => (resolve = done));
    this.#unsavedQuestion.set(this.saveError() ?? 'The backend is not answering.');
    return { answer, resolve };
  }

  private answer(leave: boolean): void {
    const asking = this.#asking;
    if (!asking) return;
    this.#asking = undefined;
    this.#unsavedQuestion.set(undefined);
    asking.resolve(leave);
  }

  /** The answer to `unsavedQuestion` that keeps the changes: nothing is left, and the save goes on being tried. */
  stay(): void {
    this.answer(false);
  }

  /** The answer to `unsavedQuestion` that gives the changes up: the workflow is let go of as it is. */
  abandon(): void {
    if (!this.#asking) return;
    this.forget();
  }

  /** Tries again to save what could not be saved. */
  retry(): Promise<void> {
    return this.enqueue(() => this.flush());
  }

  /** New saves, as the server reported them: on the end of the list if they follow it, or else the list is asked for again. */
  private added(added: readonly SaveInfo[]): void {
    const saves = this.saves();
    const first = added[0];
    if (!saves || !first) return;
    if (first.version === saves.length) this.saves.set([...saves, ...added]);
    else void this.loadHistory();
  }

  /**
   * Makes a workflow of the library the one in the editor. What was there before is saved first, and if it
   * cannot be, it stays unless the user gives it up (`mayLeave`): the address then names it again. Opening the
   * workflow that is open already changes nothing (its undo history stays).
   */
  async open(path: string): Promise<void> {
    const known = this.conflict();
    const state = await this.enqueue(async () => {
      if (path === this.#path() && this.loadError() === undefined) return 'open';
      const state = await this.release(known);
      if (state !== 'free') return state;
      this.forget();
      this.loading.set(true);
      try {
        const { workflow, revision } = await apiGet(isOpenedWorkflow, `/api/workflows/file?${query(path)}`);
        this.store.load(workflow);
        this.#path.set(path);
        this.agreed(this.store.document(), revision);
      } catch (err) {
        this.loadError.set(errorMessage(err));
      } finally {
        this.loading.set(false);
      }
      return 'open';
    });
    if (state === 'open') return;
    // once the save has gone through after all, or been given up, there is nothing in the way any more
    if (state === 'ask' && (await this.asked())) return this.open(path);
    const kept = this.#path();
    if (kept !== undefined && this.router.url.split(/[?#]/)[0] === EDITOR_ROUTE) {
      void this.router.navigate([EDITOR_ROUTE], { queryParams: { path: kept }, replaceUrl: true });
    }
  }

  /**
   * No workflow is in the editor any more (it was deleted, or moved by other means). Changes still to be sent
   * are sent first; whoever is about to take the workflow away asks `mayLeave` before doing so.
   */
  close(): Promise<void> {
    return this.enqueue(() => Promise.resolve(this.forget()));
  }

  private forget(): void {
    clearTimeout(this.#retryTimer);
    this.#failures = 0;
    this.#maybeSaved = [];
    this.live.unwatch();
    this.#path.set(undefined);
    this.#saved.set(undefined);
    this.conflict.set(undefined);
    this.loadError.set(undefined);
    this.saveError.set(undefined);
    this.saves.set(undefined);
    this.historyError.set(undefined);
    this.viewing.set(undefined);
    this.store.view(undefined);
    this.answer(true); // whatever was asked about is gone
  }

  /**
   * Gives the workflow another name: its file is renamed (its history with it), and the document's title is
   * the new name. Returns why not, if the name cannot be used or there is such a workflow already.
   */
  rename(name: string): Promise<string | undefined> {
    return this.enqueue(async () => {
      const from = this.#path();
      const title = name.trim();
      if (from === undefined) return 'No workflow is open.';
      if (this.conflict()) return 'This workflow was changed, moved or deleted somewhere else.';
      const to = libraryPathIn(splitLibraryPath(from).parent, title);
      if (to === from) return undefined;
      const problem = libraryNameError(title);
      if (problem !== undefined) return `${problem}.`;
      try {
        await apiPost(isLibrary, '/api/workflows/move', { kind: 'workflow', from, to });
      } catch (err) {
        // the server has no such workflow to rename: it is not where this window thinks it is
        if (err instanceof ApiRequestError && err.status === GONE_STATUS) this.conflict.set('gone');
        return errorMessage(err);
      }
      this.#path.set(to);
      this.live.movedTo(to);
      this.store.retitle(title);
      if (this.router.url.split(/[?#]/)[0] === EDITOR_ROUTE) {
        void this.router.navigate([EDITOR_ROUTE], { queryParams: { path: to }, replaceUrl: true });
      }
      return undefined;
    });
  }

  /**
   * Shows the history panel, with the list of saves as it is now, in the place of the execution history if
   * that is showing: there is one panel on the right at a time (App.side).
   */
  openHistory(): void {
    this.generations.open.set(false);
    this.historyOpen.set(true);
    void this.loadHistory();
  }

  /** Hides the history panel; the document is on the canvas again. */
  closeHistory(): void {
    this.historyOpen.set(false);
    this.viewCurrent();
  }

  private loadHistory(): Promise<void> {
    return this.enqueue(async () => {
      const path = this.#path();
      if (path === undefined) return;
      try {
        const { saves } = await apiGet(isSaveList, `/api/workflows/history?${query(path)}`);
        this.saves.set(saves);
        this.historyError.set(undefined);
      } catch (err) {
        this.historyError.set(errorMessage(err));
      }
    });
  }

  /** Puts the workflow as one of its saves left it on the canvas, to be looked at. */
  async view(save: SaveInfo): Promise<void> {
    const path = this.#path();
    if (path === undefined) return;
    const asked = ++this.#asked;
    try {
      const { workflow } = await apiGet(isWorkflowVersion, `/api/workflows/version?${query(path)}&version=${save.version}`);
      if (asked !== this.#asked || path !== this.#path()) return;
      this.store.view(workflow);
      this.viewing.set(save);
      this.historyError.set(undefined);
    } catch (err) {
      if (asked === this.#asked) this.historyError.set(errorMessage(err));
    }
  }

  /** Back from looking at a save to the document itself. */
  viewCurrent(): void {
    this.#asked++;
    this.viewing.set(undefined);
    this.store.view(undefined);
  }

  /**
   * Makes the save on the canvas the document: one change, which is saved like any other (so the history
   * only grows, and what was the current version is in it) and which undo takes back.
   */
  revert(): void {
    const save = this.viewing();
    if (!save || !this.store.readOnly()) return;
    const version = this.store.shown();
    this.viewCurrent();
    const when = new Date(save.time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    this.store.applyToDocument((present) => ({
      workflow: { ...version, title: present.title },
      label: `Revert to the version of ${when}`,
    }));
  }
}
