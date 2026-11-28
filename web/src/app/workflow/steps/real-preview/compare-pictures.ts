import { Component, computed, ElementRef, input, signal, viewChild } from '@angular/core';
import type { RealPreviewPicture } from '@fasterism/shared/realpreview';
import type { PreviewOverlaySpec } from '@fasterism/shared/tool/realpreview';
import { MaskOverlay } from '../../mask/mask-overlay';

/** A result to compare with "before": a picture of the preview, or one drawn here from two of them. */
interface Result {
  readonly name: string;
  readonly label: string;
  readonly url: string;
  /** Drawn here: the picture `mask` over the picture `image`. */
  readonly overlay?: { readonly image: string; readonly mask: string };
}

/** How far an arrow key moves the line of the wipe, in hundredths of the picture, and with Shift. */
const NUDGE = 2;
const NUDGE_FAR = 10;

/**
 * The pictures of a real preview, to be compared: "before" and one of the results on top of each other, with a
 * line between them that is dragged across (a wipe: before on its left, the result on its right), and the
 * whole of "before" for as long as the picture is pressed, or while the Before button is on (a flip). A preview
 * with more results than one (a star remover's starless image and its stars) has a button for each.
 *
 * A result can also be drawn here from two of the pictures (`overlays`: a mask laid over the image, as the
 * mask overlay of a masked step is): a star mask over the part it was found in.
 *
 * The line is a slider for the keyboard: the arrow keys move it (further with Shift), Home and End put it at
 * either side. Where the line is, and which result is shown, is kept while other pictures arrive, so that a
 * change of a setting is seen at the very place that was being looked at.
 */
@Component({
  selector: 'app-compare-pictures',
  imports: [MaskOverlay],
  styles: `
    @use 'mixins' as *;

    :host {
      display: block;
    }
    .bar {
      @include row(0.3rem);
      flex-wrap: wrap;
      margin-bottom: 0.3rem;
    }
    button {
      @include outline-button(0.1rem 0.5rem);

      &[aria-checked='true'],
      &[aria-pressed='true'] {
        border-color: var(--accent);
        background: translucent(var(--accent), 25%);
      }
    }
    .spacer {
      flex: 1;
    }
    .stage {
      position: relative;
      /* at the size of its pixels where there is room for that: this is looked at pixel by pixel */
      width: min(100%, calc(var(--width) * 1px));
      aspect-ratio: var(--aspect);
      margin: 0 auto;
      overflow: hidden;
      background: var(--picture);
      cursor: pointer;
      touch-action: none;
      user-select: none;
    }
    img,
    app-mask-overlay {
      @include cover;
      display: block;
      width: 100%;
      height: 100%;
    }
    /* being made again: what is shown is of other settings */
    .stale img,
    .stale app-mask-overlay {
      opacity: 0.55;
    }
    .line {
      position: absolute;
      top: 0;
      bottom: 0;
      width: 1.5rem;
      margin-left: -0.75rem;
      padding: 0;
      border: 0;
      background: none;
      cursor: ew-resize;

      &::before {
        position: absolute;
        top: 0;
        bottom: 0;
        left: calc(50% - 1px);
        width: 2px;
        background: var(--crop-frame);
        box-shadow: 0 0 0 1px var(--crop-frame-edge);
        content: '';
      }
      span {
        position: absolute;
        top: calc(50% - 0.75rem);
        left: 0;
        width: 1.5rem;
        height: 1.5rem;
        border-radius: 50%;
        background: var(--crop-frame);
        box-shadow: 0 0 0 1px var(--crop-frame-edge);
        color: var(--picture);
        font-size: 1.1rem;
        line-height: 1.5rem;
        text-align: center;
      }
      &:focus-visible {
        outline: none;
      }
      &:focus-visible span {
        background: var(--accent);
      }
    }
    .tag {
      position: absolute;
      top: 0.3rem;
      padding: 0 0.3rem;
      border-radius: 3px;
      background: var(--crop-shade);
      color: var(--crop-frame);
      font-size: 0.8em;
      pointer-events: none;
    }
    .tag.left {
      left: 0.3rem;
    }
    .tag.right {
      right: 0.3rem;
    }
  `,
  template: `
    @let before = first();
    @let result = shown();
    @if (before && result) {
      <div class="bar">
        @if (results().length > 1) {
          <div class="bar" role="radiogroup" aria-label="The result shown">
            @for (picture of results(); track picture.name) {
              <button type="button" role="radio" [attr.aria-checked]="picture.name === result.name" (click)="chosen.set(picture.name)">
                {{ picture.label }}
              </button>
            }
          </div>
        }
        <span class="spacer"></span>
        <button type="button" title="Show the image as it arrives, whole" [attr.aria-pressed]="flipped()" (click)="flipped.set(!flipped())">
          Before
        </button>
      </div>
      <div
        #stage
        class="stage"
        data-drag="own"
        title="Hold to see the image as it arrives"
        [class.stale]="stale()"
        [style.--width]="width()"
        [style.--aspect]="width() / height()"
        (pointerdown)="onDown($event)"
        (pointermove)="onMove($event)"
        (pointerup)="onUp()"
        (pointercancel)="onUp()"
      >
        @if (result.overlay; as overlay) {
          <app-mask-overlay
            class="after"
            [image]="overlay.image"
            [mask]="overlay.mask"
            [label]="result.label + ': the mask over this part of the image'"
          />
        } @else {
          <img
            class="after"
            [src]="result.url"
            [alt]="result.label + ': what the step gives of this part of the image'"
            draggable="false"
          />
        }
        <img
          class="before"
          [src]="before.url"
          alt="Before: this part of the image as it arrives"
          draggable="false"
          [style.clip-path]="'inset(0 ' + (100 - beforeShare()) + '% 0 0)'"
        />
        @if (beforeShare() > 0) {
          <span class="tag left">{{ before.label }}</span>
        }
        @if (beforeShare() < 100) {
          <span class="tag right">{{ result.label }}</span>
        }
        <button
          type="button"
          class="line"
          data-line
          role="slider"
          aria-label="Where before ends and the result begins: the arrow keys move it"
          aria-valuemin="0"
          aria-valuemax="100"
          [attr.aria-valuenow]="wipe()"
          [attr.aria-valuetext]="wipe() + '% before'"
          [hidden]="comparing()"
          [style.left.%]="wipe()"
          (keydown)="onKey($event)"
        >
          <span data-icon="swap_horiz" aria-hidden="true"></span>
        </button>
      </div>
    }
  `,
})
export class ComparePictures {
  /** "before" first, then the results ("after", and any others). */
  readonly pictures = input.required<readonly RealPreviewPicture[]>();
  /** Results drawn here from two of the pictures, after those: each where both its pictures are there. */
  readonly overlays = input<readonly PreviewOverlaySpec[]>([]);
  /** The size of the pictures, in pixels. */
  readonly width = input.required<number>();
  readonly height = input.required<number>();
  /** The pictures are of other settings than the step has now: new ones are being made. */
  readonly stale = input(false);

