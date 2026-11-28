import { afterNextRender, Component, computed, ElementRef, inject, Injector, input } from '@angular/core';
import { Promotion, STEP_ID } from './promotion';

/**
 * For a step body that is one control and has no settings shown one by one (the curves): the toggle that shows
 * the whole control on the composite the step is inside of, and, while it is on, the box with the name it has
 * there. What `Field` has before the name of a single setting, as a row of its own. Outside a composite there
 * is nothing to show it on, and the row is only its label, if that is `always` wanted.
 *
 * With `parameter` the row is for one parameter of a Pixel math step (the step holds them as one text):
 * the composite then shows that number, under the constant's name until another is typed.
 */
@Component({
  selector: 'app-hoist-row',
  styleUrl: './field.scss',
  host: { class: 'hoistable', '[hidden]': '!hoistable() && !always()' },
  template: `
    @let shown = hoisted();
    @if (hoistable()) {
      <button
        type="button"
        class="hoist"
        [class.on]="shown !== undefined"
        [attr.aria-pressed]="shown !== undefined"
        [attr.aria-label]="'Show ' + label() + ' on the composite'"
        [title]="
          shown === undefined
            ? 'Show this on “' + promotion.composite() + '” itself, to change it without opening the composite'
            : 'Shown on “' + promotion.composite() + '”. Click to show it only in here'
        "
        (click)="toggle()"
      >
        <span [attr.data-icon]="shown === undefined ? 'toggle_off' : 'toggle_on'" aria-hidden="true"></span>
      </button>
    }
    @if (shown !== undefined) {
      <input
        #box
        type="text"
        class="hoisted"
        autocomplete="off"
        spellcheck="false"
        [attr.aria-label]="'Name of ' + label() + ' on the composite'"
        [title]="'What this is called on “' + promotion.composite() + '”'"
        [placeholder]="label()"
        [value]="shown.name"
        (change)="rename(box)"
        (keydown.enter)="box.blur()"
        (keydown.escape)="box.value = shown.name; box.blur()"
      />
    } @else {
      <span class="name">{{
        hoistable() && !always() ? (parameter() === undefined ? 'Show on the composite' : 'Show ' + label() + ' on the composite') : label()
      }}</span>
    }
  `,
})
export class HoistRow {
  /** The setting that stands for the control: a field of the step's tool, or what a composite calls a setting it shows. */
  readonly name = input.required<string>();
  /** What the control is called: its name on the composite until another is typed. */
  readonly label = input.required<string>();
  /** The label is shown also where there is no composite to show the control on. */
  readonly always = input(false);
  /** The row is for this parameter of a Pixel math step, which the field `name` holds with the others as one text. */
  readonly parameter = input<string>();

  protected readonly promotion = inject(Promotion);
  private readonly stepId = inject(STEP_ID, { optional: true });
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  protected readonly hoistable = computed(() => this.stepId !== null && this.promotion.possible());
  protected readonly hoisted = computed(() => (this.stepId ? this.promotion.of(this.stepId(), this.name(), this.parameter()) : undefined));

  protected toggle(): void {
    if (!this.stepId) return;
    const on = this.hoisted() === undefined;
    this.promotion.set(this.stepId(), this.name(), on ? this.label() : undefined, undefined, this.parameter());
    if (!on) return;
    afterNextRender(
      () => {
        const box = this.host.querySelector<HTMLInputElement>('.hoisted');
        box?.focus();
        box?.select();
      },
      { injector: this.injector },
    );
  }

  protected rename(box: HTMLInputElement): void {
    if (!this.stepId) return;
    this.promotion.set(this.stepId(), this.name(), box.value.trim() || this.label(), undefined, this.parameter());
    box.value = this.hoisted()?.name ?? box.value;
  }
}
