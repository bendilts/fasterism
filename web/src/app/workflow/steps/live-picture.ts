import {
  computed,
  DestroyRef,
  Directive,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
  type Signal,
} from '@angular/core';
import type { HealthFinding } from '@fasterism/shared/picture/health';
import type { HealthMarks } from './live-health';
import { liveImageAt } from './live-arriving';
import { cropFromDrag, isWhole, relativeTo, sameCrop, WHOLE, type Crop } from './picture-crop';
import { gpuRetry, gpuRetrying, gpuTries, gpuTrouble, gpuWorking } from './sketch/gpu';
import { reducedSize, reductionFactor } from './sketch/reduce';

/** Some pictures as they were loaded, and the size they were all brought to: that of the first. */
export interface LoadedPictures<P> {
  readonly width: number;
  readonly height: number;
  readonly pictures: readonly P[];
}

export const LIVE_PICTURE_STYLES = `
    :host {
      display: block;
    }
    .view {
      position: relative;
      overflow: hidden;
      background: var(--picture);
    }
    canvas {
      display: block;
      width: 100%;
      background: var(--picture);
      cursor: pointer;
    }
    /* where the result is blown or crushed, laid over the picture while the pointer is on that tag */
    canvas.marks {
      position: absolute;
      inset: 0;
      height: 100%;
      background: none;
      pointer-events: none;

      /* (a canvas is a block here, which would show it whatever "hidden" says) */
      &[hidden] {
        display: none;
      }
    }
    /* while a part is loading: the picture there is, enlarged to show that part */
    canvas.placed {
      position: absolute;
      max-width: none;
      image-rendering: pixelated;
    }
    canvas.picking,
    .selecting canvas {
      cursor: crosshair;
    }
    .selection {
      position: absolute;
      box-sizing: border-box;
      border: 1px dashed #fff;
      outline: 1px dashed #000;
      pointer-events: none;
    }
    .zoom {
      display: flex;
      gap: 0.3rem;
      align-items: center;
      margin-top: 0.35rem;

      .size {
        margin-left: auto;
        opacity: 0.7;
        font-variant-numeric: tabular-nums;
      }
      /* the GPU is what draws the pictures: a green light */
      .on-gpu {
        display: inline-flex;
        gap: 0.25rem;
        align-items: center;
        margin-left: auto;
        opacity: 0.7;

        .dot {
          width: 0.5rem;
          height: 0.5rem;
          border-radius: 50%;
          background: var(--done);
        }
        + .size {
          margin-left: 0.3rem;
        }
      }
    }
    .zoom button,
    .gpu button {
      display: inline-flex;
      gap: 0.2rem;
      align-items: center;
      padding: 0.1rem 0.4rem;
      border: 1px solid var(--border);
      border-radius: 4px;
      background: none;
      color: inherit;
      font: inherit;
      cursor: pointer;

      &.on {
        border-color: var(--accent);
        background: color-mix(in srgb, var(--accent) 25%, transparent);
      }
      &:disabled {
        opacity: 0.5;
        cursor: default;
      }
    }
    /* the GPU is not what draws the picture: what is known of why, and asking for it again */
    .gpu {
      margin-top: 0.4rem;

      .what {
        color: var(--history);
      }
      .why {
        opacity: 0.7;
        overflow-wrap: anywhere;
      }
      button {
        margin-top: 0.3rem;
      }
    }
    p {
      margin: 0.4rem 0 0;
      opacity: 0.7;
    }
    .warning {
      color: var(--history);
      opacity: 1;
    }
    /* the health of what is shown, in numbers (image-health.ts) */
    .health {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem 0.5rem;
      align-items: center;
      margin-top: 0.4rem;

      .of-part {
        opacity: 0.7;
        font-size: 0.75rem;
      }
    }
  `;

