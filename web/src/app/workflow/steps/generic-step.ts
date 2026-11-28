import { Component, computed, inject, input } from '@angular/core';
import { offerMore, stepExpanded } from '../step-expansion';
import { changedCount, connectedPorts, everything, layoutOf, type LaidOutGroup, type StepLayout } from '@fasterism/shared/tool/layout';
import { findTool } from '@fasterism/shared/tool/registry';
import { StepStatuses } from '../../execution/step-statuses';
import { Field } from '../field';
import { SettingGroups } from '../setting-groups';
import { StepBody } from '../step-body';

/**
 * A line said under one of the settings shown first, by a body that shows the generic settings with something of
 * its own (a suggestion beside a Stack step's rejection): the text, and a button that acts on it.
 */
export interface FieldNote {
  readonly text: string;
  readonly action?: { readonly label: string; readonly title: string; readonly run: () => void };
}

const NOTHING: StepLayout = { essentials: [], groups: [], visible: [], inapplicable: [], hidden: [], total: 0 };

/**
 * The inside of a step of any tool that has no component of its own: one control per field of the tool, built
 * from the field definitions and laid out by the tool's layout (shared/src/tool/layout.ts). The settings that
 * decide the result come first and are all a step shows until it is asked for the rest: those are then listed
 * under headings that fold, with the settings that do not apply to the step as it is and the ones that mean
 * nothing in a step at the end, so that every setting can be reached. A setting that applies only with another
 * one's value is among the shown ones exactly while it does. A tool with no layout shows its first few settings
 * and then all of them.
 *
 * None of this is in the workflow: what is not shown keeps its value, and whether a step is expanded is a
 * matter of this view.
 */
@Component({
  selector: 'app-generic-step',
  imports: [Field, SettingGroups],
  styles: `
    @use 'step' as *;

    :host {
      @include step-body;
    }
    .note {
      @include step-note;
    }
    .field-note {
      @include step-note;
      font-size: 0.85em;

      button {
        @include step-button;
        margin-left: 0.3rem;
        font-size: inherit;
      }
    }
    .more {
      @include step-button;
    }
  `,
  template: `
    @let all = layout();
    @for (entry of all.essentials; track entry.id) {
      <app-field [name]="entry.id" [field]="entry.field" [value]="values()[entry.id]" (commit)="setParam(entry.id, $event)" />
      @if (noteOn(entry.id); as note) {
        <p class="field-note" role="note">
          {{ note.text }}
          @if (note.action; as action) {
            <button type="button" [title]="action.title" (click)="action.run()">{{ action.label }}</button>
          }
        </p>
      }
    } @empty {
      <p class="note">{{ all.total === 0 ? 'No settings.' : 'No settings that need choosing.' }}</p>
    }
    @for (note of notesElsewhere(); track note.id) {
      <p class="field-note" role="note">
        {{ note.text }}
        @if (note.action; as action) {
          <button type="button" [title]="action.title" (click)="action.run()">{{ action.label }}</button>
        }
      </p>
    }
    @if (rest().length > 0) {
      @let changed = changedElsewhere();
      <!-- (in a step's frame, the frame's button is the one that shows all) -->
      @if (!framed) {
        <button
          type="button"
          class="more"
          [attr.aria-expanded]="expanded()"
          [title]="
            expanded()
              ? 'Show only the settings that matter most'
              : 'Show every setting of this step, under headings' +
                (changed > 0 ? '. ' + changed + ' of the ones not shown ' + (changed === 1 ? 'is' : 'are') + ' not at the default' : '')
          "
          (click)="expanded.set(!expanded())"
        >
          {{ expanded() ? 'Show fewer' : 'Show all ' + all.total + ' settings' }}
          @if (!expanded() && changed > 0) {
            <span class="changed">({{ changed }} changed)</span>
          }
        </button>
      }
      @if (expanded()) {
        <app-setting-groups [groups]="rest()" [values]="values()" (commit)="setParam($event.id, $event.value)" />
      }
    }
  `,
})
export class GenericStep extends StepBody {
  /** Lines to say under settings shown first, by setting id: for a body that embeds this one. */
  readonly notes = input<Readonly<Record<string, FieldNote>>>({});

