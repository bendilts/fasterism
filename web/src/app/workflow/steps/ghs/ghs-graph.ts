import { Component, computed, effect, ElementRef, input, output, signal, untracked, viewChild } from '@angular/core';
import type { Transfer } from '@fasterism/shared/tool/ghs';
import type { Trace } from '../histogram/histogram-editor';
import {
  columns,
  curve,
  darkEnd,
  including,
  levelSaid,
  MAX_ZOOM,
  outline,
  panned,
  place,
  resultView,
  tallest,
  valueAt,
  WHOLE,
  withoutEnds,
  zoomedAbout,
  zoomOf,
  type View,
} from '../histogram/plot';

/** One marker on the axis: a level setting of the step, and the range it may be moved in as the others are now. */
export interface GraphMarker {
  readonly id: string;
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  /** How it is drawn: the symmetry point stands out, the others are as dark or as light as what they protect. */
  readonly kind: 'focus' | 'dark' | 'light';
}

/** A marker moved: which setting, and to what. */
export interface MarkerChange {
  readonly id: string;
  readonly value: number;
}

/** A marker as it is drawn: where it stands across what is seen, and whether it is out of sight. */
interface PlacedMarker extends GraphMarker {
  readonly at: number;
  readonly off: 'left' | 'right' | undefined;
  readonly text: string;
  readonly current: boolean;
}

/** How many columns a histogram is drawn in. */
const COLUMNS = 256;
/** How many pieces the curve is drawn in: more than the histogram control's, since a GHS curve bends sharply. */
const SAMPLES = 400;
/** How far the pointer may move on the histogram for the press to be a click (it sets the symmetry point) and not a pan. */
const CLICK_PX = 4;
/** How near a marker's handle the pointer must be to take hold of it as it is, in screen pixels. */
const GRAB_PX = 8;
/** How many steps of the arrow keys it is across what is seen. */
const KEY_STEPS = 200;
/** The dark-end zoom at which a newly shown histogram is enlarged by itself: a linear image's is unreadable whole. */
const AUTO_ZOOM = 8;

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
/** A level as it is said: as many decimals as a linear image needs. */
const said = (value: number): string => String(Number(value.toFixed(value !== 0 && Math.abs(value) < 0.01 ? 6 : 4)));

/** The running sums a drawing is scaled by, kept for as long as the histogram is. */
const bodies = new WeakMap<Float64Array, Float64Array>();
function body(sums: Float64Array): Float64Array {
  let found = bodies.get(sums);
  if (!found) bodies.set(sums, (found = withoutEnds(sums)));
  return found;
}

/**
 * The graph of a generalised hyperbolic stretch step: the histogram of the image arriving
 * with the curve the settings make drawn over it, the histogram of the result above it, and under it the axis
 * with a marker for each level setting (the symmetry point and the two ends of the linear parts, or the black
 * point of linstretch), dragged, moved with the arrow keys or set by number in the step's boxes.
 * A click on the histogram puts the symmetry point there; a drag on it, once enlarged, moves what is seen.
 *
 * The zoom is of the axis of the arriving histogram, about the marker used last: a linear image is all in its
 * first hundredth, and when the histogram first arrives it is enlarged to that by itself.
 *
 * A drag changes nothing for the step until the pointer comes up: while it goes on the step hears where the
 * marker is (`sketch`), and at its end where it was left (`changed`), once.
 */
@Component({
  selector: 'app-ghs-graph',
  styleUrl: './ghs-graph.scss',
  templateUrl: './ghs-graph.html',
})
export class GhsGraph {
  /** The curve as the settings are now, a drag included. */
  readonly transfer = input.required<Transfer>();
  readonly markers = input.required<readonly GraphMarker[]>();
  /** The histograms of what the curve is applied to; none if they are not to be had. */
  readonly arriving = input<readonly Trace[]>([]);
  /** The histograms of the result; none if they cannot be worked out. */
  readonly result = input<readonly Trace[]>([]);
  /** What is said in place of the arriving histogram while there is none. */
  readonly waiting = input('');
  /** What is said in place of the result's histogram while there is none. */
  readonly noResult = input('');
  /** The symmetry point can be set with a click on the histogram (not for the Linear type, which has none). */
  readonly clickable = input(true);

  readonly sketch = output<MarkerChange | undefined>();
  readonly changed = output<MarkerChange>();
  /** The value under a click on the arriving histogram. */
  readonly picked = output<number>();

  private readonly track = viewChild.required<ElementRef<HTMLElement>>('track');
  private readonly plot = viewChild.required<ElementRef<SVGSVGElement>>('plot');