export const LIVE_PICTURE_TEMPLATE = `
    @let at = view();
    <div #frame class="view" [class.selecting]="selecting()" [style.aspect-ratio]="at?.aspect ?? null">
      <canvas
        #canvas
        data-drag="own"
        [hidden]="!ready()"
        [class.picking]="picking() && !selecting()"
        [class.placed]="at?.interim ?? false"
        [style.width.%]="at?.interim ? 100 / at.rel.w : null"
        [style.left.%]="at?.interim ? (-100 * at.rel.x) / at.rel.w : null"
        [style.top.%]="at?.interim ? (-100 * at.rel.y) / at.rel.h : null"
        [title]="selecting() ? 'Drag a rectangle around the part to see at full resolution, or click a place to see it 4× closer' : picking() ? 'Click a place to read it' : hint()"
        (pointerdown)="press($event)"
        (pointermove)="move($event)"
        (pointerup)="lift($event)"
        (pointerleave)="comparing.set(false)"
        (pointercancel)="cancel()"
      ></canvas>
      <canvas #marksCanvas class="marks" aria-hidden="true" [hidden]="!marked() || (at?.interim ?? false)"></canvas>
      @if (dragBox(); as box) {
        <div class="selection" [style.left.%]="box.x * 100" [style.top.%]="box.y * 100" [style.width.%]="box.w * 100" [style.height.%]="box.h * 100"></div>
      }
    </div>
    @if (ready()) {
      <div class="zoom" role="group" aria-label="Zoom of the picture">
        <button
          type="button"
          [class.on]="selecting()"
          [attr.aria-pressed]="selecting()"
          title="Zoom in: then drag a rectangle on the picture, or click a place, to see that part at the image's full resolution"
          (click)="selecting.set(!selecting())"
        >
          <span data-icon="zoom_in" aria-hidden="true"></span> Zoom in
        </button>
        <button type="button" [disabled]="whole()" title="Whole image: the picture of all of it again" (click)="showWhole()">
          <span data-icon="fit_screen" aria-hidden="true"></span> Whole image
        </button>
        @if (gpuWorking() && !gpuTrouble()) {
          <span class="on-gpu" title="Live pictures are worked out on the GPU (WebGPU), which is working">
            <span class="dot" aria-hidden="true"></span> GPU
          </span>
        }
        @if (sizeText(); as text) {
          <span class="size">{{ text }}</span>
        }
      </div>
    }
    @if (failed()) {
      <p role="alert">{{ unavailable() }}</p>
    } @else if (!ready()) {
      <p>Loading the {{ what() }}…</p>
    } @else {
      @if (health()?.findings(); as found) {
        <div class="health">
          <app-image-health
            [findings]="found"
            [label]="whole() ? 'The result by numbers' : 'The part shown by numbers'"
            (pointedAt)="pointedAt.set($event)"
          />
          @if (!whole()) {
            <span class="of-part">of the part shown</span>
          }
        </div>
      }
      <p>{{ comparing() ? held() : (marked()?.says ?? status()) }}</p>
      @if (workedOut(); as text) {
        <p class="worked-out" role="status">{{ text }}</p>
      }
      @if (cropFailed()) {
        <p class="warning" role="status">That part could not be had at full resolution: the image may no longer be kept. Generate the step before this one again.</p>
      }
      @if (warning(); as text) {
        <p class="warning" role="status">{{ text }}</p>
      }
      @if (gpuTrouble(); as trouble) {
        <div class="gpu" role="status">
          <div class="what"><span data-icon="warning" aria-hidden="true"></span> {{ trouble.what }}</div>
          <div class="why">{{ trouble.why }}</div>
          @if (trouble.retry) {
            <button
              type="button"
              [disabled]="gpuRetrying()"
              title="Ask the browser for the GPU again and draw the picture on it: if that fails too, what it said is shown here"
              (click)="retryGpu()"
            >
              <span data-icon="refresh" aria-hidden="true"></span> {{ gpuRetrying() ? 'Trying the GPU…' : 'Try the GPU again' }}
            </button>
          }
        </div>
      }
    }
  `;

/** What is loaded: what `read` gave, the size it was brought to, the part of the image it is (undefined: all of it) and of which pictures. */
interface Loaded<T> {
  readonly width: number;
  readonly height: number;
  readonly source: T;
  readonly crop: Crop | undefined;
  readonly key: string;
}

