import { Component, computed, input, output, signal } from '@angular/core';
import { changedCount, type LaidOutGroup } from '@fasterism/shared/tool/layout';
import { Field } from './field';

/** A change to one setting of a list: which, and the value. */
export interface SettingChange {
  readonly id: string;
  readonly value: unknown;
}

let lists = 0;

/**
 * Settings under headings that fold: the part of a step's settings that is not shown first (`layoutOf` and
 * `everything` in shared/src/tool/layout.ts say which groups a step has). Each heading is a button that opens
 * and closes its group, says how many settings are in it, and how many of them are not at their default, so
 * that a folded group does not hide that something in it was set. A group
 * with no title is shown as it is, with no heading.
 *
 * Every setting is an ordinary `Field` that says which field of its step it is, so the toggle that shows it on
 * a composite is there as anywhere. Which groups are open is a matter of this view, not of the workflow.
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
      @include column(0.15rem);
    }
    .fields {
      @include column(0.3rem);
    }
    .heading {
      @include ghost-button(0.1rem 0.2rem 0.1rem 0);
      @include row(0.25rem);
      width: 100%;
      text-align: left;
    }
    .title {
      @include ellipsis;
      flex: 1;
      min-width: 0;
      font-weight: 600;
    }
    .count,
    .changed {
      flex: none;
      font-size: 0.85em;
      opacity: 0.65;
    }
    .changed {
      color: var(--accent-text);
      opacity: 1;
    }
    .group .fields {
      padding: 0.2rem 0 0.4rem 0.6rem;
      border-left: 1px solid var(--border);
      margin-left: 0.45rem;
    }
    .note {
      margin: 0;
      opacity: 0.7;
    }
  `,
  template: `
    @for (group of groups(); track group.title; let index = $index) {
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
        @let open = opened().has(group.title);
        @let changed = changedIn(group);
        <section class="group" [class.open]="open">
          <button
            type="button"
            class="heading"
            [attr.aria-expanded]="open"
            [attr.aria-controls]="open ? id + '-' + index : null"
            (click)="toggle(group.title)"
          >
            <span [attr.data-icon]="open ? 'expand_more' : 'chevron_right'" aria-hidden="true"></span>
            <span class="title">{{ group.title }}</span>
            @if (changed > 0) {
              <span class="changed" [title]="changed + ' of these settings ' + (changed === 1 ? 'is' : 'are') + ' not at the default'"
                >{{ changed }} changed</span
              >
            }
            <span class="count" [attr.aria-label]="group.fields.length + (group.fields.length === 1 ? ' setting' : ' settings')">{{
              group.fields.length
            }}</span>
          </button>
          @if (open) {
            <div class="fields" role="group" [id]="id + '-' + index" [attr.aria-label]="group.title">
              @if (group.note) {
                <p class="note">{{ group.note }}</p>
              }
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
          }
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
  /** The titles of the groups that start open; every other starts folded. Read once, when the list is made. */
  readonly open = input<readonly string[]>([]);
  /** A finished, valid change to one setting. */
  readonly commit = output<SettingChange>();
  /** Where a slider is while it is dragged (see FieldInput): to be shown, not kept. */
  readonly draft = output<SettingChange>();

  /** Tells the lists of a page apart, for the ids a heading names its group by. */
  protected readonly id = `setting-groups-${++lists}`;
  /** What the user has opened or closed since, by title: true is open. */
  private readonly chosen = signal<ReadonlyMap<string, boolean>>(new Map());
  protected readonly opened = computed((): ReadonlySet<string> => {
    const chosen = this.chosen();
    const initial = this.open();
    return new Set(
      this.groups()
        .map((group) => group.title)
        .filter((title) => chosen.get(title) ?? initial.includes(title)),
    );
  });

  protected changedIn(group: LaidOutGroup): number {
    return changedCount(group.fields, this.values());
  }

  protected toggle(title: string): void {
    this.chosen.update((chosen) => new Map(chosen).set(title, !this.opened().has(title)));
  }
}
