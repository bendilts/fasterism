import { Component, effect, inject, signal } from '@angular/core';
import { MAX_GUIDANCE_LENGTH } from '@fasterism/shared/workflow/composites';
import { Modal } from '../modal/modal';
import { CompositeSaver } from './composite-saver';

/**
 * The dialog of "Save composite for re-use" (CompositeSaver): asks what to call the composite and when it is to
 * be used, says so where the name is taken, and says when it is saved and where it is then found.
 */
@Component({
  selector: 'app-save-composite',
  imports: [Modal],
  styleUrl: './save-composite-dialog.scss',
  template: `
    @if (saver.asking(); as asking) {
      @let replacing = asking.taken !== undefined && (typed() ?? asking.name).trim() === asking.taken;
      @let heading = replacing ? 'Replace “' + asking.taken + '”?' : 'Save composite for re-use';
      <app-modal [label]="heading" (dismissed)="saver.cancel()">
        <div class="dialog">
          <h2>{{ heading }}</h2>
          <label>
            Name
            <input
              #name
              type="text"
              autofocus
              autocomplete="off"
              spellcheck="false"
              placeholder="What to call this composite"
              [value]="asking.name"
              (input)="typed.set(name.value)"
              (keydown.enter)="saver.confirm(name.value, guidance.value)"
            />
          </label>
          <label>
            When to use it <span class="optional">(optional)</span>
            <textarea
              #guidance
              rows="5"
              [attr.maxlength]="maxGuidance"
              placeholder="What it is for, what to connect to it, which settings matter. For you, and for an assistant that builds workflows for you."
              [value]="asking.guidance"
            ></textarea>
          </label>
          @if (asking.problem; as problem) {
            <p class="error" role="alert">{{ problem }}</p>
          } @else if (!asking.step.label?.trim()) {
            <p class="hint">The composite has no name yet. It is saved as a file of this name, and the step is called this too.</p>
          }
          <div class="buttons">
            <button type="button" [disabled]="saver.busy()" (click)="saver.cancel()">Cancel</button>
            <button
              type="button"
              class="primary"
              [class.danger]="replacing"
              [disabled]="saver.busy()"
              (click)="saver.confirm(name.value, guidance.value)"
            >
              {{ replacing ? 'Replace' : 'Save' }}
            </button>
          </div>
        </div>
      </app-modal>
    } @else if (saver.done(); as name) {
      <app-modal label="Composite saved" (dismissed)="saver.done.set(undefined)">
        <div class="dialog">
          <h2>Saved “{{ name }}”</h2>
          <p>
            It is now on top of the list when you add a step, in this and every other workflow, and with your composites on the start page,
            where it can be downloaded to share.
          </p>
          <div class="buttons">
            <button type="button" class="primary" autofocus (click)="saver.done.set(undefined)">OK</button>
          </div>
        </div>
      </app-modal>
    }
  `,
})
export class SaveCompositeDialog {
  protected readonly saver = inject(CompositeSaver);
  protected readonly maxGuidance = MAX_GUIDANCE_LENGTH;
  /** What is in the box, once it has been typed in: whether it is still the name that is taken decides what the button says. */
  protected readonly typed = signal<string | undefined>(undefined);

  constructor() {
    effect(() => {
      if (!this.saver.asking()) this.typed.set(undefined);
    });
  }
}
