import { Component, inject } from '@angular/core';
import { WorkflowStore } from './workflow-store';

/**
 * Shown inside a composite step: the workflow and the composites on the way in, each a way back out, to the
 * workflow or to any composite on the way. Where the canvas is confined to one composite (`WorkflowStore.confine`:
 * the viewer of a composite), the way out ends at that one.
 */
@Component({
  selector: 'app-breadcrumb',
  styleUrl: './breadcrumb.scss',
  template: `
    @let floor = store.floor();
    @if (floor === 0) {
      <button type="button" (click)="store.leaveTo(0)">{{ store.document().title || 'Untitled workflow' }}</button>
    }
    @for (crumb of store.path(); track $index) {
      <!-- (where the canvas is confined to one composite, that one is where the way out begins) -->
      @if ($index >= floor - 1) {
        @if (floor === 0 || $index >= floor) {
          <span class="separator" data-icon="chevron_right" aria-hidden="true"></span>
        }
        @if ($last) {
          <span class="current" aria-current="location">{{ crumb.name }}</span>
        } @else {
          <button type="button" (click)="store.leaveTo($index + 1)">{{ crumb.name }}</button>
        }
      }
    }
  `,
  host: { class: 'breadcrumb', role: 'navigation', 'aria-label': 'Where this is in the workflow' },
})
export class Breadcrumb {
  protected readonly store = inject(WorkflowStore);
}
