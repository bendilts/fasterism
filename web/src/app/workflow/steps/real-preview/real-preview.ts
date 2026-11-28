import { Component, computed, input } from '@angular/core';
import type { PreviewForm } from '@fasterism/shared/tool/realpreview';
import { ComparePictures } from './compare-pictures';
import { HardStretch } from './hard-stretch';
import type { RealPreviewModel } from './real-previewed-step';
import { RegionPicker } from './region-picker';

const FORMS: Readonly<Record<PreviewForm, { readonly label: string; readonly title: string }>> = {
  crop: { label: 'A part, full size', title: 'Run the step on a rectangle of the image at full resolution' },
  reduced: { label: 'Whole image, reduced', title: 'Run the step on the whole image, reduced in size' },
};

/** A number of a setting as it is said: without the noise of a division. */
const rounded = (value: number): string => String(Number(value.toPrecision(4)));

/**
 * The panel of a real preview, as a step body with one shows it beside its step (RealPreviewedStep, which is
 * where everything it shows comes from: `of`). On top, the picture of the image arriving with the rectangle
 * that is previewed, and beside it what is being previewed and how that is going; under them the pictures, to
 * be compared (ComparePictures).
 */
@Component({
  selector: 'app-real-preview',
  imports: [ComparePictures, HardStretch, RegionPicker],
  styles: `
    @use 'mixins' as *;

    :host {
      @include column(0.5rem);
    }
    .top {
      @include row(0.75rem, flex-start);
    }
    app-region-picker {
      flex: 0 1 55%;
      min-width: 0;
    }
    .about {
      @include column(0.35rem);
      flex: 1;
      min-width: 0;
    }
    .forms,
    .state {
      @include row(0.3rem);
      flex-wrap: wrap;
    }
    button {
      @include outline-button(0.1rem 0.5rem);
      @include dim-when-disabled;

      &[aria-checked='true'] {
        border-color: var(--accent);
        background: translucent(var(--accent), 25%);
      }
    }
    p {
      margin: 0;
      opacity: 0.7;
    }
    .numbers {
      font-variant-numeric: tabular-nums;
      opacity: 1;
    }
    .running {
      opacity: 1;
    }
    .running::before {
      display: inline-block;
      width: 0.6rem;
      height: 0.6rem;
      margin-right: 0.35rem;
      border-radius: 50%;
      background: var(--accent);
      animation: pulse 1.2s ease-in-out infinite;
      content: '';
    }
    @keyframes pulse {
      50% {
        opacity: 0.25;
      }
    }
    .error {
      @include verbatim;
      color: var(--error-text);
      opacity: 1;
    }
    .caution {
      color: var(--history);
      opacity: 1;
    }
  `,
  template: `
    @let preview = of();
    @let source = preview.source();
    @let result = preview.result();
    @let progress = preview.progress();
    @if (source.state === 'none') {
      <p>
        There is no image arriving here to preview yet. Generate the step before this one (or connect one): the preview runs this step on a
        part of that image.
      </p>
    } @else if (source.state === 'unsized') {
      <p>
        The size of the image arriving here is not known: its picture was made before sizes were kept. Generate the step before this one
        again to preview on it.
      </p>
    } @else if (source.state === 'loading') {
      <p>Loading the picture of the input…</p>
    } @else {
      <div class="top">
        @let box = preview.box();
        @if (preview.form() === 'crop' && box) {
          <app-region-picker
            [url]="source.picture"
            [size]="source.size"
            [box]="box"
            (sketch)="preview.sketchBox($event)"
            (commit)="preview.setBox($event)"
            (cancel)="preview.sketchBox(undefined)"
          />
        }
        <div class="about">
          @if (forms().length > 1) {
            <div class="forms" role="radiogroup" aria-label="What the preview is run on">
              @for (form of forms(); track form.id) {
                <button
                  type="button"
                  role="radio"
                  [title]="form.title"
                  [attr.aria-checked]="form.id === preview.form()"
                  (click)="preview.setForm(form.id)"
                >
                  {{ form.label }}
                </button>
              }
            </div>
          }
          <p class="numbers" role="status">{{ numbers() }}</p>
          @if (preview.form() === 'crop') {
            <p>Drag the rectangle, or a corner of it; drag or click elsewhere on the picture to put it there.</p>
          }
          <div class="state">
            @if (progress.kind === 'failed') {
              <p class="error" role="alert">{{ progress.message }}</p>
            } @else if (progress.kind === 'stopped') {
              <p role="status">Stopped.</p>
            } @else if (busy()) {
              <p class="running" role="status">
                Running {{ preview.process() }} on {{ preview.form() === 'crop' ? 'this part' : 'the reduced image' }}…
              </p>
            } @else if (result) {
              <p role="status">{{ result.message ?? 'As the settings are now.' }}</p>
            }
          </div>
          <div class="state">
            <button
              type="button"
              title="Stop this preview: what the engine is running for it is ended"
              [disabled]="progress.kind !== 'running'"
              (click)="preview.stop()"
            >
              Stop
            </button>
            <button type="button" title="Run the preview again" [disabled]="progress.kind === 'running'" (click)="preview.run()">
              Run again
            </button>
          </div>
          @if (scaledNote(); as note) {
            <p role="note">{{ note }}</p>
          }
          @if (preview.caution(); as caution) {
            <p class="caution" role="note">{{ caution }}</p>
          }
          @if (result?.linear) {
            <p>The image is linear: it is shown with one screen stretch, worked out from the image arriving.</p>
          }
        </div>
      </div>
      @if (result) {
        @if (withValues()) {
          <!-- (pictures with their real values: the gradient tools, judged under a harder stretch) -->
          <app-hard-stretch
            [pictures]="result.pictures"
            [overlays]="preview.overlays()"
            [width]="result.width"
            [height]="result.height"
            [stale]="preview.stale() || progress.kind === 'running'"
          />
        } @else {
          <app-compare-pictures
            [pictures]="result.pictures"
            [overlays]="preview.overlays()"
            [width]="result.width"
            [height]="result.height"
            [stale]="preview.stale() || progress.kind === 'running'"
          />
        }
      }
    }
  `,
})
export class RealPreview {
  /** The preview of the step body this is the panel of: its `preview`. */
  readonly of = input.required<RealPreviewModel>();

