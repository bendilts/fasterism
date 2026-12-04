import { inject, afterRenderEffect, Component, computed, ElementRef, input, output, signal, viewChild } from '@angular/core';
import {
  defaultValues,
  sliderEnds,
  type EnumField,
  type FieldDefinition,
  type NumberField,
  type TableField,
} from '@fasterism/shared/tool/field';
import { COEFFICIENT_DECIMALS, exponentRange, fromScientific, logPlace, logValue, scientific } from '@fasterism/shared/tool/logscale';
import { isArray, isNumber, isRecord, isUnknown } from '@fasterism/shared/validator';
import { DirectoryBrowser } from '../settings/directory-browser';
import { WorkflowStore } from './workflow-store';
import { ScaledSlider, type ScaledBy } from './steps/scaled-slider';

const isRows = isArray(isRecord(isUnknown));
const isNumbers = isArray(isNumber);

/** How near its detent a slider must be dragged to stop there, as a part of its range. */
const DETENT_REACH = 0.02;
/** More decimals than a slider's step ever has. */
const SLIDER_DECIMALS = 6;
/** From how many decimals on a number's box beside a slider is a wider one: 0.000181 does not fit the usual. */
const LONG_DECIMALS = 5;
/** How many places a logarithmic slider has: a step of one is a fortieth of a tenfold. */
const LOG_STEPS = 440;

/**
 * The control for one field of a tool, chosen by the field's type, with no label. It never changes anything
 * itself: when the user has finished a change (not on every keystroke) and the result is a valid value for
 * the field, `commit` emits it. A change that cannot be made valid puts the old value back.
 *
 * A number that is a `slider` gets a slider over its range (or over the slider's own ends, where it has them:
 * the box then takes what is beyond them, and the thumb stays at the end) and a box with the exact value beside
 * it. While the slider is dragged `draft` says where it is, and letting go commits. A logarithmic one
 * (`scale: 'log'`) has its value written beside it in scientific notation, a coefficient and a power
 * of ten, each a box of its own. A step that knows where a number's useful values are gives the scale itself
 * (`scaled`: a cube towards black, a logarithm), and the slider beside the box is then that one.
 *
 * A text that names a folder (`chooser: 'directory'`) gets a Browse button that opens the folder chooser:
 * here, so that the field has it wherever it is shown.
 */
@Component({
  selector: 'app-field-input',
  imports: [DirectoryBrowser, ScaledSlider],
  styleUrl: './field-input.scss',
  templateUrl: './field-input.html',
})
export class FieldInput {
  /** Whether the document is only looked at for good (the viewer of a shared workflow): there is no folder to browse for then. */
  protected readonly locked = inject(WorkflowStore).locked;
  readonly field = input.required<FieldDefinition>();
  readonly value = input.required<unknown>();
  /** For a number: the scale of the slider beside its box, in place of what its definition says (ScaledBy). */
  readonly scaled = input<ScaledBy>();
  readonly commit = output<unknown>();
  /**
   * A value on its way to a commit: where a slider is while it is being dragged. Nothing is to be changed for
   * it, only shown (a live preview); the commit that ends the drag follows, with the value the slider stops at.
   */
  readonly draft = output<unknown>();

  /** A slider has been taken hold of with the pointer and not let go yet: only then does it stop at its detent. */
  private sliding = false;

  /** Whether the folder chooser is open. */
  protected readonly browsing = signal(false);
  /** Whether the text in the JSON box cannot be read as JSON (it is then not committed). */
  protected readonly badJson = signal(false);

  protected readonly rows = computed(() => {
    const value = this.value();
    return isRows(value) ? value : [];
  });
  protected readonly numbersText = computed(() => {
    const value = this.value();
    return isNumbers(value) ? value.join(', ') : '';
  });
  protected readonly jsonText = computed(() => JSON.stringify(this.value(), null, 1) ?? '');

  protected choose(path: string): void {
    this.browsing.set(false);
    this.commit.emit(path);
  }

  private readonly select = viewChild<ElementRef<HTMLSelectElement>>('select');