/** How far the pointer may move on the picture for a press to be a click (zoom in about it) and not a rectangle. */
const CLICK_PX = 5;

/**
 * A picture worked out in the browser from the images the pictures the engine made are of (`urls`), and drawn
 * again whenever what it is worked out with changes: what a step shows beside itself while its settings are being
 * worked on, quick enough to follow a drag. What every such picture shares is here: the loading of the
 * pictures and what is said while they load or if they do not, the drawing, once per frame at most, and
 * pressing on the picture to see it without what the step does for as long as it is held. The working out is
 * the step's own, in two parts: what it needs of the pictures, made once when they have loaded (`read`), and
 * the drawing from that (`draw`).
 *
 * **Zoom.** "Zoom in", then a rectangle dragged on the picture (or a click, for a part four times closer about
 * it), shows that part at the image's own resolution: the pictures are loaded again as that part of each image
 * at full size (`pictureData` with a crop: picture-crop.ts, PictureData.crop), and `read` and `draw` work on
 * those as they did on the whole, so every sketch zooms with nothing of its own. Until the part has come, the
 * picture there is, enlarged to show it. Zooming in again within a part goes closer still; "Whole image" goes
 * back. The part is kept when the pictures change (the step before generated again): it is the same part of
 * the new image.
 *
 * **At full size.** What is loaded is the whole image at its full size (or the part zoomed in on): the canvas is
 * of the size of the image's reduced picture, and the drawing averages what it works out down to it
 * (sketch/reduce.ts), last. A drawing may be done elsewhere (workers) and given as a promise: the picture
 * shown stays until it is done, and of the drawings asked for meanwhile only the newest is done next.
 *
 * What a picture is loaded as (`P`) is said by the component made of this: LiveValuesPicture
 * (live-values-picture.ts), the real values of the images. Its template shows `health` with ImageHealthTags
 * (../image-health.ts), which the component imports.
 */
@Directive()
export abstract class LivePictureBase<P, T> {
  /** Where the pictures are. All are brought to the size of the first, which the drawing has too. */
  readonly urls = input.required<readonly string[]>();
  /** What the drawing needs of the pictures as loaded, one for each of `urls`. To throw is to say they will not do. */
  readonly read = input.required<(pictures: readonly P[]) => T>();
  /**
   * Draws into `target` from what `read` gave; `comparing` while the picture is pressed. A new function is a new
   * drawing: this is how a change of settings arrives. A drawing done elsewhere (workers) gives a promise: the
   * picture shown stays until it is kept, and only the newest drawing asked for in the meantime is done next.
   */
  readonly draw = input.required<(source: T, target: ImageData, comparing: boolean) => void | Promise<void>>();
  /** The canvas's tooltip: what holding the picture shows. */
  readonly hint = input.required<string>();
  /** What is said beneath the picture while it is held. */
  readonly held = input.required<string>();
  /** Something about the picture that the user should know, said beneath it once it has loaded. */
  readonly warning = input<string>();
  /**
   * The health of what the picture shows (a LiveHealth, live-health.ts: how much of the result is blown and
   * crushed, where its sky and its subject sit), said in a row of tags beneath it, and where the blown and the
   * crushed pixels are, shown over the picture while the pointer is on that tag; undefined: nothing is said.
   */
  readonly health = input<{
    readonly findings: Signal<readonly HealthFinding[] | undefined>;
    readonly marks: Signal<HealthMarks | undefined>;
  }>();
  /** What `read` gave, each time pictures have loaded. */
  readonly loaded = output<T>();
  /** A click on the picture is a place to read, not a press to compare: `picked` says where. */
  readonly picking = input(false);
  /** Where the picture was clicked while `picking`: x and y from 0 to 1 across it, from its upper left corner. */
  readonly picked = output<{ readonly x: number; readonly y: number }>();