  protected readonly maxZoom = MAX_ZOOM;
  protected readonly view = signal<View>(WHOLE);
  protected readonly logarithmic = signal(false);
  protected readonly active = signal<string | undefined>(undefined);
  protected readonly cursor = signal<number | undefined>(undefined);
  /** Where a drag has a marker just now. */
  private readonly draft = signal<MarkerChange | undefined>(undefined);
  private drag:
    | { readonly kind: 'marker'; readonly id: string; readonly offset: number; readonly start: number }
    | { readonly kind: 'plot'; readonly clientX: number; readonly from: View; moved: boolean }
    | undefined;
  /** The arriving histograms have been enlarged to their dark end once: after that the zoom is the user's. */
  private zoomedOnce = false;

  protected readonly zoom = computed(() => zoomOf(this.view()));

  constructor() {
    // a linear image's histogram is one column at the left edge of the whole axis: show where it is, once
    effect(() => {
      const traces = this.arriving();
      if (traces.length === 0 || this.zoomedOnce) return;
      this.zoomedOnce = true;
      const dark = darkEnd(traces.map((trace) => trace.sums));
      if (zoomOf(dark) >= AUTO_ZOOM) untracked(() => this.view.set(dark));
    });
  }

  /** The markers where they are now, a drag included, placed across what is seen. */
  protected readonly placed = computed((): readonly PlacedMarker[] => {
    const draft = this.draft();
    const view = this.view();
    const active = this.active();
    return this.markers().map((marker) => {
      const value = draft?.id === marker.id ? draft.value : marker.value;
      const across = place(view, value);
      return {
        ...marker,
        value,
        at: clamp(across, 0, 1),
        off: across < 0 ? 'left' : across > 1 ? 'right' : undefined,
        text: `${marker.label} ${said(value)}`,
        current: marker.id === (active ?? this.markers()[0]?.id),
      };
    });
  });

  /** The lines of the markers that are in sight, across the arriving histogram (its box is 100 wide). */
  protected readonly lines = computed(() =>
    this.placed()
      .filter((marker) => marker.off === undefined)
      .map((marker) => ({ id: marker.id, x: marker.at * 100, kind: marker.kind, current: marker.current })),
  );

  protected readonly arrivingPaths = computed(() => this.paths(this.arriving(), this.view()));
  /** What is seen of the result's axis: what is seen of the arriving one, and where the curve puts it (plot.ts `resultView`). */
  protected readonly resultSeen = computed(() => resultView(this.view(), this.transfer()));
  protected readonly resultPaths = computed(() => this.paths(this.result(), this.resultSeen()));
  protected readonly resultLabel = computed(() => {
    const { from, to } = this.resultSeen();
    return from <= 0 && to >= 1 ? 'Histogram of the result' : `Histogram of the result, from ${levelSaid(from)} to ${levelSaid(to)}`;
  });
  protected readonly curveLine = computed(() => curve(this.transfer(), this.view(), SAMPLES));
  /** The track is the axis: black at 0, white at 1, and what is seen of that. */
  protected readonly gradient = computed(() => {
    const { from, to } = this.view();
    const grey = (value: number): string => `rgb(${[value, value, value].map((part) => Math.round(clamp(part, 0, 1) * 255)).join(', ')})`;
    return `linear-gradient(to right, ${grey(from)}, ${grey(to)})`;
  });
  /** What is under the pointer: the level, and what the curve makes of it. */
  protected readonly readout = computed(() => {
    const at = this.cursor();
    return at === undefined ? undefined : `${said(at)} → ${said(this.transfer()(at))}`;
  });

  private paths(
    traces: readonly Trace[],
    view: View,
  ): readonly { readonly id: string; readonly color: string; readonly d: string; readonly faint: boolean }[] {
    const logarithmic = this.logarithmic();
    const peak =
      tallest(traces.map((trace) => columns(body(trace.sums), view, COLUMNS))) ||
      tallest(traces.map((trace) => columns(trace.sums, view, COLUMNS)));
    // (the faint ones first, behind; all to the same height, so that they can be compared)
    return [...traces.filter((trace) => trace.faint), ...traces.filter((trace) => !trace.faint)].map((trace) => ({
      id: trace.id,
      color: trace.color,
      d: outline(columns(trace.sums, view, COLUMNS), peak, logarithmic),
      faint: trace.faint === true,
    }));
  }

  // ---- The markers ----

  private markerOf(id: string): GraphMarker | undefined {
    return this.markers().find((marker) => marker.id === id);
  }

  private moved(id: string, to: number): MarkerChange | undefined {
    const marker = this.markerOf(id);
    return marker && { id, value: clamp(to, marker.min, marker.max) };
  }

  private valueUnder(event: PointerEvent, element: Element): number {
    const box = element.getBoundingClientRect();
    return valueAt(this.view(), (event.clientX - box.left) / (box.width || 1));
  }

