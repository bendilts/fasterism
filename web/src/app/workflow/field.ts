import { afterNextRender, Component, computed, ElementRef, inject, Injector, input, output } from '@angular/core';
import { canonicalJson } from '@fasterism/shared/delta';
import type { FilterPart } from '@fasterism/shared/filters';
import type { FieldDefinition } from '@fasterism/shared/tool/field';
import { findTool } from '@fasterism/shared/tool/registry';
import { dependsOnFilter, filterPartsFor } from '@fasterism/shared/workflow/promoted';
import { FieldInput } from './field-input';
import { HoistRange } from './hoist-range';
import { LabelHelp, SettingHelp, STEP_TOOL } from './label-help';
import { Promotion, STEP_ID } from './promotion';
import type { ScaledBy } from './steps/scaled-slider';

/** What the parts of a filter are called where one is picked for a setting. */
const PART_NAMES: Readonly<Record<FilterPart, string>> = {
  name: 'name',
  wavelength: 'wavelength',
  bandwidth: 'bandwidth',
  narrowband: 'narrowband',
  spccName: 'name in Siril',
};

/**
 * One setting as a row of a step: the field's label and its control. `commit` emits a finished, valid change.
 *
 * Inside a composite, a setting that says which field of its step it is (`name`) has a toggle before its
 * label: on, the setting is shown on the composite step too, and the label is a box that holds the name it has
 * there (Promotion). Settings given the same name there are one setting of the composite. Under it, for a
 * setting of a type that can hold a part of a filter, is what it takes from the filter chosen on the composite:
 * nothing, or that part. A setting known to depend on the filter starts out taking its part, under the name
 * "Filter" (promote, in promoted.ts). Under a number are the ends of the slider it is on the composite, if it is
 * to be one there (HoistRange).
 */
@Component({
  selector: 'app-field',
  imports: [FieldInput, HoistRange, LabelHelp],
  styleUrl: './field.scss',
  host: { '[class.hoistable]': 'hoistable()', '[attr.data-changed]': "changed() ? '' : null" },
  template: `
    @let f = field();
    @let shown = hoisted();
    @if (hoistable()) {
      <button
        type="button"
        class="hoist"
        [class.on]="shown !== undefined"
        [attr.aria-pressed]="shown !== undefined"
        [attr.aria-label]="'Show ' + f.label + ' on the composite'"
        [title]="
          shown === undefined
            ? 'Show this setting on “' + promotion.composite() + '” itself, to change it without opening the composite'
            : 'Shown on “' + promotion.composite() + '”. Click to show it only in here'
        "
        (click)="toggle()"
      >
        <span [attr.data-icon]="shown === undefined ? 'toggle_off' : 'toggle_on'" aria-hidden="true"></span>
      </button>
    }
    @if (shown !== undefined) {
      <!-- no label element: its name is a box of its own here, and a click on that is not one on the control -->
      <div class="row" [class.stacked]="stacked()" [class.check]="f.type === 'boolean'" [class.wide]="wide()">
        <input
          #box
          type="text"
          class="hoisted"
          autocomplete="off"
          spellcheck="false"
          [appLabelHelp]="help()"
          [helpField]="described()"
          [attr.aria-label]="'Name of ' + f.label + ' on the composite'"
          [title]="
            'What this setting is called on “' +
            promotion.composite() +
            '”' +
            (shown.linked > 1 ? ', where it is one setting with ' + (shown.linked - 1) + ' more of this name' : '') +
            '. Settings given the same name are set together.'
          "
          [placeholder]="f.label"
          [value]="shown.name"
          (change)="rename(box)"
          (keydown.enter)="box.blur()"
          (keydown.escape)="box.value = shown.name; box.blur()"
        />
        <app-field-input [field]="f" [value]="value()" [scaled]="scaled()" (commit)="commit.emit($event)" (draft)="draft.emit($event)" />
        @if (f.type === 'number' && shown.of === undefined && name(); as id) {
          <app-hoist-range class="ends" [name]="id" />
        }
        @if (shown.of !== 'filter' && (shown.of !== undefined || fromFilter()) && parts().length > 0) {
          <select
            #takes
            class="takes"
            [attr.aria-label]="'What ' + f.label + ' takes from the filter chosen on the composite'"
            title="Set from the filter chosen on the composite: every setting that takes something from the filter is set when one of your filters (Settings) is chosen there. Settings of one name are one filter choice."
            (change)="take(takes.value)"
          >
            <option value="" [selected]="shown.of === undefined">Not set by the filter</option>
            @for (part of parts(); track part.id) {
              <option [value]="part.id" [selected]="shown.of === part.id">From the filter: {{ part.label }}</option>
            }
          </select>
        }
      </div>
    } @else if (f.type === 'table') {
      <div class="row stacked">
        <span class="name" [appLabelHelp]="help()" [helpField]="described()">{{ f.label }}</span>
        <app-field-input [field]="f" [value]="value()" (commit)="commit.emit($event)" />
      </div>
    } @else {
      <label class="row" [class.stacked]="stacked()" [class.check]="f.type === 'boolean'" [class.wide]="wide()">
        <span class="name" [appLabelHelp]="help()" [helpField]="described()">{{ f.label }}</span>
        <app-field-input [field]="f" [value]="value()" [scaled]="scaled()" (commit)="commit.emit($event)" (draft)="draft.emit($event)" />
      </label>
    }
  `,
})
export class Field {
  readonly field = input.required<FieldDefinition>();
  readonly value = input.required<unknown>();
  /**
   * Which field of its step's tool this is. With it, the setting can be shown on the composite the step is
   * inside of; a row that is no setting of a step (a setting of a composite, the name of a port) has none.
   */
  readonly name = input<string>();
  /**
   * Where the help for the setting is to be found, where it is not a setting of the step it is shown in: a
   * setting a composite shows is that of a step inside, and has that step's help.
   */
  readonly helpOf = input<{ readonly tool: string; readonly field: string }>();
  /** For a number: the scale of the slider on its row, where the step has one of its own for it (FieldInput, `scaled`). */
  readonly scaled = input<ScaledBy>();
  readonly commit = output<unknown>();
  /** Where a slider is while it is dragged (see FieldInput): to be shown, not kept. */
  readonly draft = output<unknown>();

