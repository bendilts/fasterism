import { Component, computed, ElementRef, signal, viewChild } from '@angular/core';
import {
  addPoint,
  CURVE_INTERPOLATIONS,
  curveOf,
  curvesSettingsOf,
  identityPoints,
  isCurveInterpolation,
  isIdentityCurve,
  movePoint,
  pointNear,
  removePoint,
  type CurvePoint,
  type CurvesSettings,
} from '@fasterism/shared/tool/curves';
import { maskInverted } from '@fasterism/shared/tool/mask';
import { setParams } from '@fasterism/shared/workflow/edit';
import { entry } from '../../lookup';
import { Field } from '../../field';
import { HoistRow } from '../../hoist-row';
import { CURVES } from '@fasterism/shared/tool/custom';
import { PreviewedStep } from '../../previewed-step';
import { columns, curve, outline, percentage, place, tallest, valueAt, WHOLE, withoutEnds, type View } from '../histogram/plot';
import { LiveFollow } from '../live-follow';
import { valueOf } from '../picture-values';
import { CurvesPreview } from './curves-preview';

/** The input of the step whose image the curve is applied to, and that of its mask. */
const IMAGE_INPUT = 'in_image';
const MASK_INPUT = 'in_mask';

/** The zoom of the graph, along the x axis, as Siril's dialog has it. */
const ZOOM = { min: 1, max: 100 } as const;
/** How many columns the histogram is drawn in, and how many pieces the curve. */
const COLUMNS = 200;
const SAMPLES = 400;
/** How near a point the pointer must be to take hold of it, in screen pixels. */
const GRAB_PX = 7;
/** The side of a point's square, in the graph's own units (it is 100 wide). */
const POINT_SIZE = 2.6;

/** The channels the curve may be applied to: their settings, and how each is drawn (tokens of _tokens.scss). */
const CHANNELS = [
  { id: 'red', label: 'R', name: 'Red', color: 'var(--channel-red)' },
  { id: 'green', label: 'G', name: 'Green', color: 'var(--channel-green)' },
  { id: 'blue', label: 'B', name: 'Blue', color: 'var(--channel-blue)' },
] as const;
type ChannelId = (typeof CHANNELS)[number]['id'];

/** The settings as a new step has them: what Reset goes back to. */
const DEFAULTS = { points: identityPoints(), interpolation: 'spline', red: true, green: true, blue: true } as const;

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** A histogram as the running sums of its levels (plot.ts draws from those). */
function runningSums(bins: Uint32Array): Float64Array {
  const sums = new Float64Array(bins.length + 1);
  for (let level = 0; level < bins.length; level++) sums[level + 1] = (sums[level] ?? 0) + (bins[level] ?? 0);
  return sums;
}

/**
 * The Curves step (shared/src/tool/curves.ts: Siril's Curves dialog, run as Siril's pm), with the controls of
 * Siril's dialog: one curve over the histogram of the image arriving, its zoom (1 to 100) and "Logarithmic
 * scale", the grid; which of red, green and blue the curve is applied to; the interpolation, cubic spline or
 * linear; the point chosen by its ID (previous, next) and set by its X and Y; how much the curve clips at
 * the shadows and at the highlights; Preview and Reset.
 *
 * A press on the graph takes hold of the point near it, or adds one there; a drag moves it, and changes
 * nothing in the workflow until the pointer comes up, when it is one edit. A right click on a point, Delete,
 * or the remove button takes the chosen point out (a curve keeps two at least); the arrow keys move it.
 *
 * Once the control has been used, and until its step is no longer selected or has been generated, a large
 * picture beside the step shows the curve applied to the image arriving at it (CurvesPreview), following a
 * drag as it happens; with Preview off, the image as it arrives. (When the preview is open is
 * PreviewedStep's business.)
 */
@Component({
  selector: 'app-curves-step',
  imports: [CurvesPreview, Field, HoistRow, LiveFollow],
  styleUrl: './curves-step.scss',
  templateUrl: './curves-step.html',
})
export class CurvesStep extends PreviewedStep {
  static override readonly whole = true;

