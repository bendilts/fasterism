import { Component, input } from '@angular/core';
import type { SirilCheck } from '@fasterism/shared/api';

type Finding = SirilCheck['checks'][number];

/**
 * What a check of Siril found (POST /api/siril/check), one line for each thing: what the app needs and has, what
 * it needs and lacks, and what it can do without (StarNet, RC Astro's tools), there or not. The detail of each is
 * the server's: what was found, or what to do about it.
 */
@Component({
  selector: 'app-siril-findings',
  styleUrl: './siril-findings.scss',
  template: `
    <ul>
      @for (finding of check().checks; track finding.label) {
        <li [class.failed]="state(finding) === 'failed'" [class.absent]="state(finding) === 'absent'">
          <span role="img" [attr.data-icon]="icons[state(finding)]" [attr.aria-label]="said[state(finding)]"></span>
          <span class="label">
            {{ finding.label }}
            @if (finding.optional) {
              <span class="tag">optional</span>
            }
          </span>
          <span class="detail">{{ finding.detail }}</span>
        </li>
      }
    </ul>
  `,
})
export class SirilFindings {
  readonly check = input.required<SirilCheck>();

  protected readonly icons = { there: 'check_circle', failed: 'error', absent: 'add_circle' } as const;
  /** What each icon says, to who does not see it. */
  protected readonly said = { there: 'There', failed: 'Missing', absent: 'Not there' } as const;

  /** There; needed and not there; or not there and done without. */
  protected state(finding: Finding): 'there' | 'failed' | 'absent' {
    if (finding.ok) return 'there';
    return finding.optional ? 'absent' : 'failed';
  }
}
