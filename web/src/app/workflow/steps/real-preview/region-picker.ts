import { Component, computed, ElementRef, input, output, signal, viewChild } from '@angular/core';
import type { ImageSize, PreviewBox } from '@fasterism/shared/tool/realpreview';
import { entry } from '../../lookup';
import { centredOn, drawnBox, movedBox } from './region';

/** The corners, which are what the rectangle is resized by. */
const CORNERS = [
  { id: 'nw', label: 'Upper left corner' },
  { id: 'ne', label: 'Upper right corner' },
  { id: 'se', label: 'Lower right corner' },
  { id: 'sw', label: 'Lower left corner' },
] as const;
type Corner = (typeof CORNERS)[number]['id'];
type Grip = Corner | 'move';

const isGrip = (value: unknown): value is Grip => value === 'move' || CORNERS.some((corner) => corner.id === value);

interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * A drag: of the rectangle as it is (`move`), or one that draws it from a point that stays (`from`: the corner
 * opposite the one taken hold of, or where a drag outside the rectangle began) to the pointer.
 */
type Drag =
  | { readonly kind: 'move'; readonly from: Point; readonly box: PreviewBox }
  | { readonly kind: 'draw'; readonly from: Point; readonly outside: boolean };

/** How far an arrow key moves the rectangle, in pixels of the image, and with Shift. */
const NUDGE = 16;
const NUDGE_FAR = 128;

/**
 * The picture of an image with the rectangle that is previewed marked on it, to be put elsewhere there: what a
 * step with a real preview shows of the image arriving at it. The rectangle is moved by dragging inside it,
 * resized by a corner, drawn anew by dragging outside it, and a click outside it puts its middle there. With
 * the focus on it the arrow keys move it (further with Shift); on a corner they move that corner.
 *
 * Everything is in pixels of the image itself (`size`), whatever size the picture is, and the rectangle is
 * always one that can be previewed (fittedBox). A drag only says where it is (`sketch`) until the pointer comes
 * up (`commit`), or it is called off (`cancel`).
 */
@Component({
  selector: 'app-region-picker',
  styles: `
    @use 'mixins' as *;

    :host {
      display: block;
    }
    .stage {
      position: relative;
      /* as wide as there is room, but no taller than a third of a screen: a tall image is narrower instead */
      width: min(100%, calc(15rem * var(--aspect)));
      aspect-ratio: var(--aspect);
      overflow: hidden;
      background: var(--picture);
      cursor: crosshair;
      touch-action: none;
      user-select: none;
    }
    img {
      display: block;
      width: 100%;
      height: 100%;
    }
    .box {
      position: absolute;
      box-sizing: border-box;
      outline: 1px solid var(--crop-frame);
      /* what is not previewed is a little darker: the shadow of the rectangle, as far as the picture goes */
      box-shadow:
        0 0 0 2px var(--crop-frame-edge),
        0 0 0 200rem translucent(var(--crop-shade), 60%);
      cursor: move;

      &:focus-visible {
        outline: 2px solid var(--accent);
      }
    }
    .grip {
      --reach: 1.1rem;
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
        inset: calc(50% - 0.25rem);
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
    p {
      margin: 0.3rem 0 0;
    }
  `,
  template: `
    <div
      #stage
      class="stage"
      data-drag="own"
      [style.--aspect]="size().width / size().height"
      (pointerdown)="onDown($event)"
      (pointermove)="onMove($event)"
      (pointerup)="onUp(true)"
      (pointercancel)="onUp(false)"
    >
      <img [src]="url()" alt="The image arriving at this step" draggable="false" (error)="failed.set(true)" />
      <div
        class="box"
        data-grip="move"
        tabindex="0"
        role="group"
        aria-label="The part that is previewed: the arrow keys move it"
        [style]="place()"
        (keydown)="onKey($event, 'move')"
      >
        @for (corner of corners; track corner.id) {
          <button
            type="button"
            class="grip"
            [class]="corner.id"
            [attr.data-grip]="corner.id"
            [attr.aria-label]="corner.label + ': the arrow keys move it'"
            (keydown)="onKey($event, corner.id)"
          ></button>
        }
      </div>
    </div>
    @if (failed()) {
      <p role="alert">The picture of the input could not be loaded.</p>
    }
  `,
})
export class RegionPicker {
  /** Where the picture of the image is. */
  readonly url = input.required<string>();
  /** How large the image itself is. */
  readonly size = input.required<ImageSize>();
  /** What is previewed, a drag in progress included. */
  readonly box = input.required<PreviewBox>();