  protected readonly promotion = inject(Promotion);
  private readonly stepId = inject(STEP_ID, { optional: true });
  private readonly stepTool = inject(STEP_TOOL, { optional: true });
  private readonly settingHelp = inject(SettingHelp);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /**
   * A setting of a step that is not at its default: marked on the row (`data-changed`), which the step's frame
   * counts among the settings it cuts off (NodeFrame), so that a setting out of sight that was set is not overlooked.
   */
  protected readonly changed = computed(() => {
    const value = this.value();
    return this.name() !== undefined && value !== undefined && canonicalJson(value) !== canonicalJson(this.field().default);
  });

  protected readonly stacked = computed(() => {
    const f = this.field();
    return f.type === 'table' || f.type === 'json';
  });
  /** A slider, or a folder with its Browse button: the label takes only what it needs, on the same line. */
  protected readonly wide = computed(() => {
    const f = this.field();
    return (f.type === 'number' && (!!f.slider || this.scaled() !== undefined)) || (f.type === 'string' && !!f.chooser);
  });
  /** Where the help of the setting is: the step's tool and the field, or those a composite's setting says. */
  private readonly helped = computed(() => {
    const of = this.helpOf();
    return of ? { tool: findTool(of.tool), field: of.field } : { tool: this.stepTool?.(), field: this.name() };
  });
  /**
   * The setting as its help describes it: under the name its definition has, where its control is called
   * something shorter to leave a slider room (layout.ts, `names`).
   */
  protected readonly described = computed((): FieldDefinition => {
    const f = this.field();
    const { tool, field } = this.helped();
    if (!tool || tool.kind === 'composite' || field === undefined) return f;
    const fields: Readonly<Record<string, FieldDefinition>> = tool.fields;
    const own = Object.hasOwn(fields, field) ? fields[field] : undefined;
    return own && own.type === f.type && own.label !== f.label ? { ...f, label: own.label } : f;
  });
  /** What there is to say about the setting, shown when the pointer is on its label (LabelHelp): only for a setting of a step. */
  protected readonly help = computed(() => {
    const { tool, field } = this.helped();
    return this.settingHelp.of(tool, field);
  });
  /** Whether the setting can be shown on a composite: it is a setting of a step, and the step is inside one. */
  protected readonly hoistable = computed(() => this.name() !== undefined && this.stepId !== null && this.promotion.possible());
  /** What it is called there, if it is shown there. */
  protected readonly hoisted = computed(() => {
    const name = this.name();
    return name === undefined || !this.stepId ? undefined : this.promotion.of(this.stepId(), name);
  });

  /**
   * Whether the setting is one that could come from the filter chosen on the composite (dependsOnFilter): only
   * such a setting, or one already said to take a part of the filter, is offered the choice of what it takes.
   */
  protected readonly fromFilter = computed(() => {
    const tool = this.stepTool?.();
    const name = this.name();
    return tool !== undefined && name !== undefined && dependsOnFilter(tool.id, name);
  });

  /** The parts of a filter that this setting could hold: what it can be said to take from the filter chosen on the composite. */
  protected readonly parts = computed(() => filterPartsFor(this.field()).map((id) => ({ id, label: PART_NAMES[id] })));

  /** Says what the setting takes of the filter chosen on the composite, or (empty) that it is a setting like any other there. */
  protected take(part: string): void {
    const name = this.name();
    const shown = this.hoisted();
    if (name === undefined || !this.stepId || !shown) return;
    const takes = this.parts().find((candidate) => candidate.id === part)?.id ?? null;
    // a setting that joins or leaves a filter choice gets the name that goes with what it now is; one that only takes another part keeps its name
    const same = (takes === null) === (shown.of === undefined);
    this.promotion.set(this.stepId(), name, same ? shown.name : '', takes);
  }

  /** Shows the setting on the composite, under the name it has here until another is typed (the box for it gets the focus), or stops showing it. */
  protected toggle(): void {
    const name = this.name();
    if (name === undefined || !this.stepId) return;
    const on = this.hoisted() === undefined;
    this.promotion.set(this.stepId(), name, on ? '' : undefined);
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

  /** The name typed is what the setting is called on the composite; it may come back as another ("Filter (2)"), which the box then shows. */
  protected rename(box: HTMLInputElement): void {
    const name = this.name();
    if (name === undefined || !this.stepId) return;
    this.promotion.set(this.stepId(), name, box.value);
    box.value = this.hoisted()?.name ?? box.value;
  }
}