  /** Every picture of the result has its real values, for a stretch chosen here. */
  protected readonly withValues = computed(() => {
    const pictures = this.of().result()?.pictures ?? [];
    return pictures.length > 0 && pictures.every((picture) => picture.values !== undefined);
  });
  protected readonly forms = computed(() => (this.of().spec()?.forms ?? []).map((id) => ({ id, ...FORMS[id] })));
  /** New pictures are on their way: asked for, or about to be. */
  protected readonly busy = computed(() => {
    const preview = this.of();
    const { kind } = preview.progress();
    return kind === 'running' || (kind === 'idle' && (preview.stale() || preview.result() === undefined));
  });
  /** What is previewed, in pixels of the image. */
  protected readonly numbers = computed(() => {
    const preview = this.of();
    const source = preview.source();
    if (source.state !== 'ready') return '';
    const { width, height } = source.size;
    const box = preview.box();
    if (preview.form() === 'crop') {
      return box ? `${box.right - box.left} × ${box.bottom - box.top} px of ${width} × ${height}, from ${box.left}, ${box.top}.` : '';
    }
    const factor = preview.factor();
    const reduced = `${Math.floor(width / factor)} × ${Math.floor(height / factor)} px`;
    return factor === 1
      ? `The whole image, ${width} × ${height} px.`
      : `The whole image, ${width} × ${height} px, reduced ${factor} × to ${reduced}.`;
  });

  /** What the reduced form runs differently from the step. */
  protected readonly scaledNote = computed(() => {
    const preview = this.of();
    const scaled = preview.scaled();
    if (scaled.length === 0) return undefined;
    const said = scaled.map((setting) => `${setting.label} ${rounded(setting.from)} as ${rounded(setting.to)}`).join(', ');
    return `Counted in pixels, so run on the reduced image divided by ${preview.factor()}: ${said}.`;
  });
}
