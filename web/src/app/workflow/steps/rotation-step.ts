import { Component, computed } from '@angular/core';
import { StepBody } from '../step-body';
import { GenericStep } from './generic-step';

/**
 * The quarter turns, named as the image turns on the screen: clockwise. The step's angle is in radians and
 * counter-clockwise, so 90° clockwise is -π/2 and 270° is the quarter turn the other way. With exactly these
 * angles (and the image's size not kept, as it is unless turned on) Siril moves the pixels and interpolates
 * nothing.
 */
const PRESETS = [
  { label: '90°', title: 'Rotate 90° clockwise', angle: -Math.PI / 2 },
  { label: '180°', title: 'Rotate 180°', angle: Math.PI },
  { label: '270°', title: 'Rotate 270° clockwise (90° counter-clockwise)', angle: Math.PI / 2 },
] as const;

/** The Rotation step (Siril's rotate): a button for each quarter turn, which sets the angle, above the settings as any step shows them. */
@Component({
  selector: 'app-rotation-step',
  imports: [GenericStep],
  styles: `
    @use 'mixins' as *;
    @use 'step' as *;

    :host {
      @include step-body;
    }
    .presets {
      @include row(0.3rem);
    }
    button {
      @include step-button;
      flex: 1;

      &.on {
        border-color: var(--accent);
        background: translucent(var(--accent), 25%);
      }
    }
  `,
  template: `
    <div class="presets" role="group" aria-label="Rotate by">
      @for (preset of presets; track preset.label) {
        <button
          type="button"
          [class.on]="preset.angle === angle()"
          [attr.aria-pressed]="preset.angle === angle()"
          [title]="preset.title"
          (click)="setParam('angle', preset.angle)"
        >
          {{ preset.label }}
        </button>
      }
    </div>
    <app-generic-step [nodeId]="nodeId()" [step]="step()" />
  `,
})
export class RotationStep extends StepBody {
  protected readonly presets = PRESETS;
  protected readonly angle = computed((): unknown => {
    const params: Readonly<Record<string, unknown>> = this.step().params;
    return params['angle'];
  });
}
