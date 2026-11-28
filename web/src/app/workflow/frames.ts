import { afterNextRender, ChangeDetectionStrategy, Component, computed, inject, Injector } from '@angular/core';
import { moveFrames, removeFrame, resizeFrame, setFrame } from '@fasterism/shared/workflow/edit';
import type { FrameId } from '@fasterism/shared/workflow/ids';
import { FRAME_COLOURS, frameProblem, MAX_FRAME_TITLE, type FrameBox, type FrameColour } from '@fasterism/shared/workflow/layout';
import { Canvas, type DrawnFrame } from './canvas';
import { CanvasLines, FRAME_HEAD, FRAME_PAD, FRAME_TITLE, FRAME_TITLE_GAP, rowGutter } from './canvas-lines';
import { CanvasPointer } from './canvas-pointer';
import { CanvasView } from './canvas-view';
import { Selection } from './selection';
import { WorkflowStore } from './workflow-store';

/** The grips of a selected frame, each named by the edges it moves. */
const GRIPS = ['n', 'e', 's', 'w', 'ne', 'se', 'sw', 'nw'] as const;

const ARROWS: Readonly<Record<string, { readonly dx: number; readonly dy: number }>> = {
  ArrowLeft: { dx: -1, dy: 0 },
  ArrowRight: { dx: 1, dy: 0 },
  ArrowUp: { dx: 0, dy: -1 },
  ArrowDown: { dx: 0, dy: 1 },
};

/**
 * The frames of the canvas (docs/canvas.md, "Frames"; docs/editor.md, "Frames"), drawn in the editor's grid:
 * each a shaded rectangle around its cells, under the lines and the steps, with its title above its first
 * step (drawn larger the further the canvas is zoomed out, so that it can still be read). The shade is not in the way of anything: the cells in it are cells like any other. The title is what
 * the frame is held by: a click selects it, a drag moves it with what is in it, a double click (or F2) lets
 * its name be typed. While it is the one thing selected it shows its colours to choose from, a × that removes
 * it (the steps stay), and grips on its edges and corners, which a drag puts on other lines of the grid.
 */
@Component({
  selector: 'app-frames',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './frames.scss',
  templateUrl: './frames.html',
  host: { '[class.passive]': 'pointer.dragging()', '[class.readonly]': 'store.readOnly()' },
})
export class Frames {
  protected readonly store = inject(WorkflowStore);
  private readonly canvas = inject(Canvas);
  private readonly lines = inject(CanvasLines);
  protected readonly selection = inject(Selection);
  protected readonly pointer = inject(CanvasPointer);
  private readonly injector = inject(Injector);
  private readonly view = inject(CanvasView);

  /**
   * How much larger than the rest of the canvas a title is drawn: none at actual size, and as much as the canvas
   * is zoomed out (up to three times), since it is from far out that the titles are what there is to read. It
   * grows upwards, over the frame's edge and not over its steps; above the first row there is the canvas's
   * margin for it (CANVAS_MARGIN).
   */
  protected readonly titleScale = computed(() => Math.min(3, Math.max(1, 1 / this.view.zoom())));

  protected readonly colours = FRAME_COLOURS;
  protected readonly grips = GRIPS;
  protected readonly maxTitle = MAX_FRAME_TITLE;
  /** How far in from the frame's first column its title starts: where its steps do. */
  protected readonly titleLeft = 24 + FRAME_PAD;
  protected readonly titleHeight = FRAME_TITLE;
  protected readonly frames = computed(() => [...this.canvas.frames().values()]);
  /** The frame that is all that is selected, if one is: the one that shows its colours and its grips. */
  protected readonly only = computed((): FrameId | undefined => {
    const [id, ...others] = this.selection.frames();
    const alone = others.length === 0 && this.selection.nodes().size === 0 && this.selection.edges().size === 0;
    return alone && !this.store.readOnly() ? id : undefined;
  });

