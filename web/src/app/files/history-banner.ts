import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { dateAndTime } from './time';
import { WorkflowFile } from './workflow-file';

/**
 * Shown above the canvas while a save from the history is on it instead of the workflow: says so, and which,
 * and has the two ways out: back to the workflow as it is, or with this version as what it is from now on.
 */
@Component({
  selector: 'app-history-banner',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './history-banner.scss',
  template: `
    @if (file.viewing(); as save) {
      <span class="mark" data-icon="history" aria-hidden="true"></span>
      <p>
        <strong>An earlier version</strong>, as saved {{ when() }}{{ save.label ? ' (' + save.label + ')' : '' }}. It can be looked at, not
        changed.
      </p>
      <button
        type="button"
        class="revert"
        title="Make this version the workflow again. What it is now stays in the history."
        (click)="file.revert()"
      >
        Revert to this version
      </button>
      <button type="button" (click)="file.viewCurrent()">Back to the current version</button>
    }
  `,
  host: { role: 'status' },
})
export class HistoryBanner {
  protected readonly file = inject(WorkflowFile);
  protected readonly when = computed(() => {
    const save = this.file.viewing();
    return save ? dateAndTime(save.time) : '';
  });
}
