import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { expressionProblem } from '@fasterism/shared/execution/expression';
import {
  EXPRESSION_NAMES,
  expressionsDecidable,
  framesOf,
  selectionMessage,
  selectSubframes,
  withOverride,
  type SelectionRule,
  type SubframeResults,
  type SubframeRow,
} from '@fasterism/shared/execution/subframes';
import type { FrameSource } from '@fasterism/shared/generation';
import { SELECT_SUBFRAMES } from '@fasterism/shared/tool/custom';
import type { LaidOutGroup } from '@fasterism/shared/tool/layout';
import { setParams } from '@fasterism/shared/workflow/edit';
import { StepStatuses } from '../../../execution/step-statuses';
import { FrameViewer, type FrameMark, type FrameNote } from '../../../frames/frame-viewer';
import { SettingGroups } from '../../setting-groups';
import { StepBody, type StepFor } from '../../step-body';
import { SubframeTable, type RowDecision } from './subframe-table';
import { frameLine } from './table';

type Fields = typeof SELECT_SUBFRAMES.fields;
const FIELDS: Fields = SELECT_SUBFRAMES.fields;
const group = (title: string, ids: readonly (keyof Fields)[], note?: string): LaidOutGroup => ({
  title,
  fields: ids.map((id) => ({ id, field: FIELDS[id] })),
  ...(note === undefined ? {} : { note }),
});

/** The step's settings, the way they are shown: the limits first, the rest under headings. `overrides` is the table's. */
export const SUBFRAME_GROUPS: readonly LaidOutGroup[] = [
  group('', ['maxFwhm', 'maxEccentricity', 'minStars', 'minPsfSignal', 'maxNoise']),
  group(
    'Approval expression',
    ['approval'],
    'An expression over the measurements, e.g. FWHMSigma < 2 && Eccentricity < 0.6: a frame must also pass it. Each measurement has Min, Max, Median and Sigma forms over the set.',
  ),
  group(
    'Weights',
    ['weighting', 'weightExpression', 'weightKeyword'],
    'Written weights are what a Stack step weighs the frames by with its Weighting set to “Weights of Select subframes”: Siril reads them from the keyword STACKCNT.',
  ),
  group('Measuring', ['subframeScale', 'sensitivity', 'structureLayers'], 'Changing these measures the frames again; nothing else does.'),
];

const FRAMES = SELECT_SUBFRAMES.inputs[0].id;

/**
 * The Select subframes step: the rule (limits a newcomer can use, expressions over the measurements for the
 * rest, and the weighting), and, once the step has been generated, the measurements of every frame as a table
 * that sorts by any column, with a frame kept or dropped by hand there or in the frame viewer.
 *
 * What the rule decides is worked out here as well as by the engine (shared/src/execution/subframes.ts, the
 * same function), from the measurements of the last run: a changed limit, or a frame kept by hand, shows what
 * it does at once, before the step is generated again (which measures nothing again: the measurements are
 * cached by frame). An expression that reads a measurement the table does not keep needs the run to say.
 */
@Component({
  selector: 'app-subframes-step',
  imports: [FrameViewer, SettingGroups, SubframeTable],
  styles: `
    @use '../step' as *;
    @use 'mixins' as *;

    :host {
      @include step-body;
    }
    .note {
      @include step-note;
      font-size: 0.85em;
    }
    .problem {
      margin: 0;
      color: var(--error-text);
      font-size: 0.85em;
    }
    .summary {
      margin: 0;
      font-size: 0.85em;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 0.3rem;
    }
    .actions button,
    .actions a {
      @include step-button;
      display: inline-flex;
      align-items: center;
      gap: 0.2rem;
      text-decoration: none;
      color: inherit;
    }
    .actions a[aria-disabled='true'] {
      opacity: 0.5;
      pointer-events: none;
    }
  `,
  template: `
    <app-setting-groups [groups]="limits" [values]="step().params" (commit)="setParam($event.id, $event.value)" />
    @for (problem of problems(); track problem) {
      <p class="problem" role="alert">{{ problem }}</p>
    }
    @if (shown(); as table) {
      <p class="summary" role="status">{{ summary() }}</p>
      @if (stale()) {
        <p class="note">{{ staleNote() }}</p>
      }
      <app-subframe-table [rows]="table.frames" (decide)="decide($event)" (look)="look($event)" />
    } @else {
      <p class="note">Generate this step to measure its frames.</p>
    }
    <div class="actions">
      <button
        type="button"
        [disabled]="incoming() === undefined"
        [title]="
          incoming() === undefined
            ? 'Generate what is before this step to look at its frames'
            : 'Look at the frames, one at a time, with what was measured of each'
        "
        (click)="look(undefined)"
      >
        <span data-icon="photo_library" aria-hidden="true"></span>
        Look at the frames
      </button>
      <a
        [attr.href]="tableUrl() ?? null"
        [attr.aria-disabled]="tableUrl() === undefined"
        [attr.tabindex]="tableUrl() === undefined ? -1 : null"
        download="subframes.csv"
        [title]="tableUrl() === undefined ? 'Generate this step to have its table' : 'The measurements as a table for a spreadsheet (CSV)'"
      >
        <span data-icon="download" aria-hidden="true"></span>
        Table (CSV)
      </a>
    </div>
    <app-setting-groups [groups]="rest" [values]="step().params" (commit)="setParam($event.id, $event.value)" />
    @if (viewing(); as start) {
      <app-frame-viewer
        [sources]="viewingSources()"
        [label]="'Frames arriving at ' + name()"
        [notes]="notes()"
        [marking]="shown() !== undefined"
        [start]="start === true ? undefined : start"
        (marked)="mark($event)"
        (closed)="viewing.set(undefined)"
      />
    }
  `,
})
export class SubframesStep extends StepBody<StepFor<typeof SELECT_SUBFRAMES.id>> {
  private readonly statuses = inject(StepStatuses);

