import { Component, computed, inject, input, signal } from '@angular/core';
import { Promotion, STEP_ID } from './promotion';

/**
 * Under a number that is shown on the composite its step is inside of: the ends of the slider it is there. With
 * both, the composite shows the number as a slider between them (whatever it is in its own step: a constant of
 * a Pixel math step's parameters is only a number there); with neither, as its step does. The box beside that slider
 * takes whatever the setting does, so the ends say where it is set by feel, not what it may be.
 */
@Component({
  selector: 'app-hoist-range',
  styles: `
    @use 'mixins' as *;

    :host {
      display: block;
      font-size: 0.85em;
    }
    :host(:empty) {
      display: none;
    }
    .range {
      @include row(0.3rem);
      opacity: 0.8;
    }
    input {
      @include text-field(0.05rem 0.25rem);
      box-sizing: border-box;
      flex: 1;
      width: 4rem;
      min-width: 0;
    }
    .refused input {
      border-color: var(--error);
    }
  `,
  template: `
    @if (shown(); as setting) {
      <span
        class="range"
        [class.refused]="refused()"
        [title]="
          'The ends of the slider this number is on “' +
          promotion.composite() +
          '”. Both empty: shown there as it is in here. The box beside the slider still takes any value the setting does.'
        "
      >
        <span>Slider from</span>
        <input
          #min
          type="number"
          step="any"
          placeholder="least"
          [attr.aria-label]="'Least of the slider of ' + setting.name + ' on the composite'"
          [value]="setting.range?.min ?? ''"
          (change)="set(min.value, max.value)"
          (keydown.enter)="min.blur()"
        />
        <span>to</span>
        <input
          #max
          type="number"
          step="any"
          placeholder="most"
          [attr.aria-label]="'Most of the slider of ' + setting.name + ' on the composite'"
          [value]="setting.range?.max ?? ''"
          (change)="set(min.value, max.value)"
          (keydown.enter)="max.blur()"
        />
      </span>
    }
  `,
})
export class HoistRange {
  /** Which field of its step's tool the setting is. */
  readonly name = input.required<string>();
  /** The setting is this parameter of a Pixel math step, which the field holds with the others as one text. */
  readonly parameter = input<string>();

  protected readonly promotion = inject(Promotion);
  private readonly stepId = inject(STEP_ID, { optional: true });

  /** What the setting is called on the composite and the ends it has there; undefined if it is not shown there. */
  protected readonly shown = computed(() => (this.stepId ? this.promotion.of(this.stepId(), this.name(), this.parameter()) : undefined));
  /** What the boxes hold are no two ends to run a slider between. */
  protected readonly refused = signal(false);

  /** Both boxes filled, the least below the most: those are the ends. Both empty: none. Anything else waits for the other box. */
  protected set(least: string, most: string): void {
    if (!this.stepId) return;
    const [min, max] = [least.trim(), most.trim()];
    if (min === '' && max === '') {
      this.refused.set(false);
      this.promotion.range(this.stepId(), this.name(), this.parameter(), undefined);
      return;
    }
    if (min === '' || max === '') return void this.refused.set(false);
    const range = { min: Number(min), max: Number(max) };
    const possible = Number.isFinite(range.min) && Number.isFinite(range.max) && range.min < range.max;
    this.refused.set(!possible || !this.promotion.range(this.stepId(), this.name(), this.parameter(), range));
  }
}
