import { Component, computed, DestroyRef, effect, ElementRef, inject, signal, viewChild } from '@angular/core';
import {
  MAX_GUIDANCE_LENGTH,
  COMPOSITE_FILE_EXTENSION,
  compositesIn,
  isCompositeDownload,
  isCompositeLibrary,
  isCompositeTrashResult,
  type CompositeFolder,
  type CompositeKind,
  type CompositeLibrary as Library,
  type SavedComposite,
} from '@fasterism/shared/workflow/composites';
import { isInLibraryFolder, isInTrash, libraryNameError, libraryPathIn, splitLibraryPath } from '@fasterism/shared/workflow/library';
import { apiGet, ApiRequestError, apiPost, errorMessage } from '../api';
import { CompositeInstaller } from './composite-installer';
import { SavedComposites } from './saved-composites';
import { ago, dateAndTime } from '../files/time';
import { Modal } from '../modal/modal';

/** A saved composite or a folder of them, by its path. */
interface Item {
  readonly kind: CompositeKind;
  readonly path: string;
}

/** What is being done just now: one thing at a time, typed or confirmed where it applies. */
type Action =
  | { readonly type: 'create'; readonly parent: string }
  | ({ readonly type: 'rename' } & Item)
  | ({ readonly type: 'delete' } & Item)
  | ({ readonly type: 'move' } & Item)
  | { readonly type: 'guidance'; readonly path: string; readonly name: string; readonly guidance: string }
  | { readonly type: 'empty-trash' };

/** A folder that what is being moved could go into, as the list of them shows it. */
interface Destination {
  /** "" is the Composites folder itself: the top. */
  readonly path: string;
  readonly name: string;
  readonly depth: number;
  /** It is where the thing is now, so not somewhere to move it to. */
  readonly current: boolean;
}

/**
 * One line of the tree: a folder, a composite, the place where the name of a new folder is typed, or the
 * trash, under everything else. `trashed`: in the trash, where there is only restoring and deleting for good.
 */
type Row =
  | {
      readonly type: 'folder';
      readonly key: string;
      readonly depth: number;
      readonly folder: CompositeFolder;
      readonly open: boolean;
      readonly count: number;
      readonly trashed: boolean;
    }
  | {
      readonly type: 'composite';
      readonly key: string;
      readonly depth: number;
      readonly composite: SavedComposite;
      readonly trashed: boolean;
    }
  | { readonly type: 'create'; readonly key: string; readonly depth: number }
  | { readonly type: 'trash'; readonly key: string; readonly depth: number; readonly open: boolean; readonly count: number };

/**
 * On the start page, under the workflows: the composites saved for re-use (the `.composite` files of the home
 * directory's Composites folder), as a tree of folders. They get there from the editor ("Save composite for
 * re-use" in the ☰ menu) or as files from elsewhere (Upload), and each can be downloaded as its file, to give
 * to someone. Like the workflows they are renamed where their name stands, and moved by dragging onto a folder
 * or with "Move to…". A file that cannot be used here (it needs a tool this build does not have) is listed,
 * and says so.
 *
 * Deleting a composite puts it in the trash at once, with a notice to undo that by: the trash is the last line
 * of the tree, closed whenever the page is shown, and what is in it is restored from there or deleted for
 * good (after asking), one at a time or all of it ("Empty trash"). Nothing in it is offered as a step.
 */
@Component({
  selector: 'app-composite-library',
  imports: [Modal],
  // the tree looks like the one of the workflows above it
  styleUrls: ['../files/workflow-selector.scss', './composite-library.scss'],
  templateUrl: './composite-library.html',
})
export class CompositeLibrary {
  private readonly saved = inject(SavedComposites);
  /** Everything saved, as the server last said; undefined until it has. */
  protected readonly library = signal<Library | undefined>(undefined);
  /** Why it could not be read. */
  protected readonly error = signal<string | undefined>(undefined);

  protected readonly action = signal<Action | undefined>(undefined);
  /** Why the action could not be done as asked. */
  protected readonly actionError = signal<string | undefined>(undefined);
  /** Why files that were uploaded were not taken, one line a file. */
  protected readonly uploadErrors = signal<readonly string[]>([]);
  /** Files that were uploaded and have the name of a composite that is there: each is asked about, the first of them now. */
  protected readonly conflicts = signal<readonly { readonly path: string; readonly fileName: string; readonly composite: unknown }[]>([]);
  /** The action is with the server. */
  protected readonly busy = signal(false);

