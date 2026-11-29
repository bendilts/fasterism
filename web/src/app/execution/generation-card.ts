import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { isFinished, type Generation, type GenerationStep, type StepStatus } from '@fasterism/shared/generation';
import { EDITOR_ROUTE } from '../files/workflow-file';
import { GoToStep } from '../workflow/go-to-step';
import { formatDuration } from './duration';
import { Generations } from './generations';
import { StatusDot } from './status-dot';
import { StepLog } from './step-log';

const STEP_STATUS: Readonly<Record<StepStatus, string>> = {
  pending: 'Not started',
  working: 'Working',
  cached: 'Completed from cache',
  completed: 'Completed',
  skipped: 'Skipped: nothing to work on',
  error: 'Error',
};

const STATUS: Readonly<Record<Generation['status'], string>> = {
  queued: 'Queued',
  running: 'Running',
  completed: 'Completed',
  error: 'Failed',
  cancelled: 'Cancelled',
};

interface StepRow {
  readonly step: GenerationStep;
  readonly status: string;
  /** How long it took, or has been taking; empty for a step that did not run. */
  readonly time: string;
}

/**
 * One generation request in the history: the step that was asked for, how it went, and every step done on the
 * way to it, in order, each with a dot for its status (StatusDot) and the time it took. Only while it runs is it
 * open of itself: queued, and once it has finished, it is folded to a summary (what, of which workflow, how it
 * went, how long), which opens on a click. The workflow's name, under the step's across the whole card, is a
 * link to it, when the request said where it is (Generation.file). A step that was
 * done by Siril or another program opens what that printed meanwhile, the step's log (StepLog), on a click.
 * The history's filters leave the steps done from the cache, and those skipped, out of the list (by default).
 * Where the workflow is known, the dot of a step is a button that shows the step in it (GoToStep).
 */
@Component({
  selector: 'app-generation',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, StatusDot, StepLog],
  styleUrl: './generation-card.scss',
  templateUrl: './generation-card.html',
  host: { '[class]': 'generation().status' },
})
export class GenerationCard {
  private readonly generations = inject(Generations);
  private readonly router = inject(Router);
  private readonly goToStep = inject(GoToStep);
  readonly generation = input.required<Generation>();

  protected readonly editor = EDITOR_ROUTE;
  protected readonly status = computed(() => STATUS[this.generation().status]);
  protected readonly finished = computed(() => isFinished(this.generation()));

  /** What the user chose by clicking the summary; null until then, when it is open only while it is running. */
  private readonly chosen = signal<boolean | null>(null);
  protected readonly expanded = computed(() => this.chosen() ?? this.generation().status === 'running');

  /** How long the whole generation took, or has been taking. */
  protected readonly time = computed(() => {
    const { startedAt, finishedAt } = this.generation();
    if (startedAt === null) return '';
    return formatDuration((finishedAt ?? this.generations.now()) - startedAt);
  });

  /** "7 steps · 4 from cache". */
  protected readonly summary = computed(() => {
    const { steps } = this.generation();
    const count = (status: StepStatus) => steps.filter((step) => step.status === status).length;
    const parts = [`${steps.length} ${steps.length === 1 ? 'step' : 'steps'}`];
    if (count('cached') > 0) parts.push(`${count('cached')} from cache`);
    if (count('skipped') > 0) parts.push(`${count('skipped')} skipped`);
    return parts.join(' · ');
  });

  /** The steps the history's filters leave out (Generations.hideCached, hideSkipped): what a card's list does not show. */
  private readonly hidden = computed((): ReadonlySet<StepStatus> => {
    const hidden = new Set<StepStatus>();
    if (this.generations.hideCached()) hidden.add('cached');
    if (this.generations.hideSkipped()) hidden.add('skipped');
    return hidden;
  });

  /** "4 from cache and 1 skipped not shown" where the filters leave steps out of the list; empty where they leave none. */
  protected readonly left = computed(() => {
    const hidden = this.hidden();
    const { steps } = this.generation();
    const count = (status: StepStatus) => (hidden.has(status) ? steps.filter((step) => step.status === status).length : 0);
    const parts = [];
    if (count('cached') > 0) parts.push(`${count('cached')} from cache`);
    if (count('skipped') > 0) parts.push(`${count('skipped')} skipped`);
    return parts.length === 0 ? '' : `${parts.join(' and ')} not shown`;
  });

  protected readonly rows = computed((): StepRow[] =>
    this.generation()
      .steps.filter((step) => !this.hidden().has(step.status))
      .map((step) => {
        let time = '';
        if (step.status === 'cached') time = 'cached';
        else if (step.startedAt !== null && step.status !== 'skipped' && step.status !== 'pending') {
          time = formatDuration((step.finishedAt ?? this.generations.now()) - step.startedAt);
        }
        return { step, status: STEP_STATUS[step.status], time };
      }),
  );

  /** The step whose log is being looked at. */
  protected readonly showing = signal<GenerationStep | null>(null);

  protected toggle(): void {
    this.chosen.set(!this.expanded());
  }

  /** Opens the workflow at `file`, if it is not open already, and shows the step there. */
  protected goTo(file: string, step: GenerationStep): void {
    this.goToStep.ask({ file, id: step.id });
    void this.router.navigate([this.editor], { queryParams: { path: file } });
  }

  protected cancel(): void {
    void this.generations.cancel(this.generation().id);
  }
}
