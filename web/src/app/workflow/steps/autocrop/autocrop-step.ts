import { Component, computed, inject } from '@angular/core';
import type { AutoCropResults } from '@fasterism/shared/execution/results';
import type { AUTO_CROP } from '@fasterism/shared/tool/custom';
import { StepStatuses } from '../../../execution/step-statuses';
import { PreviewedStep } from '../../previewed-step';
import type { StepFor } from '../../step-body';
import type { Box } from '../crop/crop';
import { CropPreview } from '../crop/crop-preview';
import { GenericStep } from '../generic-step';
import { StepResultsPanel } from '../preprocessing/step-results';

const IMAGE_INPUT = 'in_image';

/**
 * The Auto crop step: its settings as the generic step has them, what the last run kept in words
 * (StepResultsPanel), and beside the step, once it is touched, the rectangle that run chose drawn on the picture
 * of the image arriving, with what was cut away darker, as the crop step draws its own (CropPreview, here only
 * shown: the rectangle is the step's to choose, from its settings). The rectangle is what the worker reports
 * (its `autocrop` operation: server/worker/ops_tools.py), so it is there only after a run as the step is now.
 */
@Component({
  selector: 'app-autocrop-step',
  imports: [CropPreview, GenericStep, StepResultsPanel],
  styles: `
    @use '../step' as *;

    :host {
      @include step-body;
    }
    .preview {
      @include step-preview;
    }
    .preview p {
      margin: 0;
      opacity: 0.7;
    }
  `,
  template: `
    <app-generic-step [nodeId]="nodeId()" [step]="step()" [hosted]="hosted()" />
    @if (results(); as measured) {
      <app-step-results [results]="measured" />
    }
    @if (previewing()) {
      <aside class="preview">
        @let measured = results();
        @let url = source();
        @if (measured === undefined) {
          <p>Generate the step to see here the part of the image it keeps.</p>
        } @else if (url === undefined) {
          <p>There is no picture of the image arriving here: generate the step before this one to see on it what is kept.</p>
        } @else {
          <app-crop-preview
            [url]="url"
            [size]="{ width: measured.width, height: measured.height }"
            [box]="box()"
            [fixed]="true"
            [captioned]="false"
            what="The part the last run kept"
          />
        }
      </aside>
    }
  `,
})
export class AutoCropStep extends PreviewedStep<StepFor<typeof AUTO_CROP.id>> {
  private readonly stepStatuses = inject(StepStatuses);

  /** What the last run as the step is now kept, if it said. */
  protected readonly results = computed((): AutoCropResults | undefined => {
    const results = this.stepStatuses.results(this.path());
    return results?.kind === 'autocrop' ? results : undefined;
  });
  protected readonly box = computed((): Box | undefined => {
    const results = this.results();
    return results ? { left: results.left, top: results.top, right: results.right, bottom: results.bottom } : undefined;
  });
  /** The picture of the image arriving at the step. */
  protected readonly source = computed(() => this.arriving(IMAGE_INPUT));
}
