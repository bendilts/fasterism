import { Component, computed, inject } from '@angular/core';
import { TIFF, tiffFileName } from '@fasterism/shared/tool/custom';
import { StepStatuses } from '../../execution/step-statuses';
import { Field } from '../field';
import { StepBody, type StepFor } from '../step-body';

/**
 * The TIFF step: its settings, and a Download button for the TIFF it gave (the picture on the step is a small
 * JPEG of it). There is something to download once the step is generated as it is now.
 */
@Component({
  selector: 'app-tiff-step',
  imports: [Field],
  styles: `
    @use 'step' as *;
    @use 'mixins' as *;

    :host {
      @include step-body;
    }

    .download {
      @include step-button;
      @include dim-when-disabled;
      color: inherit;
      text-decoration: none;
    }

    a.download:hover {
      background: var(--fill-hover);
    }
  `,
  template: `
    @let params = step().params;
    <app-field name="name" [field]="fields.name" [value]="params.name" (commit)="setParam('name', $event)" />
    <app-field name="bits" [field]="fields.bits" [value]="params.bits" (commit)="setParam('bits', $event)" />
    @if (url(); as href) {
      <a class="download" [href]="href" [download]="fileName()" draggable="false">Download</a>
    } @else if (!store.locked()) {
      <button type="button" class="download" disabled title="Generate this step to have a TIFF to download">Download</button>
    }
  `,
})
export class TiffStep extends StepBody<StepFor<typeof TIFF.id>> {
  private readonly statuses = inject(StepStatuses);

  protected readonly fields = TIFF.fields;

  /** Where the TIFF is, if the step is generated as it is now. */
  protected readonly url = computed(() => this.statuses.output(this.store.pathTo(this.nodeId()), TIFF.outputs[0].id));
  /** What the download is called: after the document, wherever in it the step is. */
  protected readonly fileName = computed(() => tiffFileName(this.step().params.name, this.store.shown().title));
}
