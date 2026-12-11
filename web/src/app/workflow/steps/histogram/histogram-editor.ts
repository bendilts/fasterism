import { Component, computed, ElementRef, input, output, signal, viewChild, type Signal } from '@angular/core';
import {
  midtonesPosition,
  mtfTransfer,
  sameLevels,
  withHigh,
  withLow,
  withMidAt,
  type Clipped,
  type MtfLevels,
} from '@fasterism/shared/tool/mtf';
import {
  columns,
  counted,
  curve,
  darkEnd,
  including,
  levelSaid,
  MAX_ZOOM,
  outline,
  panned,
  percentage,
  place,
  resultView,
  tallest,
  valueAt,
  WHOLE,
  withoutEnds,
  zoomedAbout,
  zoomOf,
  type View,
} from './plot';

/** One histogram of a drawing: a channel of the image arriving, or of the result. */
export interface Trace {
  readonly id: string;
  /** What it is called where the drawing is described. */
  readonly name: string;
  readonly color: string;
  /** The histogram as its running sums (`cumulative`). */
  readonly sums: Float64Array;
  /** Drawn faintly, as an outline behind the others: a channel shown only to compare with (where the graph draws it so). */
  readonly faint?: boolean;
}

type MarkerId = 'shadows' | 'midtones' | 'highlights';

interface Marker {
  readonly id: MarkerId;
  readonly label: string;
  /** Where its handle stands across the track, from 0 to 1: at an edge if the marker itself is out of sight. */
  readonly at: number;
  /** The marker is out of sight on that side. */
  readonly off: 'left' | 'right' | undefined;
  /** What it stands for, as a slider: the clipping point, or the midtones balance. */
  readonly value: number;
  readonly text: string;
}

/** How many columns a histogram is drawn in. */
const COLUMNS = 256;
/** How many pieces the transfer curve is drawn in. */
const SAMPLES = 128;
/** How near a marker's handle the pointer must be to take hold of it as it is, in screen pixels: further off, the nearest marker comes to the pointer. */
const GRAB_PX = 8;
/** How many steps of the arrow keys it is across what is seen. */
const KEY_STEPS = 200;

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** The running sums a drawing is scaled by, kept for as long as the histogram is. */
const bodies = new WeakMap<Float64Array, Float64Array>();
function body(sums: Float64Array): Float64Array {
  let found = bodies.get(sums);
  if (!found) bodies.set(sums, (found = withoutEnds(sums)));
  return found;
}

/**
 * The histogram control for Siril's mtf (the three numbers of the Histogram transformation step): the
 * histogram of the image arriving with the transfer curve over it, the histogram of the result above it, and
 * under it the track with the three markers, shadows, midtones and highlights, which are dragged, moved with the arrow keys (each is a slider) or set by number in the
 * step's own boxes. The zoom is of the axis of the arriving histogram: on a linear image everything is in the
 * first hundredth of it, and no marker can be placed without enlarging that. The result is always shown whole.
 *
 * A drag changes nothing for the step until the pointer comes up: while it goes on the step hears where the
 * levels are (`sketch`), to show what it would do, and at its end the levels it left (`changed`), once.
 *
 * What the step puts inside the element stands in the row of the zoom, after it.
 */
@Component({
  selector: 'app-histogram-editor',
  styleUrl: './histogram-editor.scss',
  templateUrl: './histogram-editor.html',
})
export class HistogramEditor {
  /**
   * The transformation as the workflow has it: the signal itself, not what it held when the page was last
   * rendered, since a change made here builds on the row as it is.
   */
  readonly saved = input.required<Signal<MtfLevels>>();
  /** The histograms of the image arriving at the transformation, one for each channel it works on; none if they are not to be had. */
  readonly arriving = input<readonly Trace[]>([]);
  /** The histograms of what it makes of them. */
  readonly result = input<readonly Trace[]>([]);
  /** What is said in the place of the arriving histogram while there is none. */
  readonly waiting = input('');
  /** The pixels the clipping points clip, if the arriving histograms are there to count them in. */
  readonly clipped = input<Clipped>();
  /** The markers show a transformation that cannot be changed here. */
  readonly locked = input(false);

  /** Where a drag has the row just now; undefined when it is over. */
  readonly sketch = output<MtfLevels | undefined>();
  /** The row after a change that is to be kept: one edit. */
  readonly changed = output<MtfLevels>();

  private readonly track = viewChild.required<ElementRef<HTMLElement>>('track');
  private readonly plot = viewChild.required<ElementRef<SVGSVGElement>>('plot');

  protected readonly maxZoom = MAX_ZOOM;

  /** How the control is looked at and used: none of this is part of the workflow. */
  protected readonly view = signal<View>(WHOLE);
  protected readonly logarithmic = signal(false);
  /** The marker used last: the one the zoom keeps in place. */
  protected readonly active = signal<MarkerId>('shadows');
  /** The value under the pointer on the arriving histogram. */
  protected readonly cursor = signal<number | undefined>(undefined);
  /** The row while a marker is being dragged. */
  private readonly draft = signal<MtfLevels | undefined>(undefined);
  private drag:
    | { readonly kind: 'marker'; readonly id: MarkerId; readonly offset: number }
    | { readonly kind: 'pan'; readonly clientX: number; readonly from: View }
    | undefined;

