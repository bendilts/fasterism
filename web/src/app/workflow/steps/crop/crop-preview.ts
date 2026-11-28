import { Component, computed, ElementRef, input, output, signal, viewChild } from '@angular/core';
import { entry } from '../../lookup';
import { moved, span, type Box, type Size } from './crop';

/** A place on an image, in pixels of it from its upper left corner. */
interface Point {
  readonly x: number;
  readonly y: number;
}

/** What can be taken hold of: the kept part itself (to move it), and each of its sides and corners. */
const GRIPS = [
  { id: 'nw', label: 'Upper left corner' },
  { id: 'n', label: 'Top side' },
  { id: 'ne', label: 'Upper right corner' },
  { id: 'e', label: 'Right side' },
  { id: 'se', label: 'Lower right corner' },
  { id: 's', label: 'Bottom side' },
  { id: 'sw', label: 'Lower left corner' },
  { id: 'w', label: 'Left side' },
] as const;
type Grip = (typeof GRIPS)[number]['id'] | 'move';

const isGrip = (value: unknown): value is Grip => value === 'move' || GRIPS.some((grip) => grip.id === value);

/**
 * A drag: of the kept part as it is (`move`, from where the pointer went down), or of one or two of its sides.
 * A side that is dragged runs from the one opposite, which stays (`x`, `y`: where that is), to the pointer, so
 * dragging past the other side turns the box over instead of stopping; a drag that starts outside the kept
 * part draws a new one the same way, from where it started.
 */
type Drag =
  | { readonly kind: 'move'; readonly from: Point; readonly box: Box }
  | { readonly kind: 'sides'; readonly x: number | undefined; readonly y: number | undefined; readonly box: Box };

/** How far an arrow key moves what has the focus, in pixels of the image, and with Shift. */
const NUDGE = 1;
const NUDGE_FAR = 10;

/** A number of pixels as it is said: to a tenth, where it is not whole. */
const said = (value: number): string => String(Math.round(value * 10) / 10 || 0);

/**
 * The picture of an image with the part a crop keeps marked on it, to be changed there: what a crop step shows
 * beside itself while it is being worked on. What is cut away is darker; the kept part has a grip on every
 * side and corner, is moved by dragging inside it, and is drawn anew by dragging outside it. With the focus on
 * a grip or on the kept part, the arrow keys move it a pixel of the image at a time (ten with Shift).
 *
 * Everything is in pixels of the image itself (`size`), whatever size the picture is. A drag only says where
 * it is (`sketch`) until the pointer comes up (`commit`), or it is called off (`cancel`).
 */
