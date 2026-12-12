import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { isStarnetStatus, type StarnetStatus } from '@fasterism/shared/api';
import { runsStarNet } from '@fasterism/shared/tool/programs';
import { apiGet } from '../api';
import { StepStatuses } from '../execution/step-statuses';

/** The names of a workflow's StarNet steps said in the notice: the first few, then how many more. */
const NAMED = 3;

/**
 * Shown above the canvas when the workflow open has a step that runs StarNet (the star removal, Reduce stars;
 * inside a composite too) and StarNet is not set up (GET /api/siril/starnet: the program Siril's configuration
 * names, and Siril's script StarNet.py). Large on purpose: those steps fail when they are generated, and much of
 * a workflow usually depends on them. Says how to install StarNet and to check again; Settings › Siril has the
 * full check. Asked again when the window comes back to the front, so that StarNet installed meanwhile is seen.
 * docs/editor.md, "StarNet missing".
 */
@Component({
  selector: 'app-starnet-banner',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  styleUrl: './starnet-banner.scss',
  template: `
    @if (shown(); as status) {
      <span class="mark" data-icon="warning" aria-hidden="true"></span>
      <div class="body">
        <p class="headline">
          <strong>This workflow needs StarNet, and it is not set up.</strong>
          {{ stepsSaid() }} {{ starnetSteps().length === 1 ? 'separates' : 'separate' }} the stars with it, and will stop with an error when
          generated, along with what comes after.
        </p>
        <ol>
          <li>
            Download StarNet’s command line program for your system (free)
            @if (status.link; as link) {
              : <a [href]="link.url" target="_blank" rel="noopener">{{ link.label }}</a>
            }
            , and unpack it somewhere it can stay.
          </li>
          <li>Tell Siril where it is (Siril’s preferences, StarNet’s location), or put <code>starnet2</code> on your PATH.</li>
          <li>Let Siril use its online scripts repository (Siril’s preferences, Scripts), which brings the script that runs StarNet.</li>
          <li>
            Check again here, or run the full check in <a routerLink="/settings" [queryParams]="{ tab: 'siril' }">Settings › Siril</a>.
          </li>
        </ol>
        <p class="detail">What was found: {{ status.detail }}</p>
      </div>
      <button type="button" class="check" [disabled]="checking()" (click)="check()">
        {{ checking() ? 'Checking…' : 'Check again' }}
      </button>
    }
  `,
  host: { role: 'alert', '[class.on]': 'shown() !== undefined', '(window:focus)': 'refocused()' },
})
export class StarnetBanner {
  private readonly statuses = inject(StepStatuses);

  /** The steps of the workflow, composites taken apart, that run StarNet. */
  readonly starnetSteps = computed(() =>
    [...this.statuses.forChecks().steps.values()].filter((step) => runsStarNet(step.tool.id, step.node.params)),
  );

  /** What the server said of StarNet; undefined until it has been asked (only once a workflow needs it). */
  readonly status = signal<StarnetStatus | undefined>(undefined);
  protected readonly checking = signal(false);

  /** The notice is there when the workflow needs StarNet and StarNet was found not to be set up. */
  protected readonly shown = computed(() => {
    const status = this.status();
    return this.starnetSteps().length > 0 && status !== undefined && !status.ok ? status : undefined;
  });

  protected readonly stepsSaid = computed(() => {
    const names = this.starnetSteps().map((step) => `“${step.label}”`);
    const said = names.slice(0, NAMED).join(', ');
    return names.length > NAMED ? `${said} and ${names.length - NAMED} more` : said;
  });

  constructor() {
    // asked the first time a workflow needing StarNet is open, and not again until checked or refocused
    effect(() => {
      if (this.starnetSteps().length > 0 && untracked(this.status) === undefined) void untracked(() => this.check());
    });
  }

  async check(): Promise<void> {
    if (this.checking()) return;
    this.checking.set(true);
    try {
      this.status.set(await apiGet(isStarnetStatus, '/api/siril/starnet'));
    } catch {
      // the server not answering is said elsewhere; the notice waits for an answer
    } finally {
      this.checking.set(false);
    }
  }

  protected refocused(): void {
    if (this.starnetSteps().length > 0 && this.status()?.ok === false) void this.check();
  }
}