  /** The row as it is now, a drag in progress included. */
  readonly row = computed(() => this.draft() ?? this.saved()());
  protected readonly zoom = computed(() => zoomOf(this.view()));

  /** Where each marker stands on the axis of the arriving histogram. */
  private readonly positions = computed((): Readonly<Record<MarkerId, number>> => {
    const row = this.row();
    return { shadows: Math.min(row.low, row.high), midtones: midtonesPosition(row), highlights: Math.max(row.low, row.high) };
  });

  protected readonly markers = computed((): readonly Marker[] => {
    const row = this.row();
    const positions = this.positions();
    const view = this.view();
    const marker = (id: MarkerId, label: string, value: number): Marker => {
      const across = place(view, positions[id]);
      return {
        id,
        label,
        at: clamp(across, 0, 1),
        off: across < 0 ? 'left' : across > 1 ? 'right' : undefined,
        value,
        text: `${label} ${value}`,
      };
    };
    return [
      marker('shadows', 'Shadows', positions.shadows),
      marker('midtones', 'Midtones', row.mid),
      marker('highlights', 'Highlights', positions.highlights),
    ];
  });

  /** The lines of the markers that are in sight, across the arriving histogram (its box is 100 wide). */
  protected readonly lines = computed(() =>
    this.markers()
      .filter((marker) => marker.off === undefined)
      .map((marker) => ({ id: marker.id, x: marker.at * 100 })),
  );

  protected readonly arrivingPaths = computed(() => this.paths(this.arriving(), this.view()));
  /** What is seen of the result's axis: what is seen of the arriving one, and where the curve puts it (plot.ts `resultView`). */
  protected readonly resultSeen = computed(() => resultView(this.view(), mtfTransfer(this.row())));
  protected readonly resultPaths = computed(() => this.paths(this.result(), this.resultSeen()));
  protected readonly resultLabel = computed(() => {
    const { from, to } = this.resultSeen();
    return from <= 0 && to >= 1 ? 'Histogram of the result' : `Histogram of the result, from ${levelSaid(from)} to ${levelSaid(to)}`;
  });
  /** The transfer curve over the part of the axis that is seen. */
  protected readonly transferLine = computed(() => curve(mtfTransfer(this.row()), this.view(), SAMPLES));
  /** The track is the axis: black at 0, white at 1, and what is seen of that. */
  protected readonly gradient = computed(() => {
    const { from, to } = this.view();
    const grey = (value: number): string => `rgb(${[value, value, value].map((part) => Math.round(part * 255)).join(', ')})`;
    return `linear-gradient(to right, ${grey(from)}, ${grey(to)})`;
  });

  /** What the clipping points cost, in words. */
  protected readonly clipping = computed(() => {
    const clipped = this.clipped();
    if (!clipped || clipped.total <= 0) return undefined;
    const said = (pixels: number): string => `${counted(pixels)} (${percentage(pixels, clipped.total)})`;
    const what = this.arriving().length > 1 ? 'values of the three channels' : 'pixels';
    return { shadows: said(clipped.shadows), highlights: said(clipped.highlights), what, any: clipped.highlights > 0 };
  });

  private paths(traces: readonly Trace[], view: View): readonly { readonly id: string; readonly color: string; readonly d: string }[] {
    const logarithmic = this.logarithmic();
    // scaled by what is between the two ends of the axis; by all of it only if there is nothing else
    const peak =
      tallest(traces.map((trace) => columns(body(trace.sums), view, COLUMNS))) ||
      tallest(traces.map((trace) => columns(trace.sums, view, COLUMNS)));
    return traces.map((trace) => ({
      id: trace.id,
      color: trace.color,
      d: outline(columns(trace.sums, view, COLUMNS), peak, logarithmic),
    }));
  }

  // ---- The markers ----

  /** The row with one marker moved to a place on the axis. */
  private moved(row: MtfLevels, id: MarkerId, to: number): MtfLevels {
    if (id === 'shadows') return withLow(row, to);
    if (id === 'highlights') return withHigh(row, to);
    return withMidAt(row, to);
  }

  /** The value under the pointer on an element as wide as the axis that is seen. */
  private valueUnder(event: PointerEvent, element: Element): number {
    const box = element.getBoundingClientRect();
    return valueAt(this.view(), (event.clientX - box.left) / (box.width || 1));
  }