  constructor() {
    // A choice that holds none of its options shows none as chosen. The options alone cannot say so: when the
    // one that was chosen stops being it, the browser takes the first for chosen, whatever the empty one says.
    afterRenderEffect(() => {
      const select = this.select()?.nativeElement;
      const field = this.field();
      this.value();
      if (select && field.type === 'enum' && !this.offers(field)) select.value = '';
    });
  }

  /** Whether the value is one of a choice's options. */
  protected offers(field: EnumField): boolean {
    const value = this.value();
    return field.options.some((option) => option.value === value);
  }

  protected columnsOf(field: TableField): { id: string; field: FieldDefinition }[] {
    return Object.entries(field.columns).map(([id, column]) => ({ id, field: column }));
  }

  protected stepOf(field: NumberField): number | 'any' {
    if (field.integer) return 1;
    return field.decimals === undefined ? 'any' : Number(`1e-${field.decimals}`); // 10 ** -5 is 0.000009999999999999999
  }

  /** The ends a slider runs between: its own, or the field's range (field.ts, `sliderEnds`). */
  protected endsOf(field: NumberField): { readonly min: number; readonly max: number } {
    return sliderEnds(field) ?? { min: field.min ?? 0, max: field.max ?? 1 };
  }

  /** The value as a number, for a slider: the default while it is none. */
  protected numberOf(field: NumberField): number {
    const value = this.value();
    return typeof value === 'number' && Number.isFinite(value) ? value : field.default;
  }

  /** Whether the box beside a slider is to be the wider one: the field's values are written with many decimals. */
  protected long(field: NumberField): boolean {
    return !field.integer && (field.decimals ?? 0) >= LONG_DECIMALS;
  }

  /** The step of a slider: a two-hundredth of what it runs over, or 1 for whole numbers. */
  protected sliderStep(field: NumberField): number {
    const { min, max } = this.endsOf(field);
    return field.integer ? 1 : (max - min) / 200;
  }

  /** How far along a slider its detent is, from 0 to 1; undefined if it has none. */
  protected detentAt(field: NumberField): number | undefined {
    const { min, max } = this.endsOf(field);
    return field.slider?.detent === undefined ? undefined : (field.slider.detent - min) / (max - min);
  }

  protected grab(): void {
    this.sliding = true;
  }

  /**
   * A slider has moved, and is not let go yet. Dragged to within reach of its detent it stops there; the keys
   * move it a step at a time and are left alone, or they could never step off the detent.
   */
  protected slide(field: NumberField, range: HTMLInputElement, box: HTMLInputElement): void {
    const { min, max } = this.endsOf(field);
    let value = range.valueAsNumber;
    if (!Number.isFinite(value)) return;
    const detent = field.slider?.detent;
    if (this.sliding && detent !== undefined && Math.abs(value - detent) <= (max - min) * DETENT_REACH) value = detent;
    // (a step of 0.01 is not exactly that in binary)
    value = Number(value.toFixed(SLIDER_DECIMALS));
    range.value = String(value);
    box.value = String(value);
    this.draft.emit(value);
  }

  /** A slider let go, or moved by a key: where it is now is the value. */
  protected commitSlider(field: NumberField, range: HTMLInputElement): void {
    this.sliding = false;
    this.commitNumber(field, range);
  }

  /** A number as the field takes it: rounded to a whole number, or to as many decimals as the field has, and clamped into its range. */
  private fitted(field: NumberField, typed: number): number {
    let value = typed;
    if (field.integer) value = Math.round(value);
    else if (field.decimals !== undefined && field.decimals >= 0) value = Number(value.toFixed(Math.min(field.decimals, 100)));
    if (field.min !== undefined) value = Math.max(field.min, value);
    if (field.max !== undefined) value = Math.min(field.max, value);
    return value;
  }

  /**
   * Rounds what was typed (to a whole number, or to as many decimals as the field has) and clamps it into the
   * field's range; text that is not a number is dropped.
   */
  protected commitNumber(field: NumberField, input: HTMLInputElement): void {
    if (!Number.isFinite(input.valueAsNumber)) {
      input.value = String(this.value());
      return;
    }
    const value = this.fitted(field, input.valueAsNumber);
    input.value = String(value);
    this.commit.emit(value);
  }

  // ---- a logarithmic slider ----

  protected readonly logSteps = LOG_STEPS;

