import { ChangeDetectionStrategy, Component, effect, ElementRef, input, signal, viewChild } from '@angular/core';
import { MASK_OPACITY, MASK_RED, overlayMask, type Colour } from './overlay';

function load(url: string, abort: AbortSignal): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`could not load ${url}`));
    // a picture that is no longer wanted has nobody to tell
    abort.addEventListener('abort', () => {
      image.onload = null;
      image.onerror = null;
      reject(new Error(`no longer loading ${url}`));
    });
    image.src = url;
  });
}

/** The pixels of a picture, at its own size. */
function pixelsOf(image: HTMLImageElement): ImageData {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context || image.naturalWidth === 0 || image.naturalHeight === 0) throw new Error('no picture to read');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

/**
 * The picture of an image with the picture of a mask laid over it in a colour (overlay.ts): what the mask
 * keeps a process off is tinted, red unless another colour is given. Both are pictures a browser can load
 * (the small ones the engine makes: `previewUrl`); the result has the size of the image's, and the mask is
 * brought to it. It is drawn again when the colour, the opacity or the way round changes, without loading
 * anything anew.
 *
 * The picture fills the room its owner gives the component, whole and in proportion, so the owner sets the
 * size (a width and an aspect ratio, or a height). While the pictures load there is nothing but that room;
 * if one of them cannot be loaded, a line says so.
 */
@Component({
  selector: 'app-mask-overlay',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: block;
      position: relative;
    }
    canvas {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: contain;
    }
    canvas[hidden] {
      display: none;
    }
    p {
      position: absolute;
      inset: 0;
      display: grid;
      place-items: center;
      margin: 0;
      padding: 0 0.6rem;
      text-align: center;
      opacity: 0.7;
    }
  `,
  template: `
    <canvas #canvas role="img" [attr.aria-label]="label()" [title]="label()" [hidden]="!ready()"></canvas>
    @if (failed()) {
      <p role="alert">The mask could not be laid over the image: a picture did not load.</p>
    }
  `,
})
export class MaskOverlay {
  /** Where the picture of the image is. */
  readonly image = input.required<string>();
  /** Where the picture of the mask is. */
  readonly mask = input.required<string>();
  /** What the picture is called where it is not seen, and in its tooltip. */
  readonly label = input.required<string>();
  /** The colour of what the mask protects. */
  readonly colour = input<Colour>(MASK_RED);
  /** The mask is used the other way round: white protects. */
  readonly inverted = input(false);
  /** How much of the colour stands where the mask protects in full, from 0 to 1. */
  readonly opacity = input(MASK_OPACITY);

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  /** The pixels of the two pictures, once both have loaded. */
  private readonly pictures = signal<{ readonly image: ImageData; readonly mask: ImageData } | undefined>(undefined);
  /** The overlay is on the canvas. */
  protected readonly ready = signal(false);
  protected readonly failed = signal(false);

  constructor() {
    // loaded anew for other addresses; a loading that is overtaken by another is dropped
    effect((onCleanup) => {
      const image = this.image();
      const mask = this.mask();
      this.pictures.set(undefined);
      this.ready.set(false);
      this.failed.set(false);
      const overtaken = new AbortController();
      onCleanup(() => overtaken.abort());
      void this.load(image, mask, overtaken.signal);
    });
    effect(() => {
      const pictures = this.pictures();
      const options = { colour: this.colour(), inverted: this.inverted(), opacity: this.opacity() };
      if (!pictures) return;
      const { width, height } = pictures.image;
      const canvas = this.canvas().nativeElement;
      // (setting the size of a canvas clears it, even to the size it has)
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) return;
      const target = context.createImageData(width, height);
      overlayMask(pictures.image, pictures.mask, target.data, options);
      context.putImageData(target, 0, 0);
      this.ready.set(true);
    });
  }

  private async load(image: string, mask: string, overtaken: AbortSignal): Promise<void> {
    try {
      const [first, second] = await Promise.all([load(image, overtaken), load(mask, overtaken)]);
      if (overtaken.aborted) return;
      this.pictures.set({ image: pixelsOf(first), mask: pixelsOf(second) });
    } catch {
      if (!overtaken.aborted) this.failed.set(true);
    }
  }
}
