import { Component, computed, input, model } from '@angular/core';
import type { LiveTarget } from '../../execution/step-statuses';
import { CompositePicture } from './composite-picture';
import type { LiveChain } from './live-arriving';

/** What tells one target from another: where its step is, and the output. */
export function liveTargetKey(target: LiveTarget): string {
  return `${target.path.join('/')}:${target.port}`;
}

/**
 * Which image the live picture beside a step is of: the step's own result, or that of a step after it, drawn
 * through every step between the two as the settings here are changed (StepStatuses.liveFollowers: a formula
 * tuned on what the stretches after it make of it). A list to choose from, there only where there is a step to
 * follow, and the picture of the one chosen (CompositePicture). The step's own picture is the body's business:
 * it shows that while `chain` is undefined.
 *
 *     <app-live-follow [targets]="followers()" [(chosen)]="following" [chain]="followed()" [first]="ownName()" />
 *     @if (!followed()) { the step's own preview }
 */
@Component({
  selector: 'app-live-follow',
  imports: [CompositePicture],
  styles: `
    :host {
      display: block;
    }
    label {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin-bottom: 0.5rem;
    }
    select {
      flex: 1;
      min-width: 0;
    }
  `,
  template: `
    @if (targets().length > 0) {
      <label title="The live picture can be of a step after this one: it then follows the settings here through every step between the two">
        <span>Live picture of</span>
        <select #list (change)="chosen.set(list.value === '' ? undefined : list.value)">
          <option value="" [selected]="shown() === undefined">{{ own() }}</option>
          @for (option of options(); track option.key) {
            <option [value]="option.key" [selected]="shown() === option.key">{{ option.label }}</option>
          }
        </select>
      </label>
    }
    @if (chain(); as giving) {
      <app-composite-picture [chain]="giving" [first]="first()" />
    }
  `,
})
export class LiveFollow {
  /** The steps the picture can be of, the nearest first. */
  readonly targets = input.required<readonly LiveTarget[]>();
  /** The one chosen (liveTargetKey); undefined: the step's own picture. */
  readonly chosen = model<string | undefined>(undefined);
  /** What the result of the one chosen is drawn from; undefined while none is, or it cannot be drawn live. */
  readonly chain = input<LiveChain>();
  /** What the choice of the step's own picture is called. */
  readonly own = input('This step');
  /** What the step whose settings are changed is called: where the picture's chain of steps starts. */
  readonly first = input('the first step');

  /** The one chosen, if it is still there to choose. */
  protected readonly shown = computed(() => {
    const chosen = this.chosen();
    return this.targets().some((target) => liveTargetKey(target) === chosen) ? chosen : undefined;
  });
  protected readonly options = computed(() =>
    this.targets().map((target) => ({
      key: liveTargetKey(target),
      label: `${target.name} (${target.steps - 1} ${target.steps === 2 ? 'step' : 'steps'} on)`,
    })),
  );
}