  /** The folders shown closed. */
  private readonly closed = signal<ReadonlySet<string>>(new Set());
  /** The trash is shown open: only after it is opened, every time the page is shown. */
  protected readonly trashOpen = signal(false);
  /** The composite just put in the trash, for as long as that can be undone from the notice that says so. */
  protected readonly trashed = signal<{ readonly name: string; readonly path: string } | undefined>(undefined);
  /** What is being dragged to another folder, and the folder it is over. */
  protected readonly dragged = signal<Item | undefined>(undefined);
  protected readonly dropFolder = signal<string | undefined>(undefined);

  /** What "Move to…" is moving, while its list of folders is showing. */
  protected readonly moving = computed(() => {
    const action = this.action();
    return action?.type === 'move' ? action : undefined;
  });
  /** The composite whose "when to use it" is being written, while the dialog for it is showing. */
  protected readonly describing = computed(() => {
    const action = this.action();
    return action?.type === 'guidance' ? action : undefined;
  });
  protected readonly maxGuidance = MAX_GUIDANCE_LENGTH;
  /** The folders it could go to, in the order of the tree: every folder but the one being moved and what is inside that. */
  protected readonly destinations = computed((): Destination[] => {
    const item = this.moving();
    const library = this.library();
    if (!item || !library) return [];
    const here = splitLibraryPath(item.path).parent;
    const destinations: Destination[] = [];
    const list = (folder: CompositeFolder, depth: number): void => {
      if (item.kind === 'folder' && folder.path === item.path) return;
      destinations.push({
        path: folder.path,
        name: folder.path === '' ? 'All composites' : folder.name,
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
  protected readonly chosenId = computed(() => {
    const index = this.destinations().findIndex((destination) => destination.path === this.destination());
    return index < 0 ? null : `composite-move-to-${index}`;
  });

  protected readonly now = signal(Date.now());
  /** The box a name is typed into: there is at most one. */
  private readonly box = viewChild<ElementRef<HTMLInputElement>>('box');
  /** The browser's file chooser, and the folder what it gives is for. */
  private readonly chooser = viewChild.required<ElementRef<HTMLInputElement>>('chooser');
  private uploadInto = '';
  protected readonly extension = COMPOSITE_FILE_EXTENSION;

  protected readonly rows = computed((): Row[] => {
    const library = this.library();
    if (!library) return [];
    const action = this.action();
    const closed = this.closed();
    const rows: Row[] = [];
    const list = (folder: CompositeFolder, depth: number, trashed: boolean): void => {
      if (action?.type === 'create' && action.parent === folder.path) rows.push({ type: 'create', key: `create:${folder.path}`, depth });
      for (const inner of folder.folders) {
        const open = !closed.has(inner.path);
        rows.push({ type: 'folder', key: `folder:${inner.path}`, depth, folder: inner, open, count: compositesIn(inner).length, trashed });
        if (open) list(inner, depth + 1, trashed);
      }
      for (const composite of folder.composites)
        rows.push({ type: 'composite', key: `composite:${composite.path}`, depth, composite, trashed });
    };
    list(library.root, 0, false);
    // (the trash is there with nothing else, so that what is deleted can be found again)
    const open = this.trashOpen();
    rows.push({ type: 'trash', key: 'trash', depth: 0, open, count: compositesIn(library.trash).length });
    if (open) list(library.trash, 1, true);
    return rows;
  });

  /** Nothing is saved, but for what may be in the trash. */
  protected readonly nothingSaved = computed(() => {
    const root = this.library()?.root;
    return root !== undefined && root.folders.length === 0 && root.composites.length === 0;
  });

  constructor() {
    void this.refresh();
    // a composite installed by dropping its file on the app (CompositeInstaller) is one more here
    const installer = inject(CompositeInstaller);
    let seen = installer.changes();
    effect(() => {
      if (installer.changes() !== seen) {
        seen = installer.changes();
        void this.refresh();
      }
    });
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
      this.library.set(await apiGet(isCompositeLibrary, '/api/composites'));
      this.error.set(undefined);
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  protected ago(time: number): string {
    return ago(time, this.now());
  }
  protected readonly dateAndTime = dateAndTime;

  /** What is being done to this row, if anything. */
  protected acting(kind: CompositeKind, path: string): 'rename' | 'delete' | 'move' | undefined {
    const action = this.action();
    return action &&
      action.type !== 'create' &&
      action.type !== 'empty-trash' &&
      action.type !== 'guidance' &&
      action.kind === kind &&
      action.path === path
      ? action.type
      : undefined;
  }

  protected toggle(folder: string): void {
    this.closed.update((closed) => {
      const next = new Set(closed);
      if (!next.delete(folder)) next.add(folder);
      return next;
    });
  }

  protected start(action: Action): void {
    if (this.busy()) return;
    // a new folder is typed inside its folder, which is therefore open
    if (action.type === 'create' && this.closed().has(action.parent)) this.toggle(action.parent);
    this.actionError.set(undefined);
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

  /** The name typed for the action under way (a new folder, or another name for something) is to be used. */
  protected async commit(typed: string): Promise<void> {
    const action = this.action();
    if (
      !action ||
      action.type === 'delete' ||
      action.type === 'move' ||
      action.type === 'empty-trash' ||
      action.type === 'guidance' ||
      this.busy()
    )
      return;
    const name = typed.trim();
    const problem = libraryNameError(name);
    if (problem !== undefined) {
      this.actionError.set(`${problem}.`);
      return;
    }
    if (action.type === 'create') await this.change('/api/composites/folder', { path: libraryPathIn(action.parent, name) });
    else {
      const to = libraryPathIn(splitLibraryPath(action.path).parent, name);
      if (to !== action.path) await this.move(action, to);
      else this.cancel();
    }
  }

  /** What was typed of when to use the composite is what its file says from now on (nothing, if it was emptied). */
  protected async saveGuidance(guidance: string): Promise<void> {
    const action = this.describing();
    if (!action || this.busy()) return;
    if (await this.change('/api/composites/guidance', { path: action.path, guidance })) void this.saved.refresh();
  }

  protected async confirmDelete(): Promise<void> {
    const action = this.action();
    if (action?.type !== 'delete' || this.busy()) return;
    if (await this.change('/api/composites/delete', { kind: action.kind, path: action.path })) this.forget(action.path);
  }

  /** Whether a path is in the trash: what is there is only restored or deleted for good. */
  protected readonly isInTrash = isInTrash;

  /** Puts a composite in the trash at once, and says so, with the means to undo it. */
  protected async trash(composite: SavedComposite): Promise<void> {
    const path = await this.changeTo('/api/composites/trash', { path: composite.path });
    if (path !== undefined) this.trashed.set({ name: composite.name, path });
  }

  /** Takes a composite out of the trash, back where it was. */
  protected async restore(path: string): Promise<void> {
    if ((await this.changeTo('/api/composites/restore', { path })) !== undefined) this.forget(path);
  }

  /** The composite that was put in the trash last comes back. */
  protected async undoTrash(): Promise<void> {
    const trashed = this.trashed();
    if (trashed) await this.restore(trashed.path);
  }

  protected async confirmEmptyTrash(): Promise<void> {
    if (this.action()?.type !== 'empty-trash' || this.busy()) return;
    if (await this.change('/api/composites/empty-trash', {})) this.trashed.set(undefined);
  }

  /** What was in the trash at `path` is not any more: the notice about it goes. */
  private forget(path: string): void {
    if (this.trashed()?.path === path) this.trashed.set(undefined);
  }

  /** The name of what is at a path. */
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
    const option = document.getElementById(`composite-move-to-${this.destinations().indexOf(next)}`);
    if (typeof option?.scrollIntoView === 'function') option.scrollIntoView({ block: 'nearest' });
  }

  /** Moves what "Move to…" was asked for into the folder chosen: what dropping it on that folder does. */
  protected async confirmMove(): Promise<void> {
    const item = this.moving();
    const folder = this.destination();
    if (!item || folder === undefined || this.busy()) return;
    await this.move(item, libraryPathIn(folder, splitLibraryPath(item.path).name));
  }

  private move(item: Item, to: string): Promise<boolean> {
    return this.change('/api/composites/move', { kind: item.kind, from: item.path, to });
  }

  /** Asks the server for a change, and shows everything as it then is. False, with `actionError` saying why, if it would not. */
  private async change(route: string, body: unknown): Promise<boolean> {
    const done = await this.ask(async () => {
      this.library.set(await apiPost(isCompositeLibrary, route, body));
      return true;
    });
    return done === true;
  }

  /** change, for the routes that answer with where a composite went: that path, or undefined if it would not. */
  private changeTo(route: string, body: unknown): Promise<string | undefined> {
    return this.ask(async () => {
      const { library, path } = await apiPost(isCompositeTrashResult, route, body);
      this.library.set(library);
      return path;
    });
  }

  private async ask<T>(asking: () => Promise<T>): Promise<T | undefined> {
    if (this.busy()) return undefined;
    this.busy.set(true);
    this.actionError.set(undefined);
    try {
      const answer = await asking();
      this.action.set(undefined);
      return answer;
    } catch (err) {
      this.actionError.set(errorMessage(err));
      return undefined;
    } finally {
      this.busy.set(false);
    }
  }

  /** Opens the browser's file chooser, for composite files to put into `folder` ("" is the top). */
  protected chooseFiles(folder: string): void {
    if (this.busy()) return;
    this.uploadInto = folder;
    this.chooser().nativeElement.click();
  }

  /**
   * Files were chosen: each is saved as the composite its name says ("Finish.composite" is "Finish"), if it
   * holds one that can be used here and there is none of that name in the folder yet. What was not taken is
   * said, a line a file; the rest is.
   */
  protected async upload(chooser: HTMLInputElement): Promise<void> {
    const files = [...(chooser.files ?? [])];
    chooser.value = ''; // so that choosing the same file again is a change again
    if (files.length === 0 || this.busy()) return;
    this.busy.set(true);
    this.action.set(undefined);
    this.actionError.set(undefined);
    const errors: string[] = [];
    for (const file of files) {
      const name = file.name.endsWith(COMPOSITE_FILE_EXTENSION) ? file.name.slice(0, -COMPOSITE_FILE_EXTENSION.length) : file.name;
      try {
        const problem = libraryNameError(name);
        if (problem !== undefined) throw new Error(`${problem}.`);
        let composite: unknown;
        try {
          composite = JSON.parse(await file.text());
        } catch {
          throw new Error(`It is not a ${COMPOSITE_FILE_EXTENSION} file.`);
        }
        const path = libraryPathIn(this.uploadInto, name);
        // one of that name is there: whether to replace it is asked, once the rest is in
        const library = this.library();
        if (library && compositesIn(library.root).some((composite) => composite.path === path)) {
          this.conflicts.update((conflicts) => [...conflicts, { path, fileName: file.name, composite }]);
          continue;
        }
        try {
          this.library.set(await apiPost(isCompositeLibrary, '/api/composites/save', { path, composite, replace: false }));
        } catch (err) {
          // (it got there since the list was read, or differs only in the case of its letters)
          if (!(err instanceof ApiRequestError) || err.status !== 409) throw err;
          this.conflicts.update((conflicts) => [...conflicts, { path, fileName: file.name, composite }]);
        }
      } catch (err) {
        errors.push(`${file.name}: ${errorMessage(err)}`);
      }
    }
    this.uploadErrors.set(errors);
    this.busy.set(false);
  }

  /** The answer for the uploaded file being asked about: it replaces the composite of its name, or is left out. */
  protected async resolveConflict(replace: boolean): Promise<void> {
    const [conflict] = this.conflicts();
    if (!conflict || this.busy()) return;
    if (replace) {
      this.busy.set(true);
      try {
        const { path, composite } = conflict;
        this.library.set(await apiPost(isCompositeLibrary, '/api/composites/save', { path, composite, replace: true }));
      } catch (err) {
        this.uploadErrors.update((errors) => [...errors, `${conflict.fileName}: ${errorMessage(err)}`]);
      } finally {
        this.busy.set(false);
      }
    }
    this.conflicts.update((conflicts) => conflicts.slice(1));
  }

  /** Hands the browser a composite's file, as it is on disk, to keep or to give to someone. */
  protected async download(composite: SavedComposite): Promise<void> {
    this.actionError.set(undefined);
    try {
      const { fileName, text } = await apiGet(isCompositeDownload, `/api/composites/file?path=${encodeURIComponent(composite.path)}`);
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      this.actionError.set(errorMessage(err));
    }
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

  /** Whether what is being dragged could be dropped into `folder` ("" is the top): not where it is already, and no folder into itself. */
  private droppable(folder: string): Item | undefined {
    const item = this.dragged();
    if (!item || splitLibraryPath(item.path).parent === folder) return undefined;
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
    await this.move(item, libraryPathIn(folder, splitLibraryPath(item.path).name));
  }
}