  /** Where the line is: how much of the picture, from the left, is "before", in hundredths. */
  protected readonly wipe = signal(50);
  /** The result chosen, by name, once one was. */
  protected readonly chosen = signal<string | undefined>(undefined);
  /** The Before button is on. */
  protected readonly flipped = signal(false);
  /** The picture is being pressed. */
  private readonly held = signal(false);

  protected readonly first = computed(() => this.pictures()[0]);
  protected readonly results = computed((): readonly Result[] => {
    const pictures = this.pictures();
    const url = (name: string) => pictures.find((picture) => picture.name === name)?.url;
    const drawn = this.overlays().flatMap((overlay): Result[] => {
      const image = url(overlay.image);
      const mask = url(overlay.mask);
      return image === undefined || mask === undefined
        ? []
        : [{ name: overlay.name, label: overlay.label, url: mask, overlay: { image, mask } }];
    });
    return [...pictures.slice(1), ...drawn];
  });
  /** The result shown: the one chosen, as long as there is one of that name, or else the first ("after"). */
  protected readonly shown = computed(() => this.results().find((picture) => picture.name === this.chosen()) ?? this.results()[0]);
  /** The whole of "before" is shown. */
  protected readonly comparing = computed(() => this.flipped() || this.held());
  protected readonly beforeShare = computed(() => (this.comparing() ? 100 : this.wipe()));

  private readonly stage = viewChild<ElementRef<HTMLElement>>('stage');
  private wiping = false;

  private at(event: PointerEvent): number {
    const bounds = this.stage()?.nativeElement.getBoundingClientRect();
    if (!bounds) return this.wipe();
    return Math.min(100, Math.max(0, Math.round(((event.clientX - bounds.left) / (bounds.width || 1)) * 100)));
  }

  protected onDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    const onLine = event.target instanceof Element && event.target.closest('[data-line]') !== null;
    this.wiping = onLine;
    if (!onLine) this.held.set(true);
    // the drag goes on wherever the pointer gets to (not everywhere the tests run)
    this.stage()?.nativeElement.setPointerCapture?.(event.pointerId);
  }

  protected onMove(event: PointerEvent): void {
    if (this.wiping) this.wipe.set(this.at(event));
  }

  protected onUp(): void {
    this.wiping = false;
    this.held.set(false);
  }

  protected onKey(event: KeyboardEvent): void {
    const step = event.shiftKey ? NUDGE_FAR : NUDGE;
    const to: number | undefined =
      event.key === 'ArrowLeft'
        ? this.wipe() - step
        : event.key === 'ArrowRight'
          ? this.wipe() + step
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? 100
              : undefined;
    if (to === undefined) return;
    // not the page's business: there, the arrows scroll and go from step to step
    event.preventDefault();
    event.stopPropagation();
    this.wipe.set(Math.min(100, Math.max(0, to)));
  }
}
