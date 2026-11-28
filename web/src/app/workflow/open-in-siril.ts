import { inject, Injectable, signal } from '@angular/core';
import { isEditOpened, type EditRequest } from '@fasterism/shared/generation';
import type { ToolDefinition } from '@fasterism/shared/tool/definition';
import type { NodeId } from '@fasterism/shared/workflow/ids';
import { apiPost, errorMessage } from '../api';
import { WorkflowFile } from '../files/workflow-file';
import { WorkflowStore } from './workflow-store';

/** What a step says about its image's trip to Siril, under its "Open in Siril" button. */
export interface OpenNote {
  /** `working`: on its way there; `open`: Siril shows it; `error`: something did not work. */
  readonly kind: 'working' | 'open' | 'error';
  readonly text: string;
}

/**
 * Whether a step of this tool has "Open in Siril": every tool that is given an image to work on, on an input
 * for one file. Not a composite (its steps inside have it) nor the plumbing of the canvas (the inputs and
 * outputs of a composite, what it displays, the coalescing steps), which does nothing to what it is brought.
 */
export function opensInSiril(tool: ToolDefinition | undefined): boolean {
  if (!tool || tool.kind === 'composite' || tool.categories.includes('Structure')) return false;
  return tool.inputs.some((port) => port.kind === 'file');
}

/**
 * "Open in Siril": the image that arrives at a step, shown in Siril itself, the application with its windows, to
 * look at closely or to try by hand what the step is to do.
 *
 * `open` asks the server for it (POST /api/steps/edit): what is before the step is generated first, if it is
 * not yet, and Siril is started on the image arriving. Nothing comes back from there: what is found out in
 * Siril is set on the step here, by hand.
 *
 * What a step has to say about it is its note, shown under its button until the next one replaces it. Like the
 * selection, the notes are how the workflow is looked at and no part of it.
 */
@Injectable({ providedIn: 'root' })
export class OpenInSiril {
  private readonly store = inject(WorkflowStore);
  private readonly file = inject(WorkflowFile);

  /** By the step's place: the composites it is inside of, then its id, joined with "/". */
  readonly #notes = signal<ReadonlyMap<string, OpenNote>>(new Map());

  private key(id: NodeId): string {
    return this.store.pathTo(id).join('/');
  }

  /** What the step on the canvas with this id has to say, if anything. */
  note(id: NodeId): OpenNote | undefined {
    return this.#notes().get(this.key(id));
  }

  private say(key: string, note: OpenNote): void {
    this.#notes.update((notes) => new Map(notes).set(key, note));
  }

  /** Shows the image that arrives at a step of the canvas in Siril. */
  async open(id: NodeId): Promise<void> {
    const key = this.key(id);
    if (this.#notes().get(key)?.kind === 'working') return;
    this.say(key, { kind: 'working', text: 'Getting the image ready and opening Siril…' });
    try {
      // sound: the store's document is a valid workflow, here read-only
      const file = this.file.path();
      const request = {
        workflow: this.store.document(),
        ...(file === undefined ? {} : { file }),
        target: this.store.pathTo(id),
      } as EditRequest;
      const opened = await apiPost(isEditOpened, '/api/steps/edit', request);
      const [port] = opened.images;
      this.say(key, {
        kind: 'open',
        text:
          `Siril shows the image this step is given${port === undefined ? '' : ` on “${port}”`}. ` +
          'Nothing comes back from Siril: set here what you settle on there.',
      });
    } catch (err) {
      this.say(key, { kind: 'error', text: errorMessage(err) });
    }
  }
}
