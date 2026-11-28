import { Component, computed } from '@angular/core';
import { INPUT, OUTPUT } from '@fasterism/shared/tool/custom';
import { Field } from '../field';
import { StepBody, type StepFor } from '../step-body';

/**
 * An Input or Output step inside a composite: the name of the composite's port it stands for, and for an input
 * whether the composite shows it only once the port above is in use (shared/src/workflow/shown.ts).
 */
@Component({
  selector: 'app-boundary-step',
  imports: [Field],
  styles: `
    @use 'step' as *;

    :host {
      @include step-body;
    }
  `,
  template: `
    <app-field name="label" [field]="field" [value]="step().params.label" (commit)="setParam('label', $event)" />
    @if (progressive(); as shown) {
      <app-field name="progressive" [field]="progressiveField" [value]="shown.value" (commit)="setParam('progressive', $event)" />
    }
  `,
})
export class BoundaryStep extends StepBody<StepFor<typeof INPUT.id | typeof OUTPUT.id>> {
  protected readonly field = INPUT.fields.label;
  protected readonly progressiveField = INPUT.fields.progressive;
  /** An Input step's "Shown once the port above is in use"; an Output step has none. */
  protected readonly progressive = computed(() => {
    const step = this.step();
    return step.tool === INPUT.id ? { value: step.params.progressive } : undefined;
  });
}