  /** The picture is shown without what the step does, for as long as it is pressed. */
  protected readonly comparing = signal(false);
  protected readonly what = computed(() => (this.urls().length === 1 ? 'picture of the input' : 'pictures of the inputs'));

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly marksCanvas = viewChild.required<ElementRef<HTMLCanvasElement>>('marksCanvas');
  /** The tag of the health row the pointer is on. */
  protected readonly pointedAt = signal<HealthFinding['kind'] | undefined>(undefined);
  /**
   * What is laid over the picture while the pointer is on Blown or Crushed: where those pixels of the result
   * are, in a colour they cannot be mistaken in (blown, which are white, in black; crushed, which are black,
   * in white), and what is said of it beneath. Not while the picture is held, which shows another image.
   */
  protected readonly marked = computed(() => {
    const kind = this.pointedAt();
    const marks = this.health()?.marks();
    if (!marks || this.comparing() || this.health()?.findings() === undefined) return undefined;
    if (kind === 'blown')
      return { marks, strengths: marks.blown, shade: 0, says: 'In black: where the result is blown (0.99 or above) in a channel.' };
    if (kind === 'crushed')
      return { marks, strengths: marks.crushed, shade: 255, says: 'In white: where the result is at 0 in a channel.' };
    return undefined;
  });
  private readonly viewBox = viewChild.required<ElementRef<HTMLElement>>('frame');
  /** What is loaded, and drawn. */
  private readonly pictures = signal<Loaded<T> | undefined>(undefined);
  protected readonly ready = computed(() => this.pictures() !== undefined);
  protected readonly failed = signal(false);

  /** The part of the image to be shown, in fractions of it; undefined for all of it. */
  protected readonly crop = signal<Crop | undefined>(undefined);
  /** A press on the picture draws the part to zoom in on. */
  protected readonly selecting = signal(false);
  /** The part asked for could not be had: the picture stays as it was. */
  protected readonly cropFailed = signal(false);
  /** The rectangle being drawn, its two corners in fractions of what is seen. */
  private readonly dragging = signal<
    { readonly from: Point; readonly to: Point; readonly clientX: number; readonly clientY: number } | undefined
  >(undefined);

  protected readonly whole = computed(() => isWhole(this.crop()));

  /** What keeps live pictures off the GPU, if anything does (sketch/gpu.ts): said beneath the picture. */
  protected readonly gpuTrouble = gpuTrouble;
  protected readonly gpuRetrying = gpuRetrying;
  /** A drawing has come from the GPU: a green light beside the size. */
  protected readonly gpuWorking = gpuWorking;

  protected retryGpu(): void {
    void gpuRetry();
  }

  /**
   * How what is loaded is shown: the shape of the part asked for (a CSS aspect ratio), and, while that part is
   * not the one loaded (it is loading), where it is within what is loaded, to enlarge that to it.
   */
  protected readonly view = computed(() => {
    const loaded = this.pictures();
    if (!loaded) return undefined;
    const shown = loaded.crop ?? WHOLE;
    const wanted = this.crop() ?? WHOLE;
    const imageAspect = loaded.width / shown.w / (loaded.height / shown.h);
    return {
      aspect: (imageAspect * wanted.w) / wanted.h,
      rel: relativeTo(shown, wanted),
      interim: !sameCrop(shown, wanted),
    };
  });

  protected readonly dragBox = computed(() => {
    const drag = this.dragging();
    if (!drag) return undefined;
    return {
      x: Math.min(drag.from.x, drag.to.x),
      y: Math.min(drag.from.y, drag.to.y),
      w: Math.abs(drag.to.x - drag.from.x),
      h: Math.abs(drag.to.y - drag.from.y),
    };
  });

  protected readonly status = computed(() => {
    if (this.view()?.interim) return 'Loading that part at full resolution…';
    return this.whole()
      ? 'Live, from every pixel of the image at full resolution. Hold it to compare.'
      : 'Live, a part at the image’s full resolution. Hold it to compare.';
  });

