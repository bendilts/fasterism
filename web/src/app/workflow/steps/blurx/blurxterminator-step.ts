import { Component, computed, inject } from '@angular/core';
import { setParams } from '@fasterism/shared/workflow/edit';
import { StepStatuses, type MeasuredPsf } from '../../../execution/step-statuses';
import { GenericStep } from '../generic-step';
import { psfFigures } from '../preprocessing/describe';
import { RealPreview } from '../real-preview/real-preview';
import { RealPreviewedStep } from '../real-preview/real-previewed-step';

const AUTO = 'auto_nonstellar_psf';
const DIAMETER = 'nonstellar_diameter';
/** The largest PSF diameter BlurXTerminator takes, in pixels (its `nonstellar_diameter`). */
export const LARGEST_PSF = 8;

/**
 * The PSF diameter to type in for a measured FWHM: to the 0.1 pixel the setting has, and no more than
 * BlurXTerminator takes. `clamped` when the stars are wider than that: the image is oversampled.
 */
export function psfDiameter(fwhm: number): { readonly value: number; readonly clamped: boolean } {
  const rounded = Math.round(fwhm * 10) / 10;
  return { value: Math.min(LARGEST_PSF, rounded), clamped: rounded > LARGEST_PSF };
}

/**
 * The BlurXTerminator step: the settings as every tool without a body of its own has them (GenericStep),
 * and its real preview beside the step (RealPreviewedStep), as RealPreviewStep has them; and under the settings
 * the PSF measured on the same image by a Measure PSF step (StepStatuses.measuredPsf), with a button that
 * turns the automatic PSF off and types the measured FWHM in as the PSF diameter (RC Astro: "this should be
 * set to the FWHM of stars in the image"; BlurXTerminator then takes the PSF to be round). Or, without a
 * measurement, what to do to have one.
 */
@Component({
  selector: 'app-blurxterminator-step',
  imports: [GenericStep, RealPreview],
  styles: `
    @use '../step' as *;

    :host {
      @include step-body;
    }
    .preview {
      @include step-preview;
    }
    .psf {
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
      font-size: 0.85em;
    }
    .psf p {
      margin: 0;
      overflow-wrap: anywhere;
    }
    .psf .note {
      @include step-note;
    }
    .psf .advice {
      color: var(--error-text);
    }
    .psf button {
      @include step-button;
      display: inline-flex;
      align-items: center;
      gap: 0.2rem;
    }
  `,
  template: `
    <app-generic-step [nodeId]="nodeId()" [step]="step()" [hosted]="hosted()" />
    <div class="psf">
      <p class="measured" [class.note]="measured().state !== 'measured'">{{ said() }}</p>
      @if (clamped()) {
        <p class="advice">
          The stars are wider than the largest PSF diameter BlurXTerminator takes ({{ largest }} px): the image is oversampled. Binning it
          2× is advised (RC Astro: it "can be safely down-sampled by a factor of two").
        </p>
      }
      <button type="button" class="use" [disabled]="disabled()" [title]="title()" (click)="useMeasured()">
        <span data-icon="straighten" aria-hidden="true"></span>
        Use measured PSF
      </button>
    </div>
    @if (previewing()) {
      <aside class="preview"><app-real-preview [of]="preview" /></aside>
    }
  `,
})
export class BlurXTerminatorStep extends RealPreviewedStep {
  private readonly stepStatuses = inject(StepStatuses);

  protected readonly largest = LARGEST_PSF;
  protected readonly measured = computed((): MeasuredPsf => this.stepStatuses.measuredPsf(this.path()));
  /** What the button would type in. */
  private readonly diameter = computed(() => {
    const measured = this.measured();
    return measured.state === 'measured' ? psfDiameter(measured.results.fwhm) : undefined;
  });
  protected readonly clamped = computed(() => this.diameter()?.clamped ?? false);
  /** The step is set to the measured PSF already. */
  private readonly matching = computed(() => {
    const diameter = this.diameter();
    return diameter !== undefined && this.params()[AUTO] === false && this.params()[DIAMETER] === diameter.value;
  });
  protected readonly disabled = computed(() => this.store.readOnly() || this.diameter() === undefined || this.matching());

  protected readonly said = computed(() => {
    const measured = this.measured();
    switch (measured.state) {
      case 'measured':
        return `Measured PSF: ${psfFigures(measured.results)}.`;
      case 'not-generated':
        return `There is a Measure PSF step on this image ("${measured.label}"): generate it to see the PSF here.`;
      case 'none':
        return 'Add a Measure PSF step on the same image to see its PSF here, and to use it as the PSF diameter.';
      case 'unconnected':
        return 'Connect an image, and a Measure PSF step on the same image, to see its PSF here.';
    }
  });

  protected readonly title = computed(() => {
    const diameter = this.diameter();
    if (diameter === undefined) return 'There is no PSF measured on this image to use';
    if (this.matching()) return `The step uses the measured PSF already: a PSF diameter of ${diameter.value} px`;
    return `Turn the automatic PSF off and set the PSF diameter to ${diameter.value} px`;
  });

  /** Turns the automatic PSF off and sets the PSF diameter to the FWHM measured: one edit, undone as one. */
  protected useMeasured(): void {
    const diameter = this.diameter();
    if (diameter === undefined || this.disabled()) return;
    this.apply(setParams(this.nodeId(), { ...this.params(), [AUTO]: false, [DIAMETER]: diameter.value }, 'Use the measured PSF'));
  }
}