  /** How far under the top of its first row a frame's title is: in the room above the steps of that row, under the lines that pass there. */
  protected titleTop(frame: DrawnFrame): number {
    // (reads the row heights too, so that it is asked again when they change)
    this.lines.frameEdges();
    return rowGutter(this.canvas.routing(), frame.top) + FRAME_HEAD - FRAME_TITLE - FRAME_TITLE_GAP;
  }

  protected columns(box: FrameBox): string {
    return `${box.left + 1} / ${box.right + 2}`;
  }

  protected rows(box: FrameBox): string {
    return `${box.top + 1} / ${box.bottom + 2}`;
  }

  protected name(frame: DrawnFrame): string {
    return frame.title === '' ? 'Frame' : frame.title;
  }

  /** Lets a frame's title be typed, in a box in its place. */
  protected rename(id: FrameId): void {
    if (this.store.readOnly()) return;
    this.selection.set([], [], [id]);
    this.selection.renaming.set(id);
  }

  /** The box a title is typed in is there: the focus goes to it, with what it holds selected. */
  protected typing(box: HTMLInputElement): void {
    afterNextRender(
      () => {
        box.focus();
        box.select();
      },
      { injector: this.injector },
    );
  }

  /** What was typed is the frame's title (`keep`), or is not; the focus goes back to the title. */
  protected named(id: FrameId, box: HTMLInputElement, keep: boolean): void {
    if (this.selection.renaming() !== id) return;
    this.selection.renaming.set(undefined);
    if (keep) this.store.apply(setFrame(id, { title: box.value }));
    this.focusTitle(id);
  }

  protected recolour(id: FrameId, colour: FrameColour): void {
    this.store.apply(setFrame(id, { colour }));
  }

  protected remove(id: FrameId): void {
    this.store.apply(removeFrame(id));
  }

  private focusTitle(id: FrameId): void {
    afterNextRender(() => document.querySelector<HTMLElement>(`app-frames .title[data-frame="${id}"]`)?.focus(), {
      injector: this.injector,
    });
  }

  /**
   * A key on a frame's title: Enter or Space selects the frame (with Shift, Ctrl or Cmd: adds it or takes it
   * out), F2 lets its name be typed, Alt with an arrow key moves it one cell (and with it everything else
   * that is selected, if it is), and Alt and Shift with an arrow
   * key moves its right or lower edge one cell.
   */
  protected key(frame: DrawnFrame, event: KeyboardEvent): void {
    if (this.store.readOnly()) return;
    const command = event.metaKey || event.ctrlKey;
    if ((event.key === 'Enter' || event.key === ' ') && !event.altKey) {
      event.preventDefault();
      if (event.shiftKey || command) this.selection.toggle({ frame: frame.id });
      else this.selection.set([], [], [frame.id]);
      return;
    }
    if (event.key === 'F2') {
      event.preventDefault();
      this.rename(frame.id);
      return;
    }
    const arrow = Object.hasOwn(ARROWS, event.key) ? ARROWS[event.key] : undefined;
    if (!arrow || !event.altKey || command) return;
    event.preventDefault();
    if (event.shiftKey) {
      const box = { left: frame.left, top: frame.top, right: frame.right + arrow.dx, bottom: frame.bottom + arrow.dy };
      if (box.right < box.left || box.bottom < box.top || frameProblem(this.canvas.layout(), box, frame.id) !== undefined) return;
      this.store.apply(resizeFrame(frame.id, box));
    } else {
      const to = { column: frame.left + arrow.dx, row: frame.top + arrow.dy };
      if (to.column < 0 || to.row < 0) return;
      // (as a drag: with everything that is selected, if this frame is; or else it alone, which is then what is selected)
      if (!this.selection.frames().has(frame.id)) this.selection.set([], [], [frame.id]);
      this.store.apply(moveFrames(this.selection.frames(), frame.id, to, this.selection.nodes()));
    }
    this.focusTitle(frame.id);
  }
}