  /** What arrives may be worked out live from steps before that are not generated (PreviewedStep.followsLive). */
  protected override readonly followsLive = true;

  /** The settings as they are now, a drag of the points included: what a step after this one is drawn with (PreviewedStep.liveSettings). */
  protected override liveSettings(): Readonly<Record<string, unknown>> {
    const draft = this.draft();
    return draft ? { ...this.params(), points: draft } : this.params();
  }

  private readonly graph = viewChild.required<ElementRef<SVGSVGElement>>('graph');

  protected readonly channels = CHANNELS;
  protected readonly interpolations = CURVE_INTERPOLATIONS;
  protected readonly starsField = CURVES.fields.starsLuminance;
  protected readonly pointSize = POINT_SIZE;
  protected readonly zoomRange = ZOOM;

  // ---- How the control is looked at and used: none of this is part of the workflow ----

  protected readonly zoom = signal(1);
  /** Where the part seen starts along the x axis, from 0 to 1 − 1/zoom. */
  protected readonly start = signal(0);
  protected readonly logarithmic = signal(false);
  protected readonly showGrid = signal(true);
  /** The picture beside the step shows the curve applied (on) or the image as it arrives. */
  protected readonly preview = signal(true);
  /** Which point is the chosen one (as far as the curve has that many). */
  private readonly current = signal(0);
  /** The points while they are being dragged: not in the workflow until the pointer comes up. */
  private readonly draft = signal<readonly CurvePoint[] | undefined>(undefined);
  private dragging: number | undefined;

  // ---- The step's settings ----

  private readonly saved = computed(() => curvesSettingsOf(this.params()));
  /** The settings as they are now, a drag in progress included. */
  protected readonly settings = computed((): CurvesSettings => {
    const draft = this.draft();
    return draft ? { ...this.saved(), points: draft } : this.saved();
  });
  protected readonly points = computed(() => this.settings().points);
  protected readonly index = computed(() => clamp(this.current(), 0, this.points().length - 1));
  protected readonly point = computed((): CurvePoint => this.points()[this.index()] ?? { x: 0, y: 0 });
  protected readonly f = computed(() => curveOf(this.settings()));
  /** Every setting is as a new step has it: Reset has nothing to do. */
  protected readonly atDefaults = computed(() => {
    const s = this.saved();
    return isIdentityCurve(s.points) && s.interpolation === 'spline' && s.red && s.green && s.blue;
  });

  // ---- The image arriving ----

  /** The picture of the image arriving at the step, if the step before has been generated as it is now. */
  protected readonly source = computed(() => this.arriving(IMAGE_INPUT));
  protected readonly mask = computed(() => this.arriving(MASK_INPUT));
  protected readonly masked = computed(() =>
    Object.values(this.around()?.graph.edges ?? {}).some((edge) => edge.to.node === this.nodeId() && edge.to.port === MASK_INPUT),
  );
  protected readonly inverted = computed(() => maskInverted(this.params()));
  private readonly histogram = this.arrivingHistogram(IMAGE_INPUT, () => true);
  /** The running sums of the histogram of each channel arriving: worked out when it arrives. */
  private readonly sums = computed(() => valueOf(this.histogram())?.channels.map(runningSums) ?? []);
  /** The image arriving is greyscale: the curve is applied to its one channel, whatever the switches say. */
  protected readonly greyscale = computed(() => {
    const histogram = valueOf(this.histogram());
    return histogram !== undefined && histogram.channels.length < 3;
  });

  // ---- Drawing ----

  protected readonly view = computed((): View => {
    const zoom = this.zoom();
    if (zoom === 1) return WHOLE;
    const from = clamp(this.start(), 0, 1 - 1 / zoom);
    return { from, to: from + 1 / zoom };
  });