  /** Where a drag has the rectangle, as it goes. */
  readonly sketch = output<PreviewBox>();
  /** The pointer came up, or a key moved something: the rectangle is now this. */
  readonly commit = output<PreviewBox>();
  /** A drag was called off. */
  readonly cancel = output<void>();

  protected readonly corners = CORNERS;
  protected readonly failed = signal(false);

  private readonly stage = viewChild.required<ElementRef<HTMLElement>>('stage');
  private drag: Drag | undefined;
  /** Where the drag has got to, once it has moved. */
  private dragged: PreviewBox | undefined;

  /** Where the rectangle is on the picture. */
  protected readonly place = computed(() => {
    const { width, height } = this.size();
    const box = this.box();
    const percent = (part: number, whole: number): string => `${(part / whole) * 100}%`;
    return {
      left: percent(box.left, width),
      top: percent(box.top, height),
      width: percent(box.right - box.left, width),
      height: percent(box.bottom - box.top, height),
    };
  });

  /** Where the pointer is, in pixels of the image (and not outside it). */
  private at(event: PointerEvent): Point {
    const bounds = this.stage().nativeElement.getBoundingClientRect();
    const { width, height } = this.size();
    const along = (offset: number, shown: number, whole: number): number =>
      Math.min(whole, Math.max(0, Math.round((offset / (shown || 1)) * whole)));
    return { x: along(event.clientX - bounds.left, bounds.width, width), y: along(event.clientY - bounds.top, bounds.height, height) };
  }

  /** The corner opposite to one. */
  private opposite(corner: Corner): Point {
    const box = this.box();
    return { x: corner.includes('w') ? box.right : box.left, y: corner.includes('n') ? box.bottom : box.top };
  }

  protected onDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-grip]') : null;
    const grip = target?.dataset['grip'];
    const at = this.at(event);
    if (!isGrip(grip)) this.drag = { kind: 'draw', from: at, outside: true };
    else if (grip === 'move') this.drag = { kind: 'move', from: at, box: this.box() };
    else this.drag = { kind: 'draw', from: this.opposite(grip), outside: false };
    this.dragged = undefined;
    // the drag goes on wherever the pointer gets to (not everywhere the tests run)
    this.stage().nativeElement.setPointerCapture?.(event.pointerId);
  }

  protected onMove(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag) return;
    const at = this.at(event);
    const size = this.size();
    this.dragged = drag.kind === 'move' ? movedBox(drag.box, at.x - drag.from.x, at.y - drag.from.y, size) : drawnBox(drag.from, at, size);
    this.sketch.emit(this.dragged);
  }

  /**
   * The end of a drag: where it got to is what is previewed, unless it was called off (`keep` false). A press
   * outside the rectangle that never moved is a click: the rectangle goes there.
   */
  protected onUp(keep: boolean): void {
    const drag = this.drag;
    if (!drag) return;
    const dragged = this.dragged;
    this.drag = undefined;
    this.dragged = undefined;
    if (keep && dragged) this.commit.emit(dragged);
    else if (keep && drag.kind === 'draw' && drag.outside) this.commit.emit(centredOn(this.box(), drag.from.x, drag.from.y, this.size()));
    else this.cancel.emit();
  }

  /** The arrow keys move what has the focus: the rectangle, or a corner of it. */
  protected onKey(event: KeyboardEvent, grip: Grip): void {
    // (a key on a corner is not also one on the rectangle around it)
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
    const box = this.box();
    if (grip === 'move') return this.commit.emit(movedBox(box, dx, dy, size));
    const corner = { x: grip.includes('w') ? box.left : box.right, y: grip.includes('n') ? box.top : box.bottom };
    this.commit.emit(drawnBox(this.opposite(grip), { x: corner.x + dx, y: corner.y + dy }, size));
  }
}
