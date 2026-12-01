import { Component, input, output } from '@angular/core';
import type { LaidOutGroup } from '@fasterism/shared/tool/layout';
import { Field } from './field';

/** A change to one setting of a list: which, and the value. */
export interface SettingChange {
  readonly id: string;
  readonly value: unknown;
}

/**
 * Settings under headings: the part of a step's settings that comes after the ones shown first (`layoutOf` in
 * shared/src/tool/layout.ts says which groups a step has). A heading only names what is under it: nothing here
 * folds, so that the one thing that keeps a setting out of sight is the room its step has (the frame's button
 * where the step ends: docs/editor.md, "A step is as tall as its rows"). A group with no title is shown as it
 * is, with no heading.
 *
 * Every setting is an ordinary `Field` that says which field of its step it is, so the toggle that shows it on
 * a composite is there as anywhere.
 *
 * For a step body of its own that shows some settings itself and wants the rest like any step's:
 *   <app-setting-groups [groups]="groups()" [values]="step().params" (commit)="setParam($event.id, $event.value)" />
 */
@Component({
  selector: 'app-setting-groups',
  imports: [Field],
  styles: `
    @use 'mixins' as *;

    :host {
      @include column(0.3rem);
    }
    .group,
    .fields {
      @include column(0.3rem);
    }
    .heading {
      @include ellipsis;
      margin: 0.25rem 0 0;
      padding-bottom: 0.1rem;
      border-bottom: 1px solid var(--border);
      font-size: inherit;
      font-weight: 600;
    }
    .note {
      margin: 0;
      opacity: 0.7;
    }
  `,
  template: `
    @for (group of groups(); track group.title) {
      @if (group.title === '') {
        <div class="fields">
          @for (entry of group.fields; track entry.id) {
            <app-field
              [name]="entry.id"
              [field]="entry.field"
              [value]="values()[entry.id]"
              (commit)="commit.emit({ id: entry.id, value: $event })"
              (draft)="draft.emit({ id: entry.id, value: $event })"
            />
          }
        </div>
      } @else {
        <section class="group" [attr.aria-label]="group.title">
          <h4 class="heading">{{ group.title }}</h4>
          @if (group.note) {
            <p class="note">{{ group.note }}</p>
          }
          <div class="fields">
            @for (entry of group.fields; track entry.id) {
              <app-field
                [name]="entry.id"
                [field]="entry.field"
                [value]="values()[entry.id]"
                (commit)="commit.emit({ id: entry.id, value: $event })"
                (draft)="draft.emit({ id: entry.id, value: $event })"
              />
            }
          </div>
        </section>
      }
    }
  `,
})
export class SettingGroups {
  /** The groups, in order. Titles tell them apart. */
  readonly groups = input.required<readonly LaidOutGroup[]>();
  /** The step's settings, by field id. */
  readonly values = input.required<Readonly<Record<string, unknown>>>();
  /** A finished, valid change to one setting. */
  readonly commit = output<SettingChange>();
  /** Where a slider is while it is dragged (see FieldInput): to be shown, not kept. */
  readonly draft = output<SettingChange>();
}