  /** The histogram of each channel arriving, as an outline under the curve; a channel the curve leaves alone is faint. */
  protected readonly traces = computed(() => {
    const view = this.view();
    const sums = this.sums();
    const counted = sums.map((own) => columns(own, view, COLUMNS));
    const peak = tallest(sums.map((own) => columns(withoutEnds(own), view, COLUMNS)));
    const settings = this.settings();
    const grey = sums.length < 3;
    return counted.map((heights, c) => {
      const channel = CHANNELS[c];
      return {
        path: outline(heights, peak, this.logarithmic()),
        color: grey || !channel ? 'var(--text)' : channel.color,
        faint: !grey && channel !== undefined && !settings[channel.id],
      };
    });
  });
  protected readonly line = computed(() => curve(this.f(), this.view(), SAMPLES));
  protected readonly handles = computed(() => this.points().map((point) => this.placed(point)));
  /** The lines of the grid: every eighth of the axis that is in sight, and every eighth of the height. */
  protected readonly grid = computed(() => {
    const view = this.view();
    const lines: { readonly vertical: boolean; readonly at: number; readonly major: boolean }[] = [];
    for (let k = 1; k < 8; k++) {
      const across = place(view, k / 8) * 100;
      if (across > 0 && across < 100) lines.push({ vertical: true, at: across, major: k % 2 === 0 });
      lines.push({ vertical: false, at: 100 - (k / 8) * 100, major: k % 2 === 0 });
    }
    return lines;
  });

  /**
   * Siril's "Clip (%)": the share of the pixels of the channels the curve is applied to that it takes to black
   * (shadows) and to white (highlights), counted in the histogram of the image arriving.
   */
  protected readonly clipped = computed((): { readonly low: string; readonly high: string } | undefined => {
    const histogram = valueOf(this.histogram());
    if (!histogram) return undefined;
    const settings = this.settings();
    const f = this.f();
    const grey = histogram.channels.length < 3;
    const levels = histogram.bins;
    const black = new Uint8Array(levels);
    const white = new Uint8Array(levels);
    for (let level = 0; level < levels; level++) {
      const value = f(level / (levels - 1));
      black[level] = value <= 0 ? 1 : 0;
      white[level] = value >= 1 ? 1 : 0;
    }
    let low = 0;
    let high = 0;
    let total = 0;
    histogram.channels.forEach((bins, c) => {
      const channel = CHANNELS[c];
      if (!grey && channel !== undefined && !settings[channel.id]) return;
      for (let level = 0; level < levels; level++) {
        const count = bins[level] ?? 0;
        total += count;
        if (black[level]) low += count;
        if (white[level]) high += count;
      }
    });
    return { low: percentage(low, total), high: percentage(high, total) };
  });

  protected readonly waiting = computed(() => {
    if (this.source() === undefined)
      return this.arrivesLive(IMAGE_INPUT)
        ? 'Select this step alone to see the histogram of the image arriving, worked out live from the steps before it.'
        : 'Generate the step before this one to see the histogram of the image arriving.';
    const { state } = this.histogram();
    if (state === 'missing') return 'The histogram of the image arriving was not kept: generate the step before this one again.';
    if (state !== 'ready') return 'Loading the histogram…';
    return '';
  });

  /** A point of the curve in the graph's own units: 100 wide and high, y downwards. */
  private placed(point: CurvePoint): CurvePoint {
    return { x: place(this.view(), point.x) * 100, y: (1 - point.y) * 100 };
  }

  // ---- The pointer on the graph ----

  /** Where the pointer is in curve coordinates, and how far GRAB_PX reaches there each way. */
  private locate(event: MouseEvent): { at: CurvePoint; reach: { x: number; y: number } } {
    const box = this.graph().nativeElement.getBoundingClientRect();
    const view = this.view();
    const width = box.width || 1;
    const height = box.height || 1;
    return {
      at: { x: valueAt(view, (event.clientX - box.left) / width), y: 1 - (event.clientY - box.top) / height },
      reach: { x: (GRAB_PX / width) * (view.to - view.from), y: GRAB_PX / height },
    };
  }

