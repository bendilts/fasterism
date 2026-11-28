import { Component, inject } from '@angular/core';
import { WorkflowFile } from '../files/workflow-file';
import { Modal } from '../modal/modal';
import { WorkflowStore } from './workflow-store';

/**
 * The dialog that stops everything when what the editor holds can no longer be saved (`WorkflowFile.conflict`):
 * the workflow is no longer where it was, or its file was changed into something that what is here cannot be
 * carried over to. (What others save while the workflow is open here is no such thing: it is taken in as it
 * comes.) It cannot be dismissed: there is nothing to go back to. Its one button leads back to the workflows,
 * or loads the page again.
 */
@Component({
  selector: 'app-workflow-conflict',
  imports: [Modal],
  styleUrl: './workflow-conflict.scss',
  template: `
    @if (file.conflict(); as conflict) {
      @if (conflict === 'gone') {
        <app-modal label="This workflow is no longer here">
          <div class="conflict">
            <h2>This workflow is no longer here</h2>
            <p>
              “{{ store.document().title }}” has been deleted, or moved by other means than this app, since this window opened it. There is
              nowhere left to save to, so nothing more is saved from this window.
            </p>
            <p>Go back to the workflows to open it where it is now, if it still exists. What was changed here since then was not saved.</p>
            <div class="buttons">
              <button type="button" class="primary" (click)="file.leave()">Back to the workflows</button>
            </div>
          </div>
        </app-modal>
      } @else {
        <app-modal label="This workflow was changed somewhere else">
          <div class="conflict">
            <h2>This workflow was changed somewhere else</h2>
            <p>
              The file of “{{ store.document().title }}” has been changed since this window last saw it, into something that cannot be read
              as a workflow just now. Saving from here would replace it, so nothing more is saved from this window.
            </p>
            <p>Load the page again once the file is a workflow again, to carry on from it. The last change made here was not saved.</p>
            <div class="buttons">
              <button type="button" class="primary" (click)="file.reload()">Load the page again</button>
            </div>
          </div>
        </app-modal>
      }
    }
  `,
})
export class WorkflowConflict {
  protected readonly file = inject(WorkflowFile);
  protected readonly store = inject(WorkflowStore);
}