  /** The limits, which come first; the other settings are after what the step shows of its frames, under their headings. */
  protected readonly limits = SUBFRAME_GROUPS.slice(0, 1);
  protected readonly rest = SUBFRAME_GROUPS.slice(1);
  private readonly path = computed(() => this.store.pathTo(this.nodeId()));
  protected readonly name = computed(() => this.step().label ?? SELECT_SUBFRAMES.name);

  /** What the run of the step as it is now measured and decided, if it has been generated so. */
  private readonly current = computed((): SubframeResults | undefined => {
    const results = this.statuses.results(this.path());
    return results?.kind === 'subframes' ? results : undefined;
  });
  /** The last results seen, kept while the settings change (the step is then no longer generated as it is). */
  private readonly last = signal<SubframeResults | undefined>(undefined);

  private readonly rule = computed((): SelectionRule => {
    const p = this.step().params;
    return {
      maxFwhm: p.maxFwhm,
      maxEccentricity: p.maxEccentricity,
      minStars: p.minStars,
      minPsfSignal: p.minPsfSignal,
      maxNoise: p.maxNoise,
      approval: p.approval,
      weightExpression: p.weightExpression,
      overrides: p.overrides,
    };
  });

  protected readonly problems = computed((): string[] => {
    const { approval, weightExpression } = this.step().params;
    const approvalProblem = expressionProblem(approval, EXPRESSION_NAMES);
    const weightProblem = expressionProblem(weightExpression, EXPRESSION_NAMES);
    return [
      ...(approvalProblem === undefined ? [] : [`Approval expression: ${approvalProblem}`]),
      ...(weightProblem === undefined ? [] : [`Weighting expression: ${weightProblem}`]),
    ];
  });

  /** The results shown: of the run as the step is now, or else the last run's frames decided again with the settings as they are now. */
  protected readonly shown = computed((): SubframeResults | undefined => {
    const current = this.current();
    if (current) return current;
    const last = this.last();
    if (!last || !this.decidable()) return last;
    return { ...selectSubframes(framesOf(last), this.rule()), keyword: last.keyword };
  });
  protected readonly stale = computed(() => this.current() === undefined && this.last() !== undefined);
  private readonly decidable = computed(() => this.problems().length === 0 && expressionsDecidable(this.rule()));
  protected readonly staleNote = computed(() =>
    this.decidable()
      ? 'The settings have changed since the last run: this is what they decide on its measurements. Generate the step to give it on (nothing is measured again unless a Measuring setting changed).'
      : 'The settings have changed since the last run, and what they decide cannot be worked out here: generate the step to see.',
  );
  protected readonly summary = computed(() => {
    const shown = this.shown();
    return shown ? `${selectionMessage(shown)}.` : '';
  });

  protected readonly incoming = computed(() => this.statuses.arrivingFrom(this.path(), FRAMES));
  protected readonly tableUrl = computed(() => this.statuses.output(this.path(), SELECT_SUBFRAMES.outputs[2].id));

  /** Whether the frame viewer is open, and on which frame (a content hash; true: the first). */
  protected readonly viewing = signal<string | true | undefined>(undefined);
  /** The frames the viewer shows: those arriving, kept while it is open (an edit does not change what arrives). */
  private readonly sources = signal<readonly FrameSource[]>([]);
  protected readonly viewingSources = this.sources.asReadonly();
  protected readonly notes = computed((): ReadonlyMap<string, FrameNote> => {
    const shown = this.shown();
    return new Map(
      (shown?.frames ?? []).map((row) => [
        row.hash,
        {
          text: frameLine(row),
          approved: row.approved,
          kept: row.kept,
          ...(row.reasons.length > 0 ? { why: row.reasons.join('; ') } : {}),
        },
      ]),
    );
  });

  constructor() {
    super();
    effect(() => {
      const current = this.current();
      if (current) untracked(() => this.last.set(current));
    });
  }

  protected look(row: SubframeRow | undefined): void {
    const sources = this.incoming();
    if (sources === undefined) return;
    this.sources.set(sources);
    this.viewing.set(row?.hash ?? true);
  }

  protected decide({ row, keep }: RowDecision): void {
    this.keep(row, keep);
  }

  protected mark(mark: FrameMark): void {
    this.keep(mark, mark.keep);
  }

  /** The one edit of keeping, dropping or leaving a frame to the rule. */
  private keep(frame: { readonly name: string; readonly hash: string }, keep: boolean | undefined): void {
    const frames = this.shown()?.frames ?? [];
    const overrides = withOverride(this.step().params.overrides, frame, frames, keep);
    const label = keep === undefined ? `Leave ${frame.name} to the rule` : `${keep ? 'Keep' : 'Drop'} ${frame.name}`;
    this.apply(setParams(this.nodeId(), { ...this.step().params, overrides }, label));
  }
}