  protected onDown(event: PointerEvent): void {
    if (event.button !== 0 || this.store.readOnly()) return;
    const { at, reach } = this.locate(event);
    const points = this.points();
    let index = pointNear(points, at, reach);
    if (index === undefined) {
      const added = addPoint(points, clamp(at.x, 0, 1), at.y);
      if (!added) return;
      index = added.index;
      this.draft.set(added.points);
    }
    this.current.set(index);
    this.dragging = index;
    // the drag goes on wherever the pointer gets to (not everywhere the tests run)
    this.graph().nativeElement.setPointerCapture?.(event.pointerId);
  }

  protected onMove(event: PointerEvent): void {
    const index = this.dragging;
    if (index === undefined) return;
    const { at } = this.locate(event);
    this.draft.set(movePoint(this.points(), index, at.x, at.y));
  }

  /** The end of a drag: what it made of the curve becomes one edit, unless it was called off (`keep` false). */
  protected onUp(keep: boolean): void {
    this.dragging = undefined;
    const draft = this.draft();
    if (!draft) return;
    this.draft.set(undefined);
    if (keep) this.setPoints(draft, 'Edit curve');
  }

  /** A right click on a point takes it out. */
  protected onContextMenu(event: MouseEvent): void {
    const { at, reach } = this.locate(event);
    const index = pointNear(this.points(), at, reach);
    if (index === undefined) return;
    event.preventDefault();
    this.remove(index);
  }

  /** The keys of the graph: the arrows move the chosen point (further with Shift), Delete takes it out. */
  protected onKey(event: KeyboardEvent): void {
    const step = event.shiftKey ? 0.01 : 0.001;
    const moves: Readonly<Record<string, readonly [number, number]>> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    };
    const move = entry(moves, event.key);
    const removes = event.key === 'Delete' || event.key === 'Backspace';
    if (!move && !removes) return;
    // not the editor's business: there, Delete removes the selected step and the arrows scroll
    event.preventDefault();
    event.stopPropagation();
    if (removes) this.remove(this.index());
    else if (move) this.setPoint(this.point().x + move[0], this.point().y + move[1]);
  }

  // ---- The view ----

  protected setZoom(value: number): void {
    if (!Number.isFinite(value)) return;
    const zoom = Math.round(clamp(value, ZOOM.min, ZOOM.max));
    // (the chosen point stays in sight)
    const width = 1 / zoom;
    this.zoom.set(zoom);
    this.start.set(clamp(this.point().x - width / 2, 0, 1 - width));
  }

  protected setStart(value: number): void {
    if (Number.isFinite(value)) this.start.set(clamp(value, 0, 1 - 1 / this.zoom()));
  }

  /** Chooses a point by its ID, and brings it into sight. */
  protected go(index: number): void {
    const target = clamp(index, 0, this.points().length - 1);
    this.current.set(target);
    const point = this.points()[target];
    const view = this.view();
    if (point && (point.x < view.from || point.x > view.to)) this.setStart(point.x - (view.to - view.from) / 2);
  }

  // ---- Changes to the workflow: each is one edit ----

  private change(changes: Readonly<Record<string, unknown>>, label: string): void {
    this.apply(setParams(this.nodeId(), { ...this.params(), ...changes }, label));
  }

  private setPoints(points: readonly CurvePoint[], label: string): void {
    this.change({ points }, label);
  }

  /** Moves the chosen point to where the numbers say. */
  protected setPoint(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    this.setPoints(movePoint(this.points(), this.index(), x, y), 'Move curve point');
  }

  protected remove(index: number): void {
    const left = removePoint(this.points(), index);
    if (!left) return;
    this.setPoints(left, 'Remove curve point');
    this.current.set(Math.max(0, index - 1));
  }

  protected toggle(channel: ChannelId): void {
    const on = !this.saved()[channel];
    const name = CHANNELS.find((c) => c.id === channel)?.name ?? channel;
    this.change({ [channel]: on }, `${on ? 'Curve' : 'Leave'} ${name.toLowerCase()}`);
  }

  protected setInterpolation(value: string): void {
    if (isCurveInterpolation(value)) this.change({ interpolation: value }, 'Change curve interpolation');
  }

  protected reset(): void {
    this.onUp(false);
    this.change(DEFAULTS, 'Reset curves');
    this.current.set(0);
  }
}
