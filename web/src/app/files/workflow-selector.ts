import { Component, computed, DestroyRef, effect, ElementRef, inject, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { previewUrl } from '@fasterism/shared/generation';
import {
  isInLibraryFolder,
  isLibrary,
  isLibraryPictures,
  isTrashResult,
  libraryNameError,
  libraryPathIn,
  splitLibraryPath,
  TRASH_FOLDER,
  workflowsIn,
  type Library,
  type LibraryFolder,
  type LibraryKind,
  type LibraryWorkflow,
} from '@fasterism/shared/workflow/library';
import type { Validator } from '@fasterism/shared/validator';
import { apiGet, apiPost, errorMessage } from '../api';
import { CompositeLibrary } from '../composites/composite-library';
import { Modal } from '../modal/modal';
import { tabInUrl, Tabs, type TabItem } from '../tabs/tabs';
import { RecentWorkflows } from './recent-workflows';
import { ago, dateAndTime } from './time';
import { EDITOR_ROUTE, WorkflowFile } from './workflow-file';

/** The two libraries of the start page, a tab each. */
const TABS = [
  { id: 'workflows', label: 'Workflows', icon: 'account_tree' },
  { id: 'composites', label: 'Composites', icon: 'widgets' },
] as const satisfies readonly TabItem[];
const TAB_IDS = TABS.map((tab) => tab.id);

/** Where the folders shown closed are kept in the browser, so that a folder left closed stays closed. */
const CLOSED_KEY = 'fasterism.closed-folders';

function readClosed(): ReadonlySet<string> {
  try {
    const text = localStorage.getItem(CLOSED_KEY);
    const value: unknown = text === null ? undefined : JSON.parse(text);
    return new Set(Array.isArray(value) ? value.filter((path): path is string => typeof path === 'string') : []);
  } catch {
    return new Set(); // no storage, or not what this wrote
  }
}

/** How many workflows the "Recently edited" row holds. */
const RECENT = 6;

/** Something of the library: a workflow or a folder, by its path. */
interface Item {
  readonly kind: LibraryKind;
  readonly path: string;
}

/** What is being done to the library just now: one thing at a time, typed or confirmed where it applies. */
type Action =
  | { readonly type: 'create'; readonly kind: LibraryKind; readonly parent: string }
  | ({ readonly type: 'rename' } & Item)
  | ({ readonly type: 'delete' } & Item)
  | ({ readonly type: 'move' } & Item)
  | { readonly type: 'empty-trash' };

/** A folder that what is being moved could go into, as the list of them shows it. */
interface Destination {
  /** "" is the library itself: the top. */
  readonly path: string;
  readonly name: string;
  readonly depth: number;
  /** It is where the thing is now, so not somewhere to move it to. */
  readonly current: boolean;
}

/** One line of the tree: a folder, the workflows of a folder as tiles, or the place where the name of a new one is typed. */
type Row =
  | {
      readonly type: 'folder';
      readonly key: string;
      readonly depth: number;
      readonly folder: LibraryFolder;
      readonly open: boolean;
      readonly count: number;
      /** It is in the trash: nothing is done to it there but deleting what is in it for good. */
      readonly trashed: boolean;
    }
  | {
      readonly type: 'tiles';
      readonly key: string;
      readonly depth: number;
      /** The folder they are in ("" for the top). */
      readonly folder: string;
      readonly workflows: readonly LibraryWorkflow[];
      /** They are in the trash: to be restored or deleted for good, and nothing else. */
      readonly trashed: boolean;
    }
  | { readonly type: 'create'; readonly key: string; readonly depth: number; readonly kind: LibraryKind }
  /** The trash itself, below everything else. */
  | { readonly type: 'trash'; readonly key: string; readonly depth: number; readonly open: boolean; readonly count: number };

/**
 * The start page: every workflow of the library, to open one or make a new one.
 *
 * On top, the workflows edited most recently, one click away. Under them the whole Workflows folder as a tree
 * of folders, the workflows of each as tiles that show the workflow's finished image as far as it has made one:
 * a click on a workflow opens it, each folder offers a new workflow or folder inside it, and every workflow
 * and folder can be renamed (its name typed over where it stands), deleted, and moved: by
 * dragging it onto a folder or among the workflows of one (anywhere else in the list is the top), or with "Move to…", which lists the folders
 * to choose from (for the keyboard, a touch screen, and a tree too long to drag across).
 *
 * A workflow deleted goes to the trash at once (Undo takes it out again), which is listed below everything
 * else, closed until it is opened: what is in it can be restored, or deleted for good after asking, and that is
 * all. An empty folder is deleted, after asking, for good: there is nothing in it to want back.
 *
 * On a tab of their own, the composites saved for re-use, which are a library of their own (CompositeLibrary).
 * The tab shown is in the address, so a reload shows it again.
 */
@Component({
  selector: 'app-workflow-selector',
  imports: [CompositeLibrary, Modal, RecentWorkflows, RouterLink, Tabs],
  styleUrl: './workflow-selector.scss',
  templateUrl: './workflow-selector.html',
})
export class WorkflowSelector {
  private readonly router = inject(Router);
  private readonly file = inject(WorkflowFile);

  protected readonly editor = EDITOR_ROUTE;

  protected readonly tabs = TABS;
  private readonly urlTab = tabInUrl(TAB_IDS, 'workflows');
  protected readonly tab = this.urlTab.current;

  /** Everything in the library, as the server last said; undefined until it has. */
  protected readonly library = signal<Library | undefined>(undefined);
  /** The picture that stands for each workflow that has one, by its path: where it is to be had. */
  protected readonly pictures = signal<Readonly<Record<string, string>>>({});
  /** Why the library could not be read. */
  protected readonly error = signal<string | undefined>(undefined);

  protected readonly action = signal<Action | undefined>(undefined);
  /** Why the action could not be done as asked. */
  protected readonly actionError = signal<string | undefined>(undefined);
  /** The action is with the server. */
  protected readonly busy = signal(false);

  /** The folders shown closed, remembered in this browser across reloads. */
  private readonly closed = signal<ReadonlySet<string>>(readClosed());
  /** The trash is shown open: never at first, so it does not take up the page. */
  protected readonly trashOpen = signal(false);
  /** What was just put in the trash, to take it out again with Undo: its name, and its path there. */
  protected readonly trashed = signal<{ readonly name: string; readonly path: string } | undefined>(undefined);
  /** What is being dragged to another folder, and the folder it is over. */
  protected readonly dragged = signal<Item | undefined>(undefined);
  protected readonly dropFolder = signal<string | undefined>(undefined);

  /** What "Move to…" is moving, while its list of folders is showing. */
  protected readonly moving = computed(() => {
    const action = this.action();
    return action?.type === 'move' ? action : undefined;
  });
  /**
   * The folders it could go to, as one list in the order of the tree, closed folders too: every folder but
   * the one being moved and what is inside that. The folder it is in is listed, to show where it is, but
   * cannot be chosen.
   */
  protected readonly destinations = computed((): Destination[] => {
    const item = this.moving();
    const library = this.library();
    if (!item || !library) return [];
    const here = splitLibraryPath(item.path).parent;
    const destinations: Destination[] = [];
    const list = (folder: LibraryFolder, depth: number): void => {
      if (item.kind === 'folder' && folder.path === item.path) return;
      destinations.push({
        path: folder.path,
        name: folder.path === '' ? 'All workflows' : folder.name,
        depth,
        current: folder.path === here,
      });
      for (const inner of folder.folders) list(inner, depth + 1);
    };
    list(library.root, 0);
    return destinations;
  });
  /** The folder chosen in that list; undefined until one is. */
  protected readonly destination = signal<string | undefined>(undefined);
  /** The element of the list that stands for it, which is what the list names as its active one. */
  protected readonly chosenId = computed(() => {
    const index = this.destinations().findIndex((destination) => destination.path === this.destination());
    return index < 0 ? null : `move-to-${index}`;
  });

  protected readonly now = signal(Date.now());
  /** The box a name is typed into: there is at most one. */
  private readonly box = viewChild<ElementRef<HTMLInputElement>>('box');

  protected readonly all = computed(() => {
    const library = this.library();
    return library ? workflowsIn(library.root) : [];
  });
  protected readonly recent = computed(() => [...this.all()].sort((a, b) => b.modified - a.modified).slice(0, RECENT));

  protected readonly rows = computed((): Row[] => {
    const library = this.library();
    if (!library) return [];
    const action = this.action();
    const closed = this.closed();
    const rows: Row[] = [];
    const list = (folder: LibraryFolder, depth: number, trashed: boolean): void => {
      if (action?.type === 'create' && action.parent === folder.path) {
        rows.push({ type: 'create', key: `create:${folder.path}`, depth, kind: action.kind });
      }
      for (const inner of folder.folders) {
        const open = !closed.has(inner.path);
        const count = workflowsIn(inner).length;
        rows.push({ type: 'folder', key: `folder:${inner.path}`, depth, folder: inner, open, count, trashed });
        if (open) list(inner, depth + 1, trashed);
      }
      if (folder.workflows.length > 0)
        rows.push({ type: 'tiles', key: `tiles:${folder.path}`, depth, folder: folder.path, workflows: folder.workflows, trashed });
    };
    list(library.root, 0, false);
    // the trash, below everything else, and what is in it when it is open
    const open = this.trashOpen();
    rows.push({ type: 'trash', key: 'trash', depth: 0, open, count: workflowsIn(library.trash).length });
    if (open) list(library.trash, 1, true);
    return rows;
  });
  /** Nothing in the library but the trash: no workflow, no folder, none being made. */
  protected readonly empty = computed(() => {
    const library = this.library();
    if (!library) return false;
    const { root } = library;
    return root.folders.length === 0 && root.workflows.length === 0 && this.action()?.type !== 'create';
  });
  protected readonly trashFolder = TRASH_FOLDER;

  constructor() {
    void this.refresh();
    const timer = setInterval(() => this.now.set(Date.now()), 30_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
    // a box to type a name into has the focus as soon as it is there, with the old name selected
    effect(() => {
      const box = this.box()?.nativeElement;
      box?.focus();
      box?.select();
    });
  }

  protected async refresh(): Promise<void> {
    try {
      // what the editor has not sent yet belongs in what is listed
      await this.file.settled();
      this.library.set(await apiGet(isLibrary, '/api/workflows'));
      this.error.set(undefined);
      void this.picture();
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  /** Asks which picture stands for each workflow, as the library is now. A courtesy: without an answer the tiles show none. */
  private async picture(): Promise<void> {
    try {
      const { pictures } = await apiGet(isLibraryPictures, '/api/workflows/pictures');
      this.pictures.set(Object.fromEntries(Object.entries(pictures).map(([path, id]) => [path, previewUrl(id)])));
    } catch {
      // the pictures there were stay: most of them are still right
    }
  }

  protected pictureOf(path: string): string | undefined {
    return this.pictures()[path];
  }

  protected ago(time: number): string {
    return ago(time, this.now());
  }
  protected readonly dateAndTime = dateAndTime;

  /** What is being done to this row, if anything. */
  protected acting(kind: LibraryKind, path: string): 'rename' | 'delete' | 'move' | undefined {
    const action = this.action();
    if (!action || action.type === 'create' || action.type === 'empty-trash') return undefined;
    return action.kind === kind && action.path === path ? action.type : undefined;
  }

  protected toggleTrash(): void {
    this.trashOpen.update((open) => !open);
  }

  protected toggle(folder: string): void {
    const next = new Set(this.closed());
    if (!next.delete(folder)) next.add(folder);
    this.setClosed(next);
  }

  private setClosed(closed: ReadonlySet<string>): void {
    this.closed.set(closed);
    try {
      localStorage.setItem(CLOSED_KEY, JSON.stringify([...closed]));
    } catch {
      // no storage, or no room in it: remembered until the page goes
    }
  }

  /** A folder now has another path: the folders closed in it, and it, stay closed there. */
  private followMove(from: string, to: string): void {
    const closed = this.closed();
    if (![...closed].some((path) => isInLibraryFolder(from, path))) return;
    this.setClosed(new Set([...closed].map((path) => (isInLibraryFolder(from, path) ? to + path.slice(from.length) : path))));
  }

  protected selectTab(id: string): void {
    const tab = TAB_IDS.find((known) => known === id);
    if (tab !== undefined) this.urlTab.select(tab);
  }

  protected start(action: Action): void {
    if (this.busy()) return;
    // a new one is typed inside its folder, which is therefore open
    if (action.type === 'create' && this.closed().has(action.parent)) this.toggle(action.parent);
    this.actionError.set(undefined);
    this.trashed.set(undefined);
    this.destination.set(undefined);
    this.action.set(action);
  }

  protected cancel(): void {
    if (this.busy()) return;
    this.action.set(undefined);
    this.actionError.set(undefined);
  }

  /** Leaving the box keeps what was typed, as Enter does; leaving it empty or unchanged is leaving it be. */
  protected leave(name: string, unchanged = ''): void {
    if (name.trim() === '' || name.trim() === unchanged) this.cancel();
    else void this.commit(name);
  }

  /** The name typed for the action under way (a new workflow or folder, or another name for one) is to be used. */
  protected async commit(typed: string): Promise<void> {
    const action = this.action();
    if (!action || (action.type !== 'create' && action.type !== 'rename') || this.busy()) return;
    const name = typed.trim();
    const problem = libraryNameError(name);
    if (problem !== undefined) {
      this.actionError.set(`${problem}.`);
      return;
    }
    if (action.type === 'create') {
      const path = libraryPathIn(action.parent, name);
      if (!(await this.change('/api/workflows/create', { kind: action.kind, path }))) return;
      if (action.kind === 'workflow') await this.router.navigate([EDITOR_ROUTE], { queryParams: { path } });
    } else {
      const to = libraryPathIn(splitLibraryPath(action.path).parent, name);
      if (to !== action.path) await this.move(action, to);
      else this.cancel();
    }
  }

  protected async confirmDelete(): Promise<void> {
    const action = this.action();
    if (action?.type !== 'delete' || this.busy() || !(await this.released(action))) return;
    if (await this.change('/api/workflows/delete', { kind: action.kind, path: action.path })) await this.gone(action);
  }

  /** Puts a workflow in the trash, at once: Undo, or Restore in the trash, takes it out again. */
  protected async trash(path: string): Promise<void> {
    const item: Item = { kind: 'workflow', path };
    if (this.busy() || this.action() || !(await this.released(item))) return;
    const answer = await this.ask(isTrashResult, '/api/workflows/trash', { path }, (result) => result.library);
    if (!answer) return;
    this.trashed.set({ name: this.nameOf(path), path: answer.path });
    await this.gone(item);
  }

  /** Takes a workflow out of the trash, back to where it was. */
  protected async restore(path: string): Promise<void> {
    if (this.busy()) return;
    if (await this.ask(isTrashResult, '/api/workflows/restore', { path }, (result) => result.library)) this.trashed.set(undefined);
  }

  protected async confirmEmptyTrash(): Promise<void> {
    if (this.action()?.type !== 'empty-trash' || this.busy()) return;
    await this.change('/api/workflows/empty-trash', {});
  }

  /** The name of what is at a library path. */
  protected nameOf(path: string): string {
    return splitLibraryPath(path).name;
  }

  /** The keys of the list of folders: the arrows, Home and End go to another folder that can be chosen, Enter moves there. */
  protected destinationKey(event: KeyboardEvent): void {
    const choices = this.destinations().filter((destination) => !destination.current);
    const at = choices.findIndex((destination) => destination.path === this.destination());
    let next: Destination | undefined;
    if (event.key === 'ArrowDown') next = choices[Math.min(at + 1, choices.length - 1)];
    else if (event.key === 'ArrowUp') next = choices[Math.max(at - 1, 0)];
    else if (event.key === 'Home') next = choices[0];
    else if (event.key === 'End') next = choices.at(-1);
    else if (event.key === 'Enter') void this.confirmMove();
    else return;
    event.preventDefault();
    if (!next) return;
    this.destination.set(next.path);
    // (not in the test environment, which lays nothing out)
    const option = document.getElementById(`move-to-${this.destinations().indexOf(next)}`);
    if (typeof option?.scrollIntoView === 'function') option.scrollIntoView({ block: 'nearest' });
  }

  /** Moves what "Move to…" was asked for into the folder chosen: what dropping it on that folder does. */
  protected async confirmMove(): Promise<void> {
    const item = this.moving();
    const folder = this.destination();
    if (!item || folder === undefined || this.busy()) return;
    await this.move(item, libraryPathIn(folder, splitLibraryPath(item.path).name));
  }

  /** Moves a workflow or a folder to another path: another name, another folder. */
  private async move(item: Item, to: string): Promise<void> {
    if (!(await this.released(item))) return;
    if (!(await this.change('/api/workflows/move', { kind: item.kind, from: item.path, to }))) return;
    if (item.kind === 'folder') this.followMove(item.path, to);
    await this.gone(item);
  }

  /** Whether `item` is, or holds, the workflow the editor has. */
  private holdsOpen(item: Item): boolean {
    const open = this.file.path();
    if (open === undefined) return false;
    return item.kind === 'workflow' ? open === item.path : isInLibraryFolder(item.path, open);
  }

  /**
   * Before something is moved or deleted: if the editor has it, what it has not saved yet is saved where the
   * workflow still is, and if that cannot be done the user is asked whether to lose it. False if it is to stay.
   */
  private async released(item: Item): Promise<boolean> {
    return !this.holdsOpen(item) || this.file.mayLeave();
  }

  /** Asks the server to change the library, and shows the library as it then is. False, with `actionError` saying why, if it would not. */
  private async change(route: string, body: unknown): Promise<boolean> {
    return (await this.ask(isLibrary, route, body, (library) => library)) !== undefined;
  }

  /** change() for an answer that holds the library, and more: the answer, or undefined if it would not. */
  private async ask<T>(validator: Validator<T>, route: string, body: unknown, libraryOf: (answer: T) => Library): Promise<T | undefined> {
    this.busy.set(true);
    this.actionError.set(undefined);
    try {
      await this.file.settled();
      const answer = await apiPost(validator, route, body);
      this.library.set(libraryOf(answer));
      this.action.set(undefined);
      void this.picture();
      return answer;
    } catch (err) {
      this.actionError.set(errorMessage(err));
      return undefined;
    } finally {
      this.busy.set(false);
    }
  }

  /** Something is no longer where it was: if that is, or holds, the workflow the editor has, the editor lets go of it. */
  private async gone(item: Item): Promise<void> {
    if (this.holdsOpen(item)) await this.file.close();
  }

  protected dragStart(item: Item, event: DragEvent): void {
    if (this.action() || this.busy()) {
      event.preventDefault();
      return;
    }
    event.dataTransfer?.setData('text/plain', item.path);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    this.dragged.set(item);
  }

  protected dragEnd(): void {
    this.dragged.set(undefined);
    this.dropFolder.set(undefined);
  }

  /**
   * Whether what is being dragged could be dropped into `folder` ("" is the top): not where it is already, and
   * no folder into itself. Into the trash only a workflow, which is then deleted.
   */
  private droppable(folder: string): Item | undefined {
    const item = this.dragged();
    if (!item || splitLibraryPath(item.path).parent === folder) return undefined;
    if (folder === TRASH_FOLDER && item.kind !== 'workflow') return undefined;
    if (item.kind === 'folder' && isInLibraryFolder(item.path, folder)) return undefined;
    return item;
  }

  protected dragOver(folder: string, event: DragEvent): void {
    // (the places to drop lie inside one another: the innermost one is the one meant)
    event.stopPropagation();
    if (!this.droppable(folder)) return;
    event.preventDefault(); // which is what allows a drop here
    this.dropFolder.set(folder);
  }

  protected dragLeave(folder: string): void {
    if (this.dropFolder() === folder) this.dropFolder.set(undefined);
  }

  protected async drop(folder: string, event: DragEvent): Promise<void> {
    event.stopPropagation();
    const item = this.droppable(folder);
    this.dragEnd();
    if (!item) return;
    event.preventDefault();
    if (folder === TRASH_FOLDER) await this.trash(item.path);
    else await this.move(item, libraryPathIn(folder, splitLibraryPath(item.path).name));
  }
}
