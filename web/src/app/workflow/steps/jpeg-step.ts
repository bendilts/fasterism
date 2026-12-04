import { Component, computed, inject } from '@angular/core';
import { JPEG, jpegFileName } from '@fasterism/shared/tool/custom';
import { StepStatuses } from '../../execution/step-statuses';
import { Field } from '../field';
import { StepBody, type StepFor } from '../step-body';

/**
 * The JPEG step: its settings, and a Download button for the JPEG it gave, whole (the picture on the step is a
 * small one). There is something to download once the step is generated as it is now.
 */
@Component({
  selector: 'app-jpeg-step',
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
    <app-field name="quality" [field]="fields.quality" [value]="params.quality" (commit)="setParam('quality', $event)" />
    @if (url(); as href) {
      <a class="download" [href]="href" [download]="fileName()" draggable="false">Download</a>
    } @else if (!store.locked()) {
      <button type="button" class="download" disabled title="Generate this step to have a JPEG to download">Download</button>
    }
  `,
})
export class JpegStep extends StepBody<StepFor<typeof JPEG.id>> {
  private readonly statuses = inject(StepStatuses);

  protected readonly fields = JPEG.fields;

  /** Where the JPEG is, if the step is generated as it is now. */
  protected readonly url = computed(() => this.statuses.output(this.store.pathTo(this.nodeId()), JPEG.outputs[0].id));
  /** What the download is called: after the document, wherever in it the step is. */
  protected readonly fileName = computed(() => jpegFileName(this.step().params.name, this.store.shown().title));
}
