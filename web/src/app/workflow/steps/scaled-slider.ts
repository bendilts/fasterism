import { Component, computed, input, output, signal } from '@angular/core';

/** How a slider's places stand for values: the value at a place from 0 to 1, and the place of a value. */
export interface SliderScale {
  readonly at: (position: number) => number;
  readonly place: (value: number) => number;
}

/**
 * A scale for the slider of a setting's own row (`Field`'s `scaled`): the slider is then between the label and
 * the box, scaled so, in place of whatever slider the setting's definition has. `label` is what the slider is
 * called to assistive technology where that is more than the setting's name ("Stretch, on a logarithmic
 * scale"), `hint` its tooltip.
 */
export interface ScaledBy {
  readonly scale: SliderScale;
  readonly label?: string;
  readonly hint?: string;
}

/** How many places the slider has: fine enough that a step of it is not seen in the picture. */
const STEPS = 1000;

/**
 * A slider for a setting whose useful values are not spread evenly over its range (a factor that may be 5 or
 * 500, a level that is found among the first thousandths): where the thumb is, from 0 to 1, is turned into
 * the value by `at`, and a value into its place by `place`. A logarithmic slider is
 * `at = (p) => max ** p` with `place = (v) => Math.log(v) / Math.log(max)`.
 *
 * Like the slider of FieldInput it changes nothing itself: while it is dragged `draft` says where it is, and
 * letting go (or a key) is `commit`. It has no box for the exact value. A setting gets it on its own row, between
 * its label and its box, by giving its `Field` the scale:
 *
 *     <app-field name="stretch" [field]="field" [value]="stretch()" [scaled]="{ scale: STRETCH, label: 'Stretch, on a logarithmic scale' }"
 *       (draft)="sketch($event)" (commit)="set($event)" />
 *
 * By itself (`<app-scaled-slider label="…" [value] [at] [place] (draft) (commit)>`) it is for a number that is
 * no setting of a step: how hard a picture is stretched. `label` is what it is called to assistive technology,
 * which is told the value and not the place.
 */
@Component({
  selector: 'app-scaled-slider',
  styles: `
    :host {
      display: flex;
    }
    input {
      flex: 1;
      width: 100%;
      min-width: 0;
      height: 1.2rem;
      margin: 0;
      accent-color: var(--slider, var(--accent));
    }
  `,
  template: `
    <input
      type="range"
      #range
      min="0"
      [max]="steps"
      step="1"
      [attr.aria-label]="label()"
      [attr.aria-valuetext]="value()"
      [title]="hint() ?? label()"
      [value]="thumb()"
      (input)="slide(range.valueAsNumber, false)"
      (change)="slide(range.valueAsNumber, true)"
    />
  `,
})
export class ScaledSlider {
  readonly label = input.required<string>();
  /** The tooltip, if it is to say more than the label. */
  readonly hint = input<string>();
  readonly value = input.required<number>();
  /** The value at a place of the slider, from 0 to 1. */
  readonly at = input.required<(position: number) => number>();
  /** Where on the slider a value is, from 0 to 1. */
  readonly place = input.required<(value: number) => number>();
  /** Where the slider is while it is dragged: to be shown, not kept. */
  readonly draft = output<number>();
  readonly commit = output<number>();

  protected readonly steps = STEPS;
  /** Where the thumb was last put by hand. */
  private readonly slid = signal<number | undefined>(undefined);
  /**
   * Where the thumb is: where it was put, for as long as that still stands for the value (several places can
   * give one value, once it is rounded: the thumb must not jump back to the first of them, or a key could
   * never step past), and otherwise the place of the value.
   */
  protected readonly thumb = computed(() => {
    const slid = this.slid();
    const value = this.value();
    if (slid !== undefined && this.at()(slid / STEPS) === value) return slid;
    return Math.round(Math.min(1, Math.max(0, this.place()(value))) * STEPS);
  });

  protected slide(position: number, done: boolean): void {
    if (!Number.isFinite(position)) return;
    this.slid.set(position);
    const value = this.at()(position / STEPS);
    if (done) this.commit.emit(value);
    else this.draft.emit(value);
  }
}
