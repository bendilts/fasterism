import { Component, computed, inject } from '@angular/core';
import type { ImageSize } from '@fasterism/shared/tool/realpreview';
import { StepStatuses } from '../../../execution/step-statuses';
import { StepBody } from '../../step-body';
import { arrivingSize } from '../crop/arriving';
import { GenericStep, type FieldNote } from '../generic-step';
import { decidingSetting, resampledSize } from './size';

const IMAGE_INPUT = 'in_image';

/**
 * What a Resample step says of the size it gives: the size in pixels, from the size of the image arriving and
 * the settings as they are (size.ts), or why it cannot say it.
 */
export function resampledNote(params: Readonly<Record<string, unknown>>, arriving: ImageSize | 'unknown' | 'none'): string {
  if (arriving === 'none') return 'The size this gives is said here once the step before this one has been generated.';
  if (arriving === 'unknown')
    return 'The size of the image arriving is not known: its picture was made before sizes were kept. Generate the step before this one again to see the size this gives.';
  const result = resampledSize(params, arriving);
  const from = `${arriving.width} × ${arriving.height} px`;
  if ('refused' in result) return `The step would fail: ${result.refused}.`;
  const { size } = result;
  if (size.width === arriving.width && size.height === arriving.height) return `Leaves the image at ${from}.`;
  return `Gives ${size.width} × ${size.height} px, from ${from}.`;
}

/**
 * The Resample step (Siril's resample): the settings as the generic step has them, and under the factor (or
 * the size) the size in pixels the step gives the image arriving, as the settings are now. The size of the
 * image arriving is asked of the server once the step before has been generated (crop/arriving.ts).
 */
@Component({
  selector: 'app-resample-step',
  imports: [GenericStep],
  styles: `
    @use '../step' as *;

    :host {
      @include step-body;
    }
  `,
  template: `<app-generic-step [nodeId]="nodeId()" [step]="step()" [hosted]="hosted()" [notes]="notes()" />`,
})
export class ResampleStep extends StepBody {
  private readonly statuses = inject(StepStatuses);
  /** The step's place in the document: the composites it is inside of, then itself (as PreviewedStep has it). */
  private readonly place = computed(() => {
    const within = this.within();
    const owner = within[0] ?? this.nodeId();
    return [...this.store.pathTo(owner), ...within.slice(1), ...(this.hosted() ? [this.nodeId()] : [])];
  });
  private readonly source = computed(() => this.statuses.arriving(this.place(), IMAGE_INPUT));
  private readonly size = arrivingSize(() => this.source());

  protected readonly notes = computed((): Readonly<Record<string, FieldNote>> => {
    const params: Readonly<Record<string, unknown>> = this.step().params;
    const size = this.size();
    if (size === undefined && this.source() !== undefined) return {};
    return { [decidingSetting(params)]: { text: resampledNote(params, this.source() === undefined ? 'none' : (size ?? 'none')) } };
  });
}
