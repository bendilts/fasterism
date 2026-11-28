import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { HealthFinding } from '@fasterism/shared/picture/health';

/**
 * The health of an image in a row of small tags (shared/src/picture/health.ts: `healthFindings`): how much of it
 * is blown and how much crushed, and of a stretched image where its sky and its subject sit. Each says its
 * number; one that is trouble (the step blew or crushed more than a trace) is in the warning colour with the
 * warning sign, one that is outside what is usual is only set off from the rest, and each says all of it in
 * its tooltip. Under a live picture it follows the sliders (steps/live-health.ts); beside a picture shown large
 * it is of what the step gave (picture-health.ts).
 *
 * `only`: of these, the ones that are trouble and nothing else (on the picture of a step on the canvas, where
 * there is room for no more).
 */
@Component({
  selector: 'app-image-health',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: block;
    }
    ul {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem 0.35rem;
      margin: 0;
      padding: 0;
      list-style: none;
      font-size: 0.75rem;
      font-variant-numeric: tabular-nums;
    }
    li {
      display: inline-flex;
      gap: 0.25rem;
      align-items: center;
      padding: 0.05rem 0.4rem;
      border: 1px solid var(--border);
      border-radius: 999px;
      background: var(--panel);
      white-space: nowrap;
      cursor: help;
    }
    .label {
      opacity: 0.7;
    }
    /* (not "warning": the live pictures say other things in a line of that class) */
    .is-note {
      border-color: color-mix(in srgb, var(--warning) 60%, var(--border));
    }
    .is-warning {
      border-color: var(--warning);
      color: var(--warning-text);

      .label {
        opacity: 1;
      }
    }
  `,
  template: `
    @if (shown().length > 0) {
      <ul [attr.aria-label]="label()" (pointerleave)="pointedAt.emit(undefined)">
        @for (finding of shown(); track finding.kind) {
          <li
            [class]="'is-' + finding.level"
            [title]="finding.title"
            (pointerenter)="pointedAt.emit(finding.kind)"
            (pointerleave)="pointedAt.emit(undefined)"
          >
            @if (finding.level === 'warning') {
              <span data-icon="warning" aria-hidden="true"></span>
            }
            <span class="label">{{ finding.label }}</span>
            <span>{{ finding.value }}{{ finding.said === undefined ? '' : ' (' + finding.said + ')' }}</span>
          </li>
        }
      </ul>
    }
  `,
})
export class ImageHealthTags {
  readonly findings = input.required<readonly HealthFinding[]>();
  /** Only the findings that are trouble are shown. */
  readonly only = input(false);
  /** The finding the pointer is on, and undefined when it leaves: what a live picture shows the places of (steps/live-picture.ts). */
  readonly pointedAt = output<HealthFinding['kind'] | undefined>();
  /** What the row is called, for a screen reader. */
  readonly label = input('The image by numbers');

  protected readonly shown = computed(() => {
    const findings = this.findings();
    return this.only() ? findings.filter((finding) => finding.level === 'warning') : findings;
  });
}
