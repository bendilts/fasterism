import { inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { isApiError } from '@fasterism/shared/api';
import { IMPORT_URL, isImportResult, isSharePlan, shareUrl, type SharePlan, type SharePlanRequest } from '@fasterism/shared/sharing';
import { apiPost, errorMessage } from '../api';
import { EDITOR_ROUTE, WorkflowFile } from '../files/workflow-file';

/** What the dialog of "Share this workflow" shows: the workflow, and what its file would hold, once that is known. */
export interface Sharing {
  readonly path: string;
  readonly title: string;
  readonly plan?: SharePlan;
  /** Why it cannot be shared as it is. */
  readonly problem?: string;
}

/** What the dialog of "Import a shared workflow" shows. */
export interface Importing {
  /** The file being taken in, while it is; none while one is still to be chosen. */
  readonly file?: string;
  readonly problem?: string;
}

/**
 * Sharing the open workflow as one file, and importing such a file (docs/sharing.md): what the two entries of
 * the menu do, and what their dialog (share-dialog.ts) shows meanwhile.
 */
@Injectable({ providedIn: 'root' })
export class WorkflowSharing {
  private readonly file = inject(WorkflowFile);
  private readonly router = inject(Router);

  readonly sharing = signal<Sharing | undefined>(undefined);
  readonly importing = signal<Importing | undefined>(undefined);

  /** Asks what sharing the open workflow would put into its file, and shows it: the download is the dialog's. */
  async share(): Promise<void> {
    const path = this.file.path();
    if (path === undefined) return;
    const asked: Sharing = { path, title: path.split('/').at(-1) ?? path };
    this.sharing.set(asked);
    try {
      // (what is shared is the workflow as it is saved)
      await this.file.settled();
      const request: SharePlanRequest = { path };
      const plan = await apiPost(isSharePlan, '/api/workflows/share/plan', request);
      if (this.sharing() === asked) this.sharing.set({ ...asked, plan });
    } catch (err) {
      if (this.sharing() === asked) this.sharing.set({ ...asked, problem: errorMessage(err) });
    }
  }

  /** Where the file of the workflow being shared is downloaded from. */
  downloadUrl(sharing: Sharing): string {
    return shareUrl(sharing.path);
  }

  /** Opens the dialog that asks for the file to import. */
  chooseImport(): void {
    this.importing.set({});
  }

  /** Sends a shared workflow to be imported, and opens it in the editor once it is in the library. */
  async import(file: File): Promise<void> {
    const working: Importing = { file: file.name };
    this.importing.set(working);
    try {
      const response = await fetch(IMPORT_URL, { method: 'POST', body: file, headers: { 'content-type': 'application/octet-stream' } });
      const answer: unknown = await response.json();
      if (!response.ok) throw new Error(isApiError(answer) ? answer.error : `The import failed (${response.status}).`);
      if (!isImportResult(answer)) throw new Error('Unexpected answer from the backend.');
      if (this.importing() !== working) return;
      this.importing.set(undefined);
      await this.router.navigate([EDITOR_ROUTE], { queryParams: { path: answer.path } });
    } catch (err) {
      if (this.importing() === working) {
        this.importing.set({ problem: err instanceof TypeError ? 'The backend is not answering.' : errorMessage(err) });
      }
    }
  }
}
