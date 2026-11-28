import { Component, inject, signal } from '@angular/core';
import { WorkflowStore } from '../workflow/workflow-store';
import { WorkflowFile } from './workflow-file';

/**
 * In the middle of the header while the editor is showing: the workflow's title, and beside it how the saving
 * is going. The title is the name of the workflow's file, and changing it renames the file (WorkflowFile).
 */
@Component({
  selector: 'app-workflow-title',
  styleUrl: './workflow-title.scss',
  templateUrl: './workflow-title.html',
})
export class WorkflowTitle {
  protected readonly store = inject(WorkflowStore);
  protected readonly file = inject(WorkflowFile);
  /** What is in the box while it is being typed in, which the box is as wide as; undefined when it is the title. */
  protected readonly typed = signal<string | undefined>(undefined);
  /** Why the title typed last could not be the workflow's name. */
  protected readonly renameError = signal<string | undefined>(undefined);

  /**
   * Takes the workflow's title from its box: the file is renamed, which is not an edit and not undone by
   * undo. A name that cannot be used leaves everything as it was, and says why beside the box.
   */
  protected async rename(box: HTMLInputElement): Promise<void> {
    this.renameError.set(await this.file.rename(box.value));
    box.value = this.store.document().title;
    this.typed.set(undefined);
  }
}
