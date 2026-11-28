import { DestroyRef, Directive, ElementRef, inject, input, output, signal } from '@angular/core';

/** How far the pointer may move between pressing and letting go for it to be a click and not a drag. */
const CLICK_SLOP = 4;
/** The closest a pinch goes: pixels of the page across one pixel of the picture. */
export const MAX_SCALE = 8;

/** A size, or a place, on the page. */
interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * A picture that the gestures of the canvas zoom and move, in a dialog: the element this is on is the frame the
 * picture is seen in, and the element it is given (the "sheet") is what holds the picture, one `<img>` or
 * several of the same thing laid over each other (a quick one and a sharper one).
 *
 *     <div class="picture" [appPanZoom]="sheet" #view="panZoom" (clicked)="...">
 *       <div #sheet class="sheet"><img ... /></div>
 *     </div>
 *
 * A pinch on a trackpad (or the wheel with Ctrl or Cmd) zooms the picture about the pointer, from fitted to the
 * frame up to MAX_SCALE pixels of the page to one of the sharpest picture on the sheet; two fingers (or the
 * wheel), or a drag, move a picture that is larger than the frame. The wheel over the frame is never the
 * browser's: neither the page nor anything behind the dialog zooms or scrolls (CanvasView leaves a pinch over
 * a dialog alone). A press let go where it began is a click, which the owner is told of (`clicked`).
 *
 * Zoomed, the sheet has a size of its own, in pixels of the page, and the frame scrolls it (the class `zoomed`
 * on the frame: the `pan-zoom` mixin has the styles); fitted, it is as the owner's styles make it. All of it
 * is done on the elements at once, not by a render: a wheel sends many events within one frame, each of which
 * goes on from where the last one left the page. And the zoom is the sheet's, not a picture's: another picture
 * put on the sheet (the next frame of a set, the same one sharper) is seen at the same place and size, unless
 * the owner asks for it fitted (`fit`).
 */
@Directive({
  selector: '[appPanZoom]',
  exportAs: 'panZoom',
  host: {
    '[class.dragging]': 'dragging()',
    '(wheel)': 'wheel($event)',
    '(pointerdown)': 'press($event)',
    '(pointermove)': 'drag($event)',
    '(pointerup)': 'release($event)',
    '(pointercancel)': 'cancel()',
  },
})
export class PanZoom {
  /** The element that holds the picture, in the frame. */
  readonly sheet = input.required<HTMLElement>({ alias: 'appPanZoom' });
  /** A click on the frame (not the end of a drag): where on the page. */
  readonly clicked = output<{ readonly x: number; readonly y: number }>();

  private readonly frame = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  readonly #zoomed = signal(false);
  /** The picture is larger than fitted to the frame. */
  readonly zoomed = this.#zoomed.asReadonly();
  protected readonly dragging = signal(false);
  /** The sheet that has a size from here, and that size: undefined while the picture is fitted. */
  private shown: { readonly sheet: HTMLElement; readonly width: number; readonly height: number } | undefined;
  /** Where the pointer was pressed, and where the picture was scrolled to then. */
  private pressed: { readonly id: number; readonly x: number; readonly y: number; readonly left: number; readonly top: number } | undefined;

  constructor() {
    // a picture of another shape has arrived on the sheet (`load` does not bubble: caught on its way down)
    const onLoad = () => this.reshape();
    this.frame.addEventListener('load', onLoad, true);
    inject(DestroyRef).onDestroy(() => this.frame.removeEventListener('load', onLoad, true));
  }

  /** Fits the picture to the frame again. */
  fit(): void {
    if (!this.shown) return;
    this.shown.sheet.style.width = '';
    this.shown.sheet.style.height = '';
    this.shown = undefined;
    this.frame.classList.remove('zoomed');
    this.#zoomed.set(false);
  }

  /**
   * Shows the picture with `scale` pixels of the page to one of its own (of the sharpest on the sheet), the
   * place of it at (x, y) on the page left where it is.
   */
  zoomTo(scale: number, x: number, y: number): void {
    this.zoomAt((_now, _fit, sharpest) => sharpest * scale, x, y);
  }

  /** The pictures on the sheet that have arrived: the shape of the first, and how wide the sharpest is. */
  private pictures(): { readonly shape: Size; readonly sharpest: number } | undefined {
    const sheet = this.sheet();
    const images = (sheet instanceof HTMLImageElement ? [sheet] : [...sheet.querySelectorAll('img')]).filter(
      (image) => image.naturalWidth > 0 && image.naturalHeight > 0,
    );
    const [first] = images;
    if (!first) return undefined;
    return {
      shape: { width: first.naturalWidth, height: first.naturalHeight },
      sharpest: Math.max(...images.map((image) => image.naturalWidth)),
    };
  }