@Component({
  selector: 'app-crop-preview',
  styles: `
    @use 'mixins' as *;

    :host {
      display: block;
    }
    .stage {
      position: relative;
      /* as wide as there is room, but no taller than a screen shows: a tall image is narrower instead */
      width: min(100%, calc(32rem * var(--aspect)));
      aspect-ratio: var(--aspect);
      margin: 0 auto;
      background: var(--picture);
      cursor: crosshair;
      touch-action: none;
      user-select: none;
    }
    /* only shown: nothing to take hold of */
    .stage.fixed {
      cursor: default;
      touch-action: auto;

      .kept {
        cursor: default;
      }
    }
    img {
      display: block;
      width: 100%;
      height: 100%;
    }
    /* what is cut away: the shadow of the kept part, as far as the picture goes */
    .shade {
      @include cover;
      overflow: hidden;
      pointer-events: none;
    }
    .shade div {
      position: absolute;
      box-shadow: 0 0 0 200rem var(--crop-shade);
    }
    .kept {
      position: absolute;
      box-sizing: border-box;
      outline: 1px solid var(--crop-frame);
      box-shadow: 0 0 0 2px var(--crop-frame-edge);
      cursor: move;

      &:focus-visible {
        outline: 2px solid var(--accent);
      }
    }
    /* thirds, while it is being dragged */
    .dragging .kept::before,
    .dragging .kept::after {
      @include cover;
      border: 0 solid var(--crop-frame);
      opacity: 0.45;
      content: '';
      pointer-events: none;
    }
    .dragging .kept::before {
      inset: 0 33.333%;
      border-width: 0 1px;
    }
    .dragging .kept::after {
      inset: 33.333% 0;
      border-width: 1px 0;
    }
    .grip {
      --reach: 1.25rem;
      position: absolute;
      box-sizing: border-box;
      width: var(--reach);
      height: var(--reach);
      margin: calc(var(--reach) / -2);
      padding: 0;
      border: 0;
      background: none;

      /* the mark is smaller than what can be hit */
      &::before {
        position: absolute;
        inset: calc(50% - 0.3rem);
        border: 1px solid var(--crop-frame-edge);
        border-radius: 2px;
        background: var(--crop-frame);
        content: '';
      }
      &:focus-visible {
        outline: none;
      }
      &:focus-visible::before {
        background: var(--accent);
      }
    }
    /* a corner: a square around it */
    .nw,
    .ne {
      top: 0;
    }
    .sw,
    .se {
      top: 100%;
    }
    .nw,
    .sw {
      left: 0;
    }
    .ne,
    .se {
      left: 100%;
    }
    .nw,
    .se {
      cursor: nwse-resize;
    }
    .ne,
    .sw {
      cursor: nesw-resize;
    }
    /* a side: taken hold of anywhere along it, between the corners */
    .n,
    .s {
      right: 0;
      left: 0;
      width: auto;
      margin-inline: calc(var(--reach) / 2);
      cursor: ns-resize;

      &::before {
        inset: calc(50% - 0.2rem) calc(50% - 0.6rem);
      }
    }
    .e,
    .w {
      top: 0;
      bottom: 0;
      height: auto;
      margin-block: calc(var(--reach) / 2);
      cursor: ew-resize;

      &::before {
        inset: calc(50% - 0.6rem) calc(50% - 0.2rem);
      }
    }
    .n {
      top: 0;
    }
    .s {
      top: 100%;
    }
    .w {
      left: 0;
    }
    .e {
      left: 100%;
    }
    p {
      margin: 0.4rem 0 0;
      opacity: 0.7;
    }
    .numbers {
      font-variant-numeric: tabular-nums;
      opacity: 1;
    }
  `,
  template: `
    <div
      #stage
      class="stage"
      data-drag="own"
      [class.dragging]="dragging()"
      [class.fixed]="fixed()"
      [style.--aspect]="size().width / size().height"
      (pointerdown)="onDown($event)"
      (pointermove)="onMove($event)"
      (pointerup)="onUp(true)"
      (pointercancel)="onUp(false)"
    >
      <img [src]="url()" alt="The image arriving at this step" draggable="false" (error)="failed.set(true)" />
      @if (box()) {
        <div class="shade"><div [style]="place()"></div></div>
        <div
          class="kept"
          data-grip="move"
          [attr.tabindex]="fixed() ? null : 0"
          [attr.role]="fixed() ? 'img' : 'group'"
          [attr.aria-label]="fixed() ? what() : what() + ': the arrow keys move it'"
          [style]="place()"
          (keydown)="onKey($event, 'move')"
        >
          @for (grip of fixed() ? [] : grips; track grip.id) {
            <button
              type="button"
              class="grip"
              [class]="grip.id"
              [attr.data-grip]="grip.id"
              [attr.aria-label]="grip.label + ': the arrow keys move it'"
              (keydown)="onKey($event, grip.id)"
            ></button>
          }
        </div>
      }
    </div>
    @if (failed()) {
      <p role="alert">The picture of the input could not be loaded.</p>
    }
    @if (captioned()) {
      <p class="numbers" role="status">{{ numbers() }}</p>
      @if (!fixed()) {
        <p>Drag a side or a corner, drag inside to move what is kept, or drag outside it to draw it anew.</p>
      }
    }
  `,
})
export class CropPreview {
  /** Where the picture of the image is. */
  readonly url = input.required<string>();
  /** How large the image itself is. */
  readonly size = input.required<Size>();
  /** What is kept, a drag in progress included. Undefined where nothing is marked yet: a drag anywhere then draws it. */
  readonly box = input.required<Box | undefined>();
  /** What the rectangle is, for assistive technology: another use of this picture than the crop step's says its own. */
  readonly what = input('The part that is kept');
  /** Whether the numbers and the instructions of a crop are said under the picture; a host that says its own turns them off. */
  readonly captioned = input(true);
  /**
   * The rectangle is only shown, as something a step chose itself (Auto crop's): it has no grips, takes no
   * focus and no drag, and the instructions are not said (`captioned` still says the numbers, unless off).
   */
  readonly fixed = input(false);

  /** Where a drag has what is kept, as it goes. */
  readonly sketch = output<Box>();
  /** The pointer came up, or a key moved something: what is kept is now this. */
  readonly commit = output<Box>();
  /** A drag was called off. */
  readonly cancel = output<void>();

  protected readonly grips = GRIPS;
  protected readonly failed = signal(false);
  protected readonly dragging = signal(false);

  private readonly stage = viewChild.required<ElementRef<HTMLElement>>('stage');
  private drag: Drag | undefined;
  /** Where the drag has the kept part, once it has moved. */
  private dragged: Box | undefined;

