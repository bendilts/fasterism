import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { COMPOSITE_FILE_EXTENSION, guidanceFrom, isCompositeLibrary } from '@fasterism/shared/workflow/composites';
import { libraryNameError } from '@fasterism/shared/workflow/library';
import { ApiRequestError, apiPost, errorMessage } from '../api';
import { SavedComposites } from './saved-composites';

/** A dropped file with the name of a composite that is installed already: whether it replaces that one is asked. */
export interface InstallConflict {
  readonly name: string;
  readonly fileName: string;
  readonly composite: unknown;
}

export interface Installed {
  readonly name: string;
  readonly guidance: string;
}

/** What became of the files of one drop. */
export interface InstallReport {
  /** The composites that were installed: each by name, with what its file says of when to use it ("" if nothing). */
  readonly installed: readonly Installed[];
  /** Why a file was not, one line a file. */
  readonly problems: readonly string[];
  /** The ones still asked about, the first of them now. */
  readonly conflicts: readonly InstallConflict[];
}

/** Whether what is dragged over the window is files from outside the browser (and not a line of a list of the app's own). */
function carriesFiles(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes('Files') === true;
}

/**
 * Installing composites by dropping their files (docs/composites.md, "Dropping a file"): a `.composite` file
 * dropped anywhere on the app, whatever page is showing, is saved to the top of the Composites folder under the
 * name of its file, as "Upload…" on the start page does, and a dialog (CompositeInstallDialog) then says what
 * was installed and how it is used. While files are dragged over the window `over` holds, and the dialog's
 * component covers the window with where to drop them.
 */
@Injectable({ providedIn: 'root' })
export class CompositeInstaller {
  private readonly saved = inject(SavedComposites);
  /** Files are being dragged over the window. */
  readonly over = signal(false);
  /** Files are with the server. */
  readonly busy = signal(false);
  /** What became of the files last dropped, until the dialog that says so is closed. */
  readonly report = signal<InstallReport | undefined>(undefined);
  /** Counts the composites installed here, for whoever lists them (the start page) to read them again. */
  readonly changes = signal(0);

  /** From the first time anything asks for it (the app does, as it starts), the files dropped on the window are taken. */
  constructor() {
    const document = inject(DOCUMENT);
    // Before anything in the page hears of them (capture): a list of the app's own that takes drops of its
    // lines is not asked about files, and the browser never opens a dropped file in place of the app.
    const options = { capture: true };
    const dragOver = (event: DragEvent): void => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      this.over.set(true);
    };
    const dragLeave = (event: DragEvent): void => {
      // (leaving the window: to nothing of the page)
      if (carriesFiles(event) && event.relatedTarget === null) this.over.set(false);
    };
    const drop = (event: DragEvent): void => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      this.over.set(false);
      void this.install([...(event.dataTransfer?.files ?? [])]);
    };
    document.addEventListener('dragover', dragOver, options);
    document.addEventListener('dragleave', dragLeave, options);
    document.addEventListener('drop', drop, options);
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('dragover', dragOver, options);
      document.removeEventListener('dragleave', dragLeave, options);
      document.removeEventListener('drop', drop, options);
    });
  }

  /**
   * Installs each file as the composite its name says ("Finish.composite" is "Finish"), if it holds one that
   * can be used here. One with the name of a composite that is installed is asked about (`resolve`); what was
   * not taken is said, a line a file.
   */
  async install(files: readonly File[]): Promise<void> {
    if (files.length === 0 || this.busy()) return;
    this.busy.set(true);
    const installed: Installed[] = [];
    const problems: string[] = [];
    const conflicts: InstallConflict[] = [];
    for (const file of files) {
      try {
        if (!file.name.endsWith(COMPOSITE_FILE_EXTENSION))
          throw new Error(`It is not a ${COMPOSITE_FILE_EXTENSION} file: only composites are installed by dropping them here.`);
        const name = file.name.slice(0, -COMPOSITE_FILE_EXTENSION.length);
        const problem = libraryNameError(name);
        if (problem !== undefined) throw new Error(`${problem}.`);
        let composite: unknown;
        try {
          composite = JSON.parse(await file.text());
        } catch {
          throw new Error('It cannot be read as a composite.');
        }
        try {
          await this.save(name, composite, false);
          installed.push({ name, guidance: guidanceFrom(composite) });
        } catch (err) {
          if (!(err instanceof ApiRequestError) || err.status !== 409) throw err;
          conflicts.push({ name, fileName: file.name, composite });
        }
      } catch (err) {
        problems.push(`${file.name}: ${errorMessage(err)}`);
      }
    }
    this.busy.set(false);
    this.report.set({ installed, problems, conflicts });
    if (installed.length > 0) this.changed();
  }

  /** The answer for the file being asked about: it replaces the composite of its name, or is left out. */
  async resolve(replace: boolean): Promise<void> {
    const report = this.report();
    const [conflict, ...conflicts] = report?.conflicts ?? [];
    if (!report || !conflict || this.busy()) return;
    let { installed, problems } = report;
    if (replace) {
      this.busy.set(true);
      try {
        await this.save(conflict.name, conflict.composite, true);
        installed = [...installed, { name: conflict.name, guidance: guidanceFrom(conflict.composite) }];
        this.changed();
      } catch (err) {
        problems = [...problems, `${conflict.fileName}: ${errorMessage(err)}`];
      } finally {
        this.busy.set(false);
      }
    }
    const left = { installed, problems, conflicts };
    // (nothing installed and nothing wrong: every file was one to leave out, and there is nothing to say)
    this.report.set(installed.length + problems.length + conflicts.length === 0 ? undefined : left);
  }

  close(): void {
    if (!this.busy()) this.report.set(undefined);
  }

  private async save(name: string, composite: unknown, replace: boolean): Promise<void> {
    await apiPost(isCompositeLibrary, '/api/composites/save', { path: name, composite, replace });
  }

  private changed(): void {
    this.changes.update((count) => count + 1);
    void this.saved.refresh();
  }
}
