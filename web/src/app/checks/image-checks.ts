import { effect, inject, Injectable, signal, untracked } from '@angular/core';
import { fixEdit } from '@fasterism/shared/execution/checkfixes';
import { checkWorkflow, type CheckFinding, type CheckFix, type Measured } from '@fasterism/shared/execution/checks';
import { previewUrl } from '@fasterism/shared/generation';
import { regionValuesUrl, type RegionRectangle } from '@fasterism/shared/picture/regionstatistics';
import { decodeValues, type PictureValues } from '@fasterism/shared/picture/values';
import { EditError } from '@fasterism/shared/workflow/edit';
import { errorMessage } from '../api';
import { Generations } from '../execution/generations';
import { StepStatuses } from '../execution/step-statuses';
import { WorkflowFile } from '../files/workflow-file';
import { GoToStep } from '../workflow/go-to-step';
import { PictureData } from '../workflow/steps/picture-values';
import { WorkflowStore } from '../workflow/workflow-store';

/** How long the checks wait after what was generated last changed before they are made again: a run changes it step by step. */
const SETTLE_MS = 800;

/**
 * The checks of the workflow open in the editor, in the side panel (docs/checks.md): made while the panel is open,
 * again whenever what the steps last gave changes, and the fixes they offer, each made as one edit.
 */
@Injectable({ providedIn: 'root' })
export class ImageChecks {
  private readonly statuses = inject(StepStatuses);
  private readonly pictures = inject(PictureData);
  private readonly store = inject(WorkflowStore);
  private readonly generations = inject(Generations);
  private readonly goToStep = inject(GoToStep);
  private readonly file = inject(WorkflowFile);

  /** The panel is open. */
  readonly open = signal(false);
  /** The checks are being made. */
  readonly running = signal(false);
  /** What they found, the last time they were made; undefined before that. */
  readonly findings = signal<readonly CheckFinding[] | undefined>(undefined);
  readonly error = signal<string | undefined>(undefined);
  /** Why the last fix asked for could not be made. */
  readonly fixError = signal<string | undefined>(undefined);
  /** Each time the checks are asked for: an answer to an older one that comes late is not shown. */
  #asked = 0;

  constructor() {
    effect((onCleanup) => {
      if (!this.open()) return;
      this.statuses.forChecks();
      const timer = setTimeout(() => void untracked(() => this.run()), SETTLE_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  /** Makes the checks now. */
  async run(): Promise<void> {
    const asked = ++this.#asked;
    const { steps, kinds, attempts } = this.statuses.forChecks();
    this.running.set(true);
    this.error.set(undefined);
    try {
      const found = await checkWorkflow({
        steps,
        kinds,
        attempts,
        read: (hash) => this.measured(hash),
        size: (hash) => this.pictures.size(previewUrl(hash)),
        region: (hash, box) => this.region(hash, box),
      });
      if (asked === this.#asked) this.findings.set(found);
    } catch (err) {
      if (asked === this.#asked) this.error.set(errorMessage(err));
    } finally {
      if (asked === this.#asked) this.running.set(false);
    }
  }

  private async measured(hash: string): Promise<Measured | undefined> {
    const picture = previewUrl(hash);
    try {
      const [statistics, histogram, values] = await Promise.all([
        this.pictures.statistics(picture),
        this.pictures.histogram(picture),
        this.pictures.values(picture),
      ]);
      return { statistics, histogram, values };
    } catch {
      return undefined; // (a picture made before these were kept: generating it again makes them)
    }
  }

  private async region(hash: string, box: RegionRectangle): Promise<PictureValues | undefined> {
    const response = await fetch(regionValuesUrl(hash, box, (box.right - box.left) * (box.bottom - box.top)));
    return response.ok ? decodeValues(await response.arrayBuffer()) : undefined;
  }

  /** Shows the step a finding is about on the canvas. */
  show(finding: CheckFinding): void {
    const file = this.file.path();
    if (finding.step !== undefined && file !== undefined) this.goToStep.ask({ file, id: finding.step });
  }

  /** Makes a fix: generating, or an edit of the document (undone like any other). */
  apply(fix: CheckFix): void {
    this.fixError.set(undefined);
    if (fix.kind === 'generate') {
      void this.generations.generateAll();
      return;
    }
    try {
      const edit = fixEdit(fix);
      if (edit) this.store.applyToDocument(edit);
    } catch (err) {
      // (the workflow changed since the checks were made, so that the fix no longer fits it)
      if (!(err instanceof EditError)) throw err;
      this.fixError.set(`${fix.label}: ${err.message}. Check again.`);
    }
  }
}
