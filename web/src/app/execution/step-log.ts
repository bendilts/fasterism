import { ChangeDetectionStrategy, Component, input, output, signal, type OnInit } from '@angular/core';
import { isStepLog, stepLogUrl, type GenerationStep } from '@fasterism/shared/generation';
import { apiGet, errorMessage } from '../api';
import { Modal } from '../modal/modal';

/**
 * The log of one step, in a dialog: everything Siril and the other programs that did the step's work printed
 * meanwhile. The owner shows it for a step that has a log (GenerationStep.log) and takes it away when `closed`
 * says so.
 */
@Component({
  selector: 'app-step-log',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Modal],
  styleUrl: './step-log.scss',
  template: `
    <app-modal [label]="'Log of ' + step().label" (dismissed)="closed.emit()">
      <div class="log">
        <header>
          <h2>{{ step().label }}</h2>
          <span class="tool">{{ step().tool }} · log</span>
          <button type="button" class="close" aria-label="Close" title="Close" (click)="closed.emit()">
            <span data-icon="close" aria-hidden="true"></span>
          </button>
        </header>
        @if (error(); as message) {
          <p class="error" role="alert">{{ message }}</p>
        } @else if (text() === undefined) {
          <p class="note">Loading…</p>
        } @else {
          <pre tabindex="0">{{ text() }}</pre>
        }
      </div>
    </app-modal>
  `,
})
export class StepLog implements OnInit {
  readonly step = input.required<GenerationStep>();
  readonly closed = output<void>();

  /** Undefined until it has arrived. */
  protected readonly text = signal<string | undefined>(undefined);
  protected readonly error = signal<string | undefined>(undefined);

  ngOnInit(): void {
    const { log } = this.step();
    if (log === undefined) {
      this.error.set('This step has no log.');
      return;
    }
    apiGet(isStepLog, stepLogUrl(log)).then(
      (answer) => this.text.set(answer.text),
      (err: unknown) => this.error.set(errorMessage(err)),
    );
  }
}