  /** Where the thumb of a logarithmic slider is for the value. */
  protected logThumb(field: NumberField): number {
    const value = this.value();
    const { min, max } = this.logEnds(field);
    return Math.round(logPlace(typeof value === 'number' ? value : field.default, min, max) * LOG_STEPS);
  }

  /** The value in scientific notation: the coefficient with its two decimals, and the power of ten. */
  protected scientificOf(field: NumberField): { readonly coefficient: string; readonly exponent: number } {
    const value = this.value();
    const { coefficient, exponent } = scientific(typeof value === 'number' ? value : field.default);
    return { coefficient: coefficient.toFixed(COEFFICIENT_DECIMALS), exponent };
  }

  /** The ends of a logarithmic slider. */
  private logEnds(field: NumberField): { readonly min: number; readonly max: number } {
    return sliderEnds(field) ?? { min: field.min ?? 1, max: field.max ?? 10 };
  }

  /** The powers of ten the box takes: those of the field's own range, where it has one, which may reach beyond the slider. */
  protected exponentsOf(field: NumberField): { readonly low: number; readonly high: number } {
    const ends = this.logEnds(field);
    return exponentRange(field.min !== undefined && field.min > 0 ? field.min : ends.min, field.max ?? ends.max);
  }

  /** The value at the thumb, as the field takes it; the two boxes are made to say it. */
  private logAt(field: NumberField, range: HTMLInputElement, coefficient: HTMLInputElement, exponent: HTMLInputElement): number {
    const { min, max } = this.logEnds(field);
    const value = this.fitted(field, logValue(range.valueAsNumber / LOG_STEPS, min, max));
    this.write(value, coefficient, exponent);
    return value;
  }

  private write(value: number, coefficient: HTMLInputElement, exponent: HTMLInputElement): void {
    const written = scientific(value);
    coefficient.value = written.coefficient.toFixed(COEFFICIENT_DECIMALS);
    exponent.value = String(written.exponent);
  }

  protected slideLog(field: NumberField, range: HTMLInputElement, coefficient: HTMLInputElement, exponent: HTMLInputElement): void {
    if (Number.isFinite(range.valueAsNumber)) this.draft.emit(this.logAt(field, range, coefficient, exponent));
  }

  protected commitLog(field: NumberField, range: HTMLInputElement, coefficient: HTMLInputElement, exponent: HTMLInputElement): void {
    if (Number.isFinite(range.valueAsNumber)) this.commit.emit(this.logAt(field, range, coefficient, exponent));
  }

  /**
   * A coefficient or a power of ten typed: the value they make together, as the field takes it. A coefficient
   * typed outside 1 to 9.99 is fine (20 × 10⁻³ is 2 × 10⁻²); what is not a number puts the value back.
   */
  protected commitScientific(field: NumberField, coefficient: HTMLInputElement, exponent: HTMLInputElement): void {
    const c = coefficient.valueAsNumber;
    const e = exponent.valueAsNumber;
    const current = this.value();
    const value = Number.isFinite(c) && Number.isFinite(e) ? this.fitted(field, fromScientific(c, Math.round(e))) : undefined;
    this.write(value ?? (typeof current === 'number' ? current : field.default), coefficient, exponent);
    if (value !== undefined) this.commit.emit(value);
  }

  /** A list of numbers, typed with commas or spaces between them. */
  protected commitNumbers(input: HTMLInputElement): void {
    const parts = input.value.split(/[\s,;]+/).filter((part) => part !== '');
    const numbers = parts.map(Number);
    if (numbers.every(Number.isFinite)) this.commit.emit(numbers);
    else input.value = this.numbersText();
  }

  protected commitJson(text: string): void {
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      this.badJson.set(true);
      return;
    }
    this.badJson.set(false);
    this.commit.emit(value);
  }

  protected setCell(row: number, column: string, value: unknown): void {
    this.commit.emit(this.rows().map((r, index) => (index === row ? { ...r, [column]: value } : r)));
  }

  protected addRow(field: TableField): void {
    this.commit.emit([...this.rows(), defaultValues(field.columns)]);
  }

  protected removeRow(row: number): void {
    this.commit.emit(this.rows().filter((_, index) => index !== row));
  }
}
