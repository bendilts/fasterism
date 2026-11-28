import { Component, computed, DestroyRef, effect, inject, input, signal, untracked } from '@angular/core';
import { hardStretch } from '@fasterism/shared/picture/hardstretch';
import { statisticsOf, toRgba } from '@fasterism/shared/picture/stretch';
import { decodeValues, type ChannelStatistics, type PictureValues, type Stretch } from '@fasterism/shared/picture/values';
import type { RealPreviewPicture } from '@fasterism/shared/realpreview';
import type { PreviewOverlaySpec } from '@fasterism/shared/tool/realpreview';
import { ComparePictures } from './compare-pictures';

/** How hard the stretch is to begin with: 0, the screen stretch of the pictures as they come. In hundredths. */
const SOFT = 0;

/**
 * The pictures of a real preview that come with their real values (an entry's `values` in
 * shared/src/tool/realpreview.ts: the gradient tools), compared as ComparePictures compares them, with a slider
 * for how hard they are stretched: from the screen stretch the engine gave them (0, the JPEGs as they are) to
 * HARDEST (shared/src/picture/hardstretch.ts), the stretch that shows what is left of a gradient.
 *
 * At any other hardness the pictures are drawn here from their values, as PNGs of their own: "before" and
 * "after" with one stretch worked out from "after" (what is judged), so that the wipe between them compares
 * like with like; every other picture (a model, the sample boxes) with a stretch of its own, since its levels
 * are not the image's. The values are fetched when the slider first leaves 0.
 */
@Component({
  selector: 'app-hard-stretch',
  imports: [ComparePictures],
  styles: `
    @use 'mixins' as *;

    :host {
      @include column(0.3rem);
    }
    label {
      @include row(0.5rem);
      font-size: 0.9em;
    }
    input {
      flex: 1;
      min-width: 6rem;
    }
    .amount {
      min-width: 4.5rem;
      font-variant-numeric: tabular-nums;
    }
    p {
      margin: 0;
      opacity: 0.7;
    }
  `,
  template: `
    <label data-drag="own">
      <span>Stretch</span>
      <input
        type="range"
        min="0"
        max="100"
        step="5"
        aria-label="How hard the pictures are stretched: 0 is the screen stretch, more shows what is left of a gradient"
        [value]="hardness()"
        [attr.aria-valuetext]="said()"
        (input)="setHardness($event)"
      />
      <span class="amount">{{ said() }}</span>
    </label>
    @if (failed()) {
      <p role="alert">The values of these pictures could not be had: they are shown with the screen stretch.</p>
    }
    <app-compare-pictures
      [pictures]="shown()"
      [overlays]="overlays()"
      [width]="width()"
      [height]="height()"
      [stale]="stale() || drawing()"
    />
  `,
})
export class HardStretch {
  /** "before" first, then the results; each with `values`. */
  readonly pictures = input.required<readonly RealPreviewPicture[]>();
  readonly width = input.required<number>();
  readonly height = input.required<number>();
  readonly stale = input(false);
  /** As ComparePictures takes them. */
  readonly overlays = input<readonly PreviewOverlaySpec[]>([]);

  /** How hard, in hundredths. */
  protected readonly hardness = signal(SOFT);
  protected readonly said = computed(() => (this.hardness() === 0 ? 'Screen' : `Hard ${this.hardness()} %`));
  /** The pictures drawn at a hardness, and of which pictures and how hard they are. */
  private readonly drawn = signal<
    { readonly of: readonly RealPreviewPicture[]; readonly hardness: number; readonly pictures: RealPreviewPicture[] } | undefined
  >(undefined);
  protected readonly failed = signal(false);
  /** Pictures are being drawn for what is asked now. */
  protected readonly drawing = computed(() => {
    const drawn = this.drawn();
    return this.hardness() !== 0 && !this.failed() && (drawn?.of !== this.pictures() || drawn.hardness !== this.hardness());
  });
  /** What ComparePictures is given: what was drawn last, while it is of these pictures, and the pictures as they come at 0. */
  protected readonly shown = computed((): readonly RealPreviewPicture[] => {
    const drawn = this.drawn();
    return this.hardness() === 0 || this.failed() || drawn?.of !== this.pictures() ? this.pictures() : drawn.pictures;
  });

  /** The values fetched, by address. */
  private readonly values = new Map<string, Promise<PictureValues>>();
  /** The addresses of the PNGs drawn last, to be let go when others take their place. */
  private urls: string[] = [];

  constructor() {
    effect((onCleanup) => {
      const pictures = this.pictures();
      const hardness = this.hardness();
      if (hardness === 0) return;
      let current = true;
      onCleanup(() => (current = false));
      untracked(() => this.failed.set(false));
      void this.draw(pictures, hardness / 100).then(
        (drawn) => {
          if (!current) return drawn.forEach((picture) => URL.revokeObjectURL(picture.url));
          this.release();
          this.urls = drawn.map((picture) => picture.url);
          this.drawn.set({ of: pictures, hardness, pictures: drawn });
        },
        () => {
          if (current) this.failed.set(true);
        },
      );
    });
    inject(DestroyRef).onDestroy(() => this.release());
  }

  protected setHardness(event: Event): void {
    if (event.target instanceof HTMLInputElement) this.hardness.set(Number(event.target.value));
  }

  private release(): void {
    this.urls.forEach((url) => URL.revokeObjectURL(url));
    this.urls = [];
  }

  private valuesOf(url: string): Promise<PictureValues> {
    let found = this.values.get(url);
    if (!found) {
      found = fetch(url).then(async (response) => {
        if (!response.ok) throw new Error(`${url}: ${response.status}`);
        return decodeValues(await response.arrayBuffer());
      });
      found.catch(() => this.values.delete(url));
      this.values.set(url, found);
    }
    return found;
  }

  private async draw(pictures: readonly RealPreviewPicture[], hardness: number): Promise<RealPreviewPicture[]> {
    const values = await Promise.all(
      pictures.map((picture) => {
        if (picture.values === undefined) throw new Error(`${picture.name} has no values`);
        return this.valuesOf(picture.values);
      }),
    );
    const after = values[pictures.findIndex((picture) => picture.name === 'after')];
    const shared = after ? stretchOf(after, hardness) : null;
    return Promise.all(
      pictures.map(async (picture, at) => {
        const own = values[at];
        if (!own) throw new Error(`${picture.name} has no values`);
        const stretch = picture.name === 'before' || picture.name === 'after' ? shared : stretchOf(own, hardness);
        return { name: picture.name, label: picture.label, url: await png(own, stretch) };
      }),
    );
  }
}

/** The statistics of the values of a picture, worked out once (it sorts them). */
const statistics = new WeakMap<PictureValues, ChannelStatistics[]>();

/** The hard stretch of an image from its values, the channels linked. */
export function stretchOf(values: PictureValues, hardness: number): Stretch | null {
  let known = statistics.get(values);
  if (!known) {
    known = values.channels.map(statisticsOf);
    statistics.set(values, known);
  }
  return hardStretch(known, hardness);
}

/** A PNG of the values under a stretch, as an address of the page's own. */
async function png(values: PictureValues, stretch: Stretch | null): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = values.width;
  canvas.height = values.height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('no canvas to draw on');
  const image = context.createImageData(values.width, values.height);
  toRgba(values.channels, stretch, image.data);
  context.putImageData(image, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('the picture could not be drawn');
  return URL.createObjectURL(blob);
}