  /** How many pixels of the image what is shown is. */
  protected readonly sizeText = computed(() => {
    const loaded = this.pictures();
    return loaded && !this.view()?.interim ? `${loaded.width} × ${loaded.height} px` : undefined;
  });

  /** What is said where an image arriving is itself worked out live, from steps that are not generated (live-arriving.ts). */
  protected readonly workedOut = computed(() => {
    const steps = Math.max(0, ...this.urls().map((url) => liveImageAt(url)?.steps ?? 0));
    if (steps === 0) return undefined;
    return steps === 1
      ? 'The image arriving is worked out live too: the step before this one has not been generated as it is now.'
      : `The image arriving is worked out live too: the ${steps} steps before this one have not been generated as they are now.`;
  });

  /** What is said in place of the picture if what it is worked out from cannot be had. */
  protected unavailable(): string {
    return `The ${this.what()} could not be loaded.`;
  }

  /**
   * Loads the pictures at these addresses and brings them to one size: of the part `crop` of each image at its
   * full size if one is given, otherwise as they are. Rejects if one cannot be had.
   */
  protected abstract pictureData(urls: readonly string[], abort: AbortSignal, crop: Crop | undefined): Promise<LoadedPictures<P>>;

  constructor() {
    // loaded anew for other addresses, or another part; a loading that is overtaken by another is dropped. While
    // only the part changes, what is loaded stays (enlarged) until the new part is there.
    effect((onCleanup) => {
      const urls = this.urls();
      const crop = this.crop();
      const key = urls.join('\n');
      if (untracked(this.pictures)?.key !== key) this.pictures.set(undefined);
      this.failed.set(false);
      const overtaken = new AbortController();
      onCleanup(() => overtaken.abort());
      void this.load(urls, key, isWhole(crop) ? undefined : crop, overtaken.signal);
    });
    // drawn once per frame at most: a change before the frame comes puts another drawing in this one's place
    effect(() => {
      const draw = this.draw();
      const comparing = this.comparing();
      const loaded = this.pictures();
      // (drawn again when the GPU has been asked for again: that is what tries it)
      gpuTries();
      if (!loaded) return;
      // (an image at full size is drawn at the size of its picture: the drawing averages it down, last)
      const { width, height } = reducedSize(loaded.width, loaded.height, reductionFactor(loaded.width, loaded.height));
      this.ask({ draw, comparing, source: loaded.source, width, height });
    });
    // the marks, drawn again when the pointer goes to the other tag or a new drawing has other places
    effect(() => {
      const marked = this.marked();
      // (the pointer has left the tag: the canvas is hidden, and drawn whole again the next time)
      if (!marked) return;
      const canvas = this.marksCanvas().nativeElement;
      const context = canvas.getContext('2d');
      const { width, height } = marked.marks;
      if (!context || width < 1 || height < 1) return;
      const image = context.createImageData(width, height);
      const { data } = image;
      for (let i = 0; i < marked.strengths.length; i++) {
        const strength = marked.strengths[i] ?? 0;
        if (strength === 0) continue;
        data[i * 4] = marked.shade;
        data[i * 4 + 1] = marked.shade;
        data[i * 4 + 2] = marked.shade;
        data[i * 4 + 3] = strength;
      }
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      context.putImageData(image, 0, 0);
    });
    inject(DestroyRef).onDestroy(() => {
      cancelAnimationFrame(this.frame);
      this.wanted = undefined;
    });
  }

  /** The newest drawing asked for and not yet begun. */
  private wanted: Wanted<T> | undefined;
  /** The frame the next drawing is to begin in, if one is waited for (0 for none). */
  private frame = 0;
  /** A drawing given as a promise is under way. */
  private drawing = false;

  private ask(wanted: Wanted<T>): void {
    this.wanted = wanted;
    if (!this.drawing && this.frame === 0) this.frame = requestAnimationFrame(() => this.drawWanted());
  }