  /** The rectangle, or where there is none the whole image: what a drag that draws one starts from. */
  private current(): Box {
    const { width, height } = this.size();
    return this.box() ?? { left: 0, top: 0, right: width, bottom: height };
  }

  /** Where the kept part is on the picture. */
  protected readonly place = computed((): Record<string, string> => {
    const { width, height } = this.size();
    const box = this.current();
    const percent = (part: number, whole: number): string => `${(part / whole) * 100}%`;
    return {
      left: percent(box.left, width),
      top: percent(box.top, height),
      width: percent(box.right - box.left, width),
      height: percent(box.bottom - box.top, height),
    };
  });

  /** What is kept, in words. */
  protected readonly numbers = computed(() => {
    const { width, height } = this.size();
    const box = this.current();
    return `Keeps ${said(box.right - box.left)} × ${said(box.bottom - box.top)} px of ${width} × ${height}, from ${said(box.left)}, ${said(box.top)}.`;
  });

  /** Where the pointer is, in pixels of the image, and not outside it. */
  private at(event: PointerEvent): Point {
    const bounds = this.stage().nativeElement.getBoundingClientRect();
    const { width, height } = this.size();
    const along = (offset: number, shown: number, whole: number): number =>
      Math.min(whole, Math.max(0, Math.round((offset / (shown || 1)) * whole)));
    return { x: along(event.clientX - bounds.left, bounds.width, width), y: along(event.clientY - bounds.top, bounds.height, height) };
  }

  protected onDown(event: PointerEvent): void {
    if (event.button !== 0 || this.fixed()) return;
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-grip]') : null;
    const grip = target?.dataset['grip'];
    const at = this.at(event);
    const box = this.current();
    if (!isGrip(grip)) {
      // outside what is kept: a new one, from here
      this.drag = { kind: 'sides', x: at.x, y: at.y, box };
    } else if (grip === 'move') {
      this.drag = { kind: 'move', from: at, box };
    } else {
      this.drag = {
        kind: 'sides',
        x: grip.includes('w') ? box.right : grip.includes('e') ? box.left : undefined,
        y: grip.includes('n') ? box.bottom : grip.includes('s') ? box.top : undefined,
        box,
      };
    }
    this.dragged = undefined;
    this.dragging.set(true);
    // the drag goes on wherever the pointer gets to (not everywhere the tests run)
    this.stage().nativeElement.setPointerCapture?.(event.pointerId);
  }

  protected onMove(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag) return;
    const size = this.size();
    const at = this.at(event);
    let box: Box;
    if (drag.kind === 'move') {
      box = moved(drag.box, at.x - drag.from.x, at.y - drag.from.y, size);
    } else {
      const [left, right] = drag.x === undefined ? [drag.box.left, drag.box.right] : span(drag.x, at.x, size.width);
      const [top, bottom] = drag.y === undefined ? [drag.box.top, drag.box.bottom] : span(drag.y, at.y, size.height);
      box = { left, top, right, bottom };
    }
    this.dragged = box;
    this.sketch.emit(box);
  }

  /** The end of a drag: where it got to is what is kept, unless it was called off (`keep` false) or never moved. */
  protected onUp(keep: boolean): void {
    if (!this.drag) return;
    const dragged = this.dragged;
    this.drag = undefined;
    this.dragged = undefined;
    this.dragging.set(false);
    if (!keep || !dragged) this.cancel.emit();
    else this.commit.emit(dragged);
  }

  /** The arrow keys move what has the focus: the kept part, or the side or sides of a grip. */
  protected onKey(event: KeyboardEvent, grip: Grip): void {
    // (a key on a grip is not also one on the kept part around it)
    if (event.target !== event.currentTarget) return;
    const step = event.shiftKey ? NUDGE_FAR : NUDGE;
    const moves: Readonly<Record<string, readonly [number, number]>> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = entry(moves, event.key);
    if (!move) return;
    // not the page's business: there, the arrows scroll
    event.preventDefault();
    event.stopPropagation();
    const [dx, dy] = move;
    const size = this.size();
    const box = this.current();
    if (grip === 'move') return this.commit.emit(moved(box, dx, dy, size));
    const within = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
    this.commit.emit({
      left: grip.includes('w') ? within(box.left + dx, 0, box.right - 1) : box.left,
      right: grip.includes('e') ? within(box.right + dx, box.left + 1, size.width) : box.right,
      top: grip.includes('n') ? within(box.top + dy, 0, box.bottom - 1) : box.top,
      bottom: grip.includes('s') ? within(box.bottom + dy, box.top + 1, size.height) : box.bottom,
    });
  }
}