  /**
   * A press on the track takes hold of the marker nearest to it. On its handle, the marker is held where it
   * was pressed (a click moves nothing); away from every handle, it comes to the pointer.
   */
  protected grab(event: PointerEvent): void {
    if (event.button !== 0 || this.locked()) return;
    const track = this.track().nativeElement;
    const box = track.getBoundingClientRect();
    const width = box.width || 1;
    const across = (event.clientX - box.left) / width;
    const markers = this.markers();
    // the nearest handle; of several at one place, the last if the pointer is to their right (it can only go that way)
    let nearest = markers[0];
    for (const marker of markers) {
      if (!nearest) break;
      const distance = Math.abs(marker.at - across);
      const best = Math.abs(nearest.at - across);
      if (distance < best || (distance === best && across > marker.at)) nearest = marker;
    }
    if (!nearest) return;
    const id = nearest.id;
    const value = valueAt(this.view(), across);
    const held = nearest.off === undefined && Math.abs(nearest.at - across) * width <= GRAB_PX;
    this.active.set(id);
    this.drag = { kind: 'marker', id, offset: held ? this.positions()[id] - value : 0 };
    track.querySelector<HTMLElement>(`[data-marker="${id}"]`)?.focus();
    if (!held) this.sketched(this.moved(this.saved()(), id, value));
    // the drag goes on wherever the pointer gets to (not everywhere the tests run)
    track.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  }

  protected onTrackMove(event: PointerEvent): void {
    const drag = this.drag;
    if (drag?.kind !== 'marker') return;
    this.sketched(this.moved(this.saved()(), drag.id, this.valueUnder(event, this.track().nativeElement) + drag.offset));
  }

  /** The end of a drag: what it made of the row becomes one edit, unless it was called off (`keep` false) or changed nothing. */
  protected release(keep: boolean): void {
    this.drag = undefined;
    const draft = this.draft();
    if (!draft) return;
    if (keep && !sameLevels(draft, this.saved()())) this.changed.emit(draft);
    this.sketched(undefined);
  }

  private sketched(row: MtfLevels | undefined): void {
    this.draft.set(row);
    this.sketch.emit(row);
  }

  /**
   * The keys of a marker: the arrows move it a two-hundredth of what is seen (so a zoom makes them finer), ten
   * times as far with Shift or with Page Up and Page Down; Home and End take it as far as it goes. Each press
   * is one edit.
   */
  protected onKey(event: KeyboardEvent, id: MarkerId): void {
    const { from, to } = this.view();
    const step = (to - from) / KEY_STEPS;
    const position = this.positions()[id];
    const targets: Readonly<Record<string, number>> = {
      ArrowLeft: position - (event.shiftKey ? 10 : 1) * step,
      ArrowDown: position - (event.shiftKey ? 10 : 1) * step,
      ArrowRight: position + (event.shiftKey ? 10 : 1) * step,
      ArrowUp: position + (event.shiftKey ? 10 : 1) * step,
      PageDown: position - 10 * step,
      PageUp: position + 10 * step,
      Home: 0,
      End: 1,
    };
    if (!Object.hasOwn(targets, event.key)) return;
    // not the editor's business: there the arrows go from step to step
    event.preventDefault();
    event.stopPropagation();
    if (this.locked()) return;
    const row = this.saved()();
    const next = this.moved(row, id, targets[event.key] ?? position);
    if (sameLevels(next, row)) return;
    this.changed.emit(next);
    // the marker stays in sight
    const at = id === 'shadows' ? next.low : id === 'highlights' ? next.high : midtonesPosition(next);
    this.view.update((view) => including(view, at));
  }

  // ---- The view of the arriving histogram ----

  /** Enlarges or reduces the axis about the marker used last, if it is in sight, or else about the middle. */
  protected zoomBy(factor: number): void {
    const view = this.view();
    const marker = this.positions()[this.active()];
    const about = marker >= view.from && marker <= view.to ? marker : (view.from + view.to) / 2;
    this.view.set(zoomedAbout(view, factor, about));
  }

  protected pan(by: number): void {
    this.view.update((view) => panned(view, by));
  }

  /** The zoom in which a linear image shows: see `darkEnd`. */
  protected toDarkEnd(): void {
    this.view.set(darkEnd(this.arriving().map((trace) => trace.sums)));
  }

  protected resetZoom(): void {
    this.view.set(WHOLE);
  }

  /** A drag on the arriving histogram moves the part of the axis that is seen. */
  protected onPlotDown(event: PointerEvent): void {
    if (event.button !== 0 || this.zoom() === 1) return;
    this.drag = { kind: 'pan', clientX: event.clientX, from: this.view() };
    this.plot().nativeElement.setPointerCapture?.(event.pointerId);
  }

  protected onPlotMove(event: PointerEvent): void {
    const plot = this.plot().nativeElement;
    this.cursor.set(clamp(this.valueUnder(event, plot), 0, 1));
    const drag = this.drag;
    if (drag?.kind !== 'pan') return;
    const width = plot.getBoundingClientRect().width || 1;
    this.view.set(panned(drag.from, -(event.clientX - drag.clientX) / width));
  }

  protected onPlotUp(): void {
    if (this.drag?.kind === 'pan') this.drag = undefined;
  }
}