  private readonly statuses = inject(StepStatuses);
  /** The step's place in the document: the composites it is inside of, then itself (as PreviewedStep has it). */
  private readonly place = computed(() => {
    const within = this.within();
    const owner = within[0] ?? this.nodeId();
    return [...this.store.pathTo(owner), ...within.slice(1), ...(this.hosted() ? [this.nodeId()] : [])];
  });
  /**
   * What the step says under a setting that must say which kind of image arrives and says the other (StarNet's
   * Linear, with a stretched image arriving: execution/linearity.ts), with the button that sets it. The setting
   * is never changed but by that button.
   */
  private readonly kindNotes = computed((): Readonly<Record<string, FieldNote>> => {
    if (this.store.readOnly()) return {};
    const notes: Record<string, FieldNote> = {};
    for (const note of this.statuses.settingNotesOn(this.place())) {
      const label = this.fieldLabel(note.field);
      const turned = note.value === true ? 'on' : note.value === false ? 'off' : JSON.stringify(note.value);
      notes[note.field] = {
        text: note.message,
        action: { label: `Turn ${turned}`, title: `Turn ${label} ${turned}`, run: () => this.setParam(note.field, note.value) },
      };
    }
    return notes;
  });
  /** Every line to say under a setting: the embedding body's, and the step's own about the kind of image arriving. */
  private readonly allNotes = computed((): Readonly<Record<string, FieldNote>> => ({ ...this.kindNotes(), ...this.notes() }));
  /** The lines about settings that are not shown first: said after those, so that they are seen all the same. */
  protected readonly notesElsewhere = computed(() => {
    const shown = new Set(this.layout().essentials.map((entry) => entry.id));
    return Object.entries(this.allNotes())
      .filter(([id]) => !shown.has(id))
      .map(([id, note]) => ({ id, ...note }));
  });

  private fieldLabel(id: string): string {
    const tool = findTool(this.step().tool);
    const fields: Readonly<Record<string, { readonly label: string }>> = tool && tool.kind !== 'composite' ? tool.fields : {};
    return Object.hasOwn(fields, id) ? (fields[id]?.label ?? id) : id;
  }

  /** Every setting is shown: with the whole step (StepExpansion), whose frame has the button for it; `framed` says there is one. */
  private readonly shownWhole = stepExpanded();
  protected readonly expanded = this.shownWhole.expanded;
  protected readonly framed = this.shownWhole.framed;
  protected readonly offered = offerMore(
    () => this.rest().reduce((sum, group) => sum + group.fields.length, 0),
    () => this.changedElsewhere(),
  );

  protected readonly values = computed((): Readonly<Record<string, unknown>> => this.step().params);
  /**
   * The inputs of the step that a line ends on and the outputs a line leaves: a setting that means something only
   * with one of them connected (a master's, a star remover's `unscreen` for its stars) follows that.
   */
  protected readonly connected = computed((): ReadonlySet<string> => connectedPorts(this.around()?.graph.edges, this.nodeId()), {
    equal: (a, b) => a.size === b.size && [...a].every((port) => b.has(port)),
  });
  protected readonly layout = computed((): StepLayout => {
    const tool = findTool(this.step().tool);
    return !tool || tool.kind === 'composite' ? NOTHING : layoutOf(tool, this.values(), this.connected());
  });
  /** Everything that is not shown first, as the groups the step lists when it is asked for all of it. */
  protected readonly rest = computed((): LaidOutGroup[] => everything(this.layout()));
  protected noteOn(id: string): FieldNote | undefined {
    const notes = this.allNotes();
    return Object.hasOwn(notes, id) ? notes[id] : undefined;
  }

  /** How many of the settings that are not shown first are not at their default: said on the button, so that they are not overlooked. */
  protected readonly changedElsewhere = computed(() =>
    changedCount(
      this.rest().flatMap((group) => group.fields),
      this.values(),
    ),
  );
}