  /**
   * Draws the picture as wide as `to` says (from how wide it is now, how wide fitted to the frame, and how
   * wide its sharpest picture is; no wider than fitted: fitted), with the place of it at (x, y) left where it is.
   */
  private zoomAt(to: (now: number, fit: number, sharpest: number) => number, x: number, y: number): void {
    const pictures = this.pictures();
    if (!pictures) return;
    const { shape, sharpest } = pictures;
    const sheet = this.sheet();
    const box = this.frame.getBoundingClientRect();
    const fit = shape.width * Math.min(box.width / shape.width, box.height / shape.height);
    // where the picture is on the page now (fitted: in the middle of the frame), and which part of it is at (x, y)
    const fitted = { left: box.left + (box.width - fit) / 2, top: box.top + (box.height - (fit * shape.height) / shape.width) / 2 };
    const at = this.shown ? sheet.getBoundingClientRect() : { ...fitted, width: fit, height: (fit * shape.height) / shape.width };
    const fx = at.width > 0 ? Math.min(1, Math.max(0, (x - at.left) / at.width)) : 0.5;
    const fy = at.height > 0 ? Math.min(1, Math.max(0, (y - at.top) / at.height)) : 0.5;
    const width = to(this.shown?.width ?? fit, fit, sharpest);
    if (this.shown?.sheet !== sheet) this.fit();
    this.shown = { sheet, width, height: (width * shape.height) / shape.width };
    sheet.style.width = `${this.shown.width}px`;
    sheet.style.height = `${this.shown.height}px`;
    this.frame.classList.add('zoomed');
    this.#zoomed.set(true);
    // (a picture smaller than the frame is centred in it, and does not scroll: the browser keeps scroll within bounds)
    const now = sheet.getBoundingClientRect();
    this.frame.scrollLeft += now.left + fx * now.width - x;
    this.frame.scrollTop += now.top + fy * now.height - y;
  }

  /** Zoomed, the sheet keeps its width and takes the shape of the picture now on it. */
  private reshape(): void {
    const shape = this.pictures()?.shape;
    if (!this.shown || !shape) return;
    const height = (this.shown.width * shape.height) / shape.width;
    if (Math.abs(height - this.shown.height) < 0.5) return;
    this.shown = { ...this.shown, height };
    this.shown.sheet.style.height = `${height}px`;
  }

  /**
   * The wheel, or two fingers on a trackpad, over the frame: with Ctrl or Cmd (which is what a pinch is) it
   * zooms the picture about the pointer, otherwise it moves a picture that is larger than the frame.
   */
  protected wheel(event: WheelEvent): void {
    event.preventDefault();
    // lines (a mouse wheel in some browsers) are bigger steps than pixels
    const pixels = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : 16;
    if (!(event.ctrlKey || event.metaKey)) {
      this.frame.scrollLeft += event.deltaX * pixels;
      this.frame.scrollTop += event.deltaY * pixels;
      return;
    }
    const factor = Math.exp((-event.deltaY * pixels) / 100);
    let fitted = false;
    this.zoomAt(
      (now, fit, sharpest) => {
        const width = Math.min(Math.max(MAX_SCALE * sharpest, fit), now * factor);
        // no further out than fitted to the frame, which is what the picture then is again
        fitted = width <= fit;
        return width;
      },
      event.clientX,
      event.clientY,
    );
    if (fitted) this.fit();
  }

  protected press(event: PointerEvent): void {
    if (event.button !== 0) return;
    this.pressed = { id: event.pointerId, x: event.clientX, y: event.clientY, left: this.frame.scrollLeft, top: this.frame.scrollTop };
    if (!this.shown) return;
    // dragged about from here: not a selection, nor a picture dragged off the page
    this.frame.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  }

  protected drag(event: PointerEvent): void {
    const pressed = this.pressed;
    if (!pressed || pressed.id !== event.pointerId || !this.shown) return;
    const dx = event.clientX - pressed.x;
    const dy = event.clientY - pressed.y;
    if (!this.dragging() && Math.hypot(dx, dy) < CLICK_SLOP) return;
    this.dragging.set(true);
    this.frame.scrollLeft = pressed.left - dx;
    this.frame.scrollTop = pressed.top - dy;
  }

  protected release(event: PointerEvent): void {
    const pressed = this.pressed;
    if (!pressed || pressed.id !== event.pointerId) return;
    const dragged = this.dragging();
    this.cancel();
    if (dragged || Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) >= CLICK_SLOP) return;
    this.clicked.emit({ x: event.clientX, y: event.clientY });
  }

  protected cancel(): void {
    this.pressed = undefined;
    this.dragging.set(false);
  }
}
