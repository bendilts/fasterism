import { Component } from '@angular/core';
import { GenericStep } from '../generic-step';
import { RealPreview } from './real-preview';
import { RealPreviewedStep } from './real-previewed-step';

/**
 * The inside of a step of a tool that has a real preview and no body of its own: the settings as every tool
 * without one has them (GenericStep, as it is), and the preview beside the step (RealPreviewedStep).
 * step-registry.ts gives it to every tool of `shared/src/tool/realpreview.ts`.
 */
@Component({
  selector: 'app-real-preview-step',
  imports: [GenericStep, RealPreview],
  styles: `
    @use '../step' as *;

    :host {
      @include step-body;
    }
    .preview {
      @include step-preview;
    }
  `,
  template: `
    <app-generic-step [nodeId]="nodeId()" [step]="step()" [hosted]="hosted()" />
    @if (previewing()) {
      <aside class="preview"><app-real-preview [of]="preview" /></aside>
    }
  `,
})
export class RealPreviewStep extends RealPreviewedStep {}