  private drawWanted(): void {
    this.frame = 0;
    const wanted = this.wanted;
    this.wanted = undefined;
    if (!wanted) return;
    const { width, height } = wanted;
    const canvas = this.canvas().nativeElement;
    const context = canvas.getContext('2d');
    if (!context) return;
    const target = context.createImageData(width, height);
    const show = (): void => {
      // (setting the size of a canvas clears it, even to the size it has: done only now, as the new one is put)
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      context.putImageData(target, 0, 0);
    };
    const drawn = wanted.draw(wanted.source, target, wanted.comparing);
    if (!(drawn instanceof Promise)) {
      show();
      return;
    }
    this.drawing = true;
    drawn
      .then(show)
      .catch((error: unknown) => reportError(error))
      .finally(() => {
        this.drawing = false;
        if (this.wanted && this.frame === 0) this.frame = requestAnimationFrame(() => this.drawWanted());
      });
  }

  /** Where the pointer is across what is seen, from 0 to 1 each way. */
  private seenAt(event: PointerEvent): Point {
    const box = this.viewBox().nativeElement.getBoundingClientRect();
    const across = (value: number): number => Math.min(1, Math.max(0, value));
    return { x: across((event.clientX - box.left) / (box.width || 1)), y: across((event.clientY - box.top) / (box.height || 1)) };
  }

  protected press(event: PointerEvent): void {
    if (this.selecting()) {
      const at = this.seenAt(event);
      this.dragging.set({ from: at, to: at, clientX: event.clientX, clientY: event.clientY });
      this.canvas().nativeElement.setPointerCapture?.(event.pointerId);
      event.preventDefault();
      return;
    }
    if (!this.picking()) this.comparing.set(true);
  }

  protected move(event: PointerEvent): void {
    const drag = this.dragging();
    if (drag) this.dragging.set({ ...drag, to: this.seenAt(event) });
  }

  protected lift(event: PointerEvent): void {
    this.comparing.set(false);
    const drag = this.dragging();
    if (drag) {
      this.dragging.set(undefined);
      const loaded = this.pictures();
      if (!loaded) return;
      const to = this.seenAt(event);
      const click = Math.hypot(event.clientX - drag.clientX, event.clientY - drag.clientY) <= CLICK_PX;
      const shown = loaded.crop ?? WHOLE;
      // (in pixels of the image: what is loaded is at its full size)
      const width = loaded.width / shown.w;
      const height = loaded.height / shown.h;
      this.cropFailed.set(false);
      this.crop.set(cropFromDrag(this.crop() ?? WHOLE, drag.from, to, width, height, click));
      this.selecting.set(false);
      return;
    }
    if (!this.picking()) return;
    const box = this.canvas().nativeElement.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return;
    const across = (value: number): number => Math.min(1, Math.max(0, value));
    this.picked.emit({ x: across((event.clientX - box.left) / box.width), y: across((event.clientY - box.top) / box.height) });
  }

  protected cancel(): void {
    this.comparing.set(false);
    this.dragging.set(undefined);
  }

  protected showWhole(): void {
    this.cropFailed.set(false);
    this.selecting.set(false);
    this.crop.set(undefined);
  }

  private async load(urls: readonly string[], key: string, crop: Crop | undefined, overtaken: AbortSignal): Promise<void> {
    try {
      const { width, height, pictures } = await this.pictureData(urls, overtaken, crop);
      if (overtaken.aborted) return;
      const source = this.read()(pictures);
      this.pictures.set({ width, height, source, crop, key });
      this.loaded.emit(source);
    } catch {
      if (overtaken.aborted) return;
      const loaded = untracked(this.pictures);
      if (crop && loaded?.key === key) {
        // the part could not be had: back to what is shown, and say so
        this.cropFailed.set(true);
        this.crop.set(loaded.crop);
      } else this.failed.set(true);
    }
  }
}

/** A drawing asked for: what to draw it with, and the size of the canvas. */
interface Wanted<T> {
  readonly draw: (source: T, target: ImageData, comparing: boolean) => void | Promise<void>;
  readonly comparing: boolean;
  readonly source: T;
  readonly width: number;
  readonly height: number;
}

interface Point {
  readonly x: number;
  readonly y: number;
}
