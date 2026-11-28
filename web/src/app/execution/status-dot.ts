import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { StepStatus } from '@fasterism/shared/generation';

/**
 * What a dot can say: the status of a step of a generation, and two more that only a step on the canvas has
 * (step-statuses.ts): `stale`, never attempted as it is now, and `queued`, waiting in a generation.
 */
export type DotStatus = StepStatus | 'stale' | 'queued';

/**
 * The status of a step, as a dot: not started is an empty ring, working pulses, done from cache is a ring in
 * the colour of done, done is filled with it, skipped is a dash, an error is red. On the canvas, stale is
 * grey and queued is a ring in the colour of working.
 */
@Component({
  selector: 'app-status-dot',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './status-dot.scss',
  template: '',
  host: {
    class: 'dot',
    role: 'img',
    '[attr.data-status]': 'status()',
    '[attr.aria-label]': 'label()',
    '[title]': 'label()',
  },
})
export class StatusDot {
  readonly status = input.required<DotStatus>();
  /** The status in words, for those who cannot see the dot or do not know what it means. */
  readonly label = input.required<string>();
}
