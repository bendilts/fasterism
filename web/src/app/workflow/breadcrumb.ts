import { Component, inject } from '@angular/core';
import { WorkflowStore } from './workflow-store';

/**
 * Shown inside a composite step: the workflow and the composites on the way in, each a way back out, to the
 * workflow or to any composite on the way.
 */
@Component({
  selector: 'app-breadcrumb',
  styleUrl: './breadcrumb.scss',
  template: `
    <button type="button" (click)="store.leaveTo(0)">{{ store.document().title || 'Untitled workflow' }}</button>
    @for (crumb of store.path(); track $index) {
      <span class="separator" data-icon="chevron_right" aria-hidden="true"></span>
      @if ($last) {
        <span class="current" aria-current="location">{{ crumb.name }}</span>
      } @else {
        <button type="button" (click)="store.leaveTo($index + 1)">{{ crumb.name }}</button>
      }
    }
  `,
  host: { class: 'breadcrumb', role: 'navigation', 'aria-label': 'Where this is in the workflow' },
})
export class Breadcrumb {
  protected readonly store = inject(WorkflowStore);
}