  /** A press on the track takes hold of the nearest marker: on its handle it stays where it is, away from them it comes to the pointer. */
  protected grab(event: PointerEvent): void {
    if (event.button !== 0) return;
    const track = this.track().nativeElement;
    const box = track.getBoundingClientRect();
    const width = box.width || 1;
    const across = (event.clientX - box.left) / width;
    let nearest: PlacedMarker | undefined;
    for (const marker of this.placed()) {
      if (!nearest || Math.abs(marker.at - across) < Math.abs(nearest.at - across)) nearest = marker;
    }
    if (!nearest) return;
    const value = valueAt(this.view(), across);
    const held = nearest.off === undefined && Math.abs(nearest.at - across) * width <= GRAB_PX;
    this.active.set(nearest.id);
    this.drag = { kind: 'marker', id: nearest.id, offset: held ? nearest.value - value : 0, start: nearest.value };
    track.querySelector<HTMLElement>(`[data-marker="${nearest.id}"]`)?.focus();
    if (!held) this.sketched(this.moved(nearest.id, value));
    track.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  }

  protected onTrackMove(event: PointerEvent): void {
    const drag = this.drag;
    if (drag?.kind !== 'marker') return;
    this.sketched(this.moved(drag.id, this.valueUnder(event, this.track().nativeElement) + drag.offset));
  }

  /**
   * The end of a drag: what it did becomes one edit, unless it was called off or changed nothing. (Compared
   * with where the marker was when taken hold of: the markers given follow the drag, as the step sketches it.)
   */
  protected release(keep: boolean): void {
    const drag = this.drag;
    this.drag = undefined;
    const draft = this.draft();
    if (!draft) return;
    const start = drag?.kind === 'marker' && drag.id === draft.id ? drag.start : this.markerOf(draft.id)?.value;
    if (keep && draft.value !== start) this.changed.emit(draft);
    this.sketched(undefined);
  }

  private sketched(change: MarkerChange | undefined): void {
    this.draft.set(change);
    this.sketch.emit(change);
  }

  /** The arrows move a marker a two-hundredth of what is seen, ten times that with Shift or Page Up and Down; Home and End to its ends. */
  protected onKey(event: KeyboardEvent, id: string): void {
    const marker = this.markerOf(id);
    if (!marker) return;
    const { from, to } = this.view();
    const step = (to - from) / KEY_STEPS;
    const far = event.shiftKey ? 10 : 1;
    const targets: Readonly<Record<string, number>> = {
      ArrowLeft: marker.value - far * step,
      ArrowDown: marker.value - far * step,
      ArrowRight: marker.value + far * step,
      ArrowUp: marker.value + far * step,
      PageDown: marker.value - 10 * step,
      PageUp: marker.value + 10 * step,
      Home: marker.min,
      End: marker.max,
    };
    if (!Object.hasOwn(targets, event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const next = this.moved(id, targets[event.key] ?? marker.value);
    if (!next || next.value === marker.value) return;
    this.changed.emit(next);
    this.view.update((view) => including(view, next.value));
  }

  // ---- The view of the arriving histogram ----

  protected zoomBy(factor: number): void {
    const view = this.view();
    const marker = this.placed().find((each) => each.current);
    const about = marker && marker.value >= view.from && marker.value <= view.to ? marker.value : (view.from + view.to) / 2;
    this.view.set(zoomedAbout(view, factor, about));
  }

  protected pan(by: number): void {
    this.view.update((view) => panned(view, by));
  }

  protected toDarkEnd(): void {
    this.view.set(darkEnd(this.arriving().map((trace) => trace.sums)));
  }

  protected resetZoom(): void {
    this.view.set(WHOLE);
  }

  /** A press on the histogram: a click, if the pointer does not go far, or a pan of what is seen. */
  protected onPlotDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    this.drag = { kind: 'plot', clientX: event.clientX, from: this.view(), moved: false };
    this.plot().nativeElement.setPointerCapture?.(event.pointerId);
  }

  protected onPlotMove(event: PointerEvent): void {
    const plot = this.plot().nativeElement;
    this.cursor.set(clamp(this.valueUnder(event, plot), 0, 1));
    const drag = this.drag;
    if (drag?.kind !== 'plot') return;
    const distance = event.clientX - drag.clientX;
    if (Math.abs(distance) > CLICK_PX) drag.moved = true;
    if (!drag.moved || this.zoom() === 1) return;
    const width = plot.getBoundingClientRect().width || 1;
    this.view.set(panned(drag.from, -distance / width));
  }

  protected onPlotUp(event: PointerEvent): void {
    const drag = this.drag;
    this.drag = undefined;
    if (drag?.kind !== 'plot' || drag.moved || !this.clickable()) return;
    this.picked.emit(clamp(this.valueUnder(event, this.plot().nativeElement), 0, 1));
  }
}
