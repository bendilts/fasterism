import { Component, computed, signal } from '@angular/core';
import { offerMore, stepExpanded } from '../../step-expansion';
import {
  automaticProblem,
  automaticSummary,
  blackPointIsAutomatic,
  ghsSettingsOf,
  ghsTransfer,
  appliedTo,
  resolvedGhs,
  stretchIsAutomatic,
  type GhsSettings,
} from '@fasterism/shared/tool/ghs';
import { cumulative } from '@fasterism/shared/tool/histogramtransformation';
import {
  changedCount,
  connectedPorts,
  everything,
  layoutOf,
  shownField,
  type LaidOutGroup,
  type StepLayout,
} from '@fasterism/shared/tool/layout';
import { maskInverted } from '@fasterism/shared/tool/mask';
import { GHT } from '@fasterism/shared/tool/siril';
import { sirilScript } from '@fasterism/shared/tool/sirilscript';
import { setParams } from '@fasterism/shared/workflow/edit';
import { Field } from '../../field';
import { LiveFollow } from '../live-follow';
import { PreviewedStep } from '../../previewed-step';
import { SettingGroups } from '../../setting-groups';
import type { Trace } from '../histogram/histogram-editor';
import { clippedBlack, clippedBlackText } from '../arcsinh/arcsinh';
import { valueOf } from '../picture-values';
import type { ScaledBy } from '../scaled-slider';
import { GhsGraph, type GraphMarker, type MarkerChange } from './ghs-graph';
import { GhsPreview } from './ghs-preview';
import {
  DARK_LEVEL_SLIDER,
  histogramsCarry,
  INTENSITY_SLIDER,
  LEVEL_SLIDER,
  resultHistograms,
  SIGMA_SLIDER,
  STRENGTH_SLIDER,
  TARGET_BACKGROUND_SLIDER,
} from './ghs-render';

/** The inputs of the step: the image that is stretched, and the mask that says where. */
const IMAGE_INPUT = 'in_image';
const MASK_INPUT = 'in_mask';

/** The settings that have a slider on their row, between the name and the box, and how it is scaled. */
const SLIDERS: Readonly<Record<string, ScaledBy>> = {
  strength: { scale: STRENGTH_SLIDER, label: 'Stretch strength, finer at the low end' },
  intensity: { scale: INTENSITY_SLIDER, label: 'Intensity near the symmetry point' },
  symmetryPoint: { scale: DARK_LEVEL_SLIDER, label: 'Symmetry point, finer towards black' },
  shadowsLinearTo: { scale: DARK_LEVEL_SLIDER, label: 'Shadows kept linear up to, finer towards black' },
  highlightsLinearFrom: { scale: LEVEL_SLIDER, label: 'Highlights kept linear from' },
  blackPoint: { scale: DARK_LEVEL_SLIDER, label: 'Black point, finer towards black' },
  blackPointSigma: { scale: SIGMA_SLIDER, label: 'Sigma from the sky' },
  targetBackground: { scale: TARGET_BACKGROUND_SLIDER, label: 'Target background' },
};

const COLOUR_TRACES = [
  { id: 'red', name: 'red', color: 'var(--channel-red)' },
  { id: 'green', name: 'green', color: 'var(--channel-green)' },
  { id: 'blue', name: 'blue', color: 'var(--channel-blue)' },
] as const;
const GREY_TRACE = { id: 'grey', name: 'grey', color: 'var(--text)' } as const;

/** The numbers an automatic black point and an automatic stretch stand for (those `resolvedGhs` changes). */
const BLACK_POINT_FOUND = ['blackPoint'] as const;
const STRETCH_FOUND = ['symmetryPoint', 'strength', 'shadowsLinearTo', 'highlightsLinearFrom'] as const;

/**
 * The generalised hyperbolic stretch step (Siril's ght and its relatives): its graph (GhsGraph: the histogram
 * of the image arriving with the curve over it, the histogram of the result, the markers of the symmetry point
 * and the ends of the linear parts, a click that sets the symmetry point), then the settings as the layout lays them out,
 * each number with a slider scaled to where its useful values are.
 *
 * Once the step has been touched, and until it is no longer selected or has been generated, a large picture
 * beside it shows the stretched image (GhsPreview, Siril's arithmetic on the real values), following a
 * marker or a slider as it is dragged: a drag changes nothing in the workflow until it is let go, and is then
 * one edit. "Pick" makes a click on that picture set the symmetry point to the level there.
 *
 * The ends of the linear parts stay on their side of the symmetry point: moving it past one takes that one
 * along, in the same edit. Where Siril cannot do what the settings ask (a strength above 10 for the sky to reach
 * its target), the step says so before it is generated, in the words it would fail with.
 */
@Component({
  selector: 'app-ghs-step',
  imports: [Field, GhsGraph, GhsPreview, LiveFollow, SettingGroups],
  styles: `
    @use '../step' as *;
    @use '../curves/controls' as *;

    @include curve-controls;

    :host {
      @include step-body;
      gap: 0.35rem;
    }
    .note {
      @include step-note;
    }
    .problem {
      color: var(--error-text);
    }
    .more {
      @include step-button;
    }
    .preview {
      @include step-preview;
    }
  `,
  template: `
    @if (!previewOnly()) {
      <app-ghs-graph
        [transfer]="transfer()"
        [markers]="markers()"
        [arriving]="arrivingTraces()"
        [result]="resultTraces()"
        [waiting]="waiting()"
        [noResult]="noResult()"
        [clickable]="!linearType()"
        (sketch)="sketchMarker($event)"
        (changed)="commitMarker($event)"
        (picked)="setSymmetryPoint($event)"
      >
        <button
          type="button"
          class="text"
          [class.on]="picking()"
          [attr.aria-pressed]="picking()"
          [disabled]="linearType()"
          title="Pick: click the picture beside the step where the faintest signal to bring out is, to put the symmetry point at its level"
          (click)="togglePicking()"
        >
          Pick
        </button>
      </app-ghs-graph>
      @let all = layout();
      @for (entry of all.essentials; track entry.id) {
        <app-field
          [name]="entry.id"
          [field]="entry.field"
          [value]="values()[entry.id]"
          [scaled]="sliderOf(entry.id)"
          (draft)="sketch(entry.id, $event)"
          (commit)="commit(entry.id, $event)"
        />
        @if (entry.id === 'blackPointSigma' || entry.id === 'targetBackground') {
          <p class="note automatic" role="status">{{ automaticText() }}</p>
        }
        @if (entry.id === 'colourModel' && modelNote(); as text) {
          <p class="note model" role="status">{{ text }}</p>
        }
        @if ((entry.id === 'blackPoint' || entry.id === 'blackPointSigma') && clippedText(); as text) {
          <p class="note clipped" role="status">{{ text }}</p>
        }
      }
      @if (problem(); as text) {
        <p class="note problem" role="alert">The step would fail: {{ text }}</p>
      }
      @if (rest().length > 0) {
        @let changed = changedElsewhere();
        <!-- (in a step's frame, the frame's button is the one that shows all) -->
        @if (!framed) {
          <button
            type="button"
            class="more"
            [attr.aria-expanded]="expanded()"
            [title]="
              expanded()
                ? 'Show only the settings that matter most'
                : 'Show every setting of this step, under headings' +
                  (changed > 0 ? '. ' + changed + ' of the ones not shown ' + (changed === 1 ? 'is' : 'are') + ' not at the default' : '')
            "
            (click)="expanded.set(!expanded())"
          >
            {{ expanded() ? 'Show fewer' : 'Show all ' + all.total + ' settings' }}
            @if (!expanded() && changed > 0) {
              <span class="changed">({{ changed }} changed)</span>
            }
          </button>
        }
        @if (expanded()) {
          <app-setting-groups [groups]="rest()" [values]="values()" (commit)="commit($event.id, $event.value)" />
        }
      }
    }
    @if (previewing()) {
      <aside class="preview">
        <app-live-follow [targets]="followers()" [(chosen)]="following" [chain]="followed()" [first]="ownName()" />
        @if (followed()) {
        } @else if (source(); as url) {
          <app-ghs-preview
            [url]="url"
            [mask]="mask()"
            [masked]="masked()"
            [inverted]="inverted()"
            [settings]="settings()"
            [picking]="picking()"
            (picked)="pickedOnPicture($event)"
          />
        } @else {
          <p>
            There is no picture of the image arriving here yet. Generate the step before this one (or connect one) to see the stretch as you
            change it.
          </p>
        }
      </aside>
    }
  `,
})
export class GhsStep extends PreviewedStep {
  /** What arrives may be worked out live from steps before that are not generated (PreviewedStep.followsLive). */
  protected override readonly followsLive = true;

  /** A setting while its slider or marker is dragged, and its value when the drag began: once that changes (the drag's own edit, an undo) the sketch is over. */
  private readonly draft = signal<{ readonly id: string; readonly value: number; readonly from: unknown } | undefined>(undefined);
  /** Every setting is shown: with the whole step (StepExpansion), whose frame has the button for it; `framed` says there is one. */
  private readonly shownWhole = stepExpanded();
  protected readonly expanded = this.shownWhole.expanded;
  protected readonly framed = this.shownWhole.framed;
  protected readonly offered = offerMore(
    () => this.rest().reduce((sum, group) => sum + group.fields.length, 0),
    () => this.changedElsewhere(),
  );
  /** A click on the picture beside the step sets the symmetry point. */
  protected readonly picking = signal(false);

  // (the histogram is part of the step at all times, not only of its preview)
  private readonly histogram = this.arrivingHistogram(IMAGE_INPUT, () => true);
  /** The medians and MADs of the image arriving at its full size: what the automatic settings are worked out from. */
  private readonly statistics = this.arrivingStatistics(IMAGE_INPUT, () => this.automatic());

  /** The settings as they are now, a drag included. */
  protected readonly values = computed((): Readonly<Record<string, unknown>> => {
    const params = this.params();
    const draft = this.draft();
    return draft && params[draft.id] === draft.from ? this.ordered(params, draft.id, draft.value) : params;
  });
  /** The black point is found from the image when the step is run, not set here. */
  protected readonly automatic = computed(() => {
    const settings = ghsSettingsOf(this.params());
    return blackPointIsAutomatic(settings) || stretchIsAutomatic(settings);
  });
  /**
   * The settings as the step will run with them, as far as can be told here: with an automatic black point
   * worked out from the statistics of the image arriving, once they are there (the worker works it out again
   * from the image itself when the step is run, with the same arithmetic).
   */
  protected readonly settings = computed(() => this.resolved(this.values()));
  protected readonly transfer = computed(() => ghsTransfer(this.settings()));
  protected readonly linearType = computed(() => this.settings().stretch === 'linstretch');

  private readonly connected = computed((): ReadonlySet<string> => connectedPorts(this.around()?.graph.edges, this.nodeId()), {
    equal: (a, b) => a.size === b.size && [...a].every((port) => b.has(port)),
  });
  protected readonly layout = computed((): StepLayout => layoutOf(GHT, this.values(), this.connected()));
  protected readonly rest = computed((): LaidOutGroup[] => everything(this.layout()));
  protected readonly changedElsewhere = computed(() =>
    changedCount(
      this.rest().flatMap((group) => group.fields),
      this.values(),
    ),
  );

  protected readonly source = computed(() => this.arriving(IMAGE_INPUT));

  /** The settings as they are now, a drag included: what a step after this one is drawn with (PreviewedStep.liveSettings). */
  protected override liveSettings(): Readonly<Record<string, unknown>> {
    return this.values();
  }
  protected readonly mask = computed(() => this.arriving(MASK_INPUT));
  protected readonly masked = computed(() => this.connected().has(MASK_INPUT));
  protected readonly inverted = computed(() => maskInverted(this.params()));

  // ---- The graph ----

  private readonly colour = computed(() => {
    const histogram = valueOf(this.histogram());
    return histogram && histogram.channels.length >= 3;
  });

  /**
   * Which channels' histograms the graph shows, where the curve is applied to channels: all of them, and of a
   * colour image of which only some channels are stretched the others faintly, to compare those stretched with.
   */
  private readonly shownChannels = computed((): readonly number[] | undefined => {
    const histogram = valueOf(this.histogram());
    if (!histogram) return undefined;
    if (!this.colour()) return [0];
    return appliedTo(this.settings(), 3).model === 'sat' ? [] : [0, 1, 2];
  });

  /** The channels stretched, of a colour image: the others are drawn faintly. */
  private readonly chosen = computed(() => (this.colour() === true ? appliedTo(this.settings(), 3).channels : undefined));

  /**
   * The running sums of the histogram arriving, channel by channel: worked out when it arrives, and not again
   * for every movement of a slider (which is when the traces of the result are).
   */
  private readonly arrivingSums = computed(() => valueOf(this.histogram())?.channels.map((bins) => cumulative(bins)) ?? []);

  private traces(sums: readonly (Float64Array | undefined)[]): Trace[] {
    const shown = this.shownChannels() ?? [];
    const colour = this.colour() === true;
    const chosen = this.chosen();
    return shown.flatMap((index): Trace[] => {
      const own = sums[index];
      const look = colour ? COLOUR_TRACES[index] : GREY_TRACE;
      if (!own || !look) return [];
      return [{ ...look, sums: own, ...(chosen !== undefined && !chosen.includes(index) ? { faint: true } : {}) }];
    });
  }

  protected readonly arrivingTraces = computed((): readonly Trace[] => this.traces(this.arrivingSums()));
  protected readonly resultTraces = computed((): readonly Trace[] => {
    const histogram = valueOf(this.histogram());
    const result = histogram && resultHistograms(histogram.channels, this.settings());
    if (!result) return [];
    const arriving = this.arrivingSums();
    // (a channel the step leaves has the histogram it arrived with, and so its sums)
    return this.traces(result.map((bins, index) => (bins === histogram.channels[index] ? arriving[index] : cumulative(bins))));
  });

  protected readonly waiting = computed(() => {
    if (this.source() === undefined)
      return this.arrivesLive(IMAGE_INPUT)
        ? 'Select this step alone to see the histogram of the image arriving, worked out live from the steps before it.'
        : 'Generate the step before this one to see the histogram of the image arriving.';
    const { state } = this.histogram();
    if (state === 'missing') return 'The histogram of the image arriving was not kept: generate the step before this one again.';
    if (state !== 'ready') return 'Loading the histogram…';
    if (this.colour() && appliedTo(this.settings(), 3).model === 'sat')
      return 'The curve is applied to the colour saturation, of which no histogram is kept here.';
    return '';
  });
  protected readonly noResult = computed(() =>
    this.colour() && !histogramsCarry(this.settings(), true)
      ? 'With this colour model each pixel’s result depends on more than one of its channels: see the picture beside the step.'
      : '',
  );

  /**
   * The markers as the settings are now, a drag included: a slider dragged below moves its marker along, and a
   * protection point the symmetry point takes with it. (The graph draws its own drag over this.)
   */
  protected readonly markers = computed((): readonly GraphMarker[] => {
    const s = this.settings();
    if (s.stretch === 'linstretch') {
      return [{ id: 'blackPoint', label: 'Black point', value: s.blackPoint, min: GHT.fields.blackPoint.min, max: 1, kind: 'dark' }];
    }
    return [
      { id: 'symmetryPoint', label: 'Symmetry point', value: s.symmetryPoint, min: 0, max: 1, kind: 'focus' },
      { id: 'shadowsLinearTo', label: 'Shadows kept linear up to', value: s.shadowsLinearTo, min: 0, max: s.symmetryPoint, kind: 'dark' },
      {
        id: 'highlightsLinearFrom',
        label: 'Highlights kept linear from',
        value: s.highlightsLinearFrom,
        min: s.symmetryPoint,
        max: 1,
        kind: 'light',
      },
    ];
  });

  // ---- Changes ----

  protected sliderOf(id: string): ScaledBy | undefined {
    return Object.hasOwn(SLIDERS, id) ? SLIDERS[id] : undefined;
  }

  /**
   * The settings as the step will run with them: the automatic ones found from the statistics of the image
   * arriving, where they are there.
   */
  private resolved(params: Readonly<Record<string, unknown>>): GhsSettings {
    return resolvedGhs(ghsSettingsOf(params), valueOf(this.statistics())?.channels);
  }

  private ordered(params: Readonly<Record<string, unknown>>, id: string, value: unknown): Readonly<Record<string, unknown>> {
    const next: Record<string, unknown> = { ...params };
    // An automatic setting turned off, or a level set by hand (a marker dragged, the histogram clicked), which
    // is no longer the automatic one: the numbers it stood for become the step's own, as found for the image
    // arriving (where they are), so that setting it by hand starts from there.
    const settings = ghsSettingsOf(params);
    const found = this.resolved(params);
    const byHand = (keys: readonly (keyof GhsSettings)[]): void => {
      for (const key of keys) if (found[key] !== settings[key]) next[key] = found[key];
    };
    if (id === 'autoBlackPoint' ? value === false && settings.autoBlackPoint : id === 'blackPoint' && settings.autoBlackPoint) {
      if (blackPointIsAutomatic(settings)) byHand(BLACK_POINT_FOUND);
      next['autoBlackPoint'] = false;
    }
    if (
      id === 'autoStretch' ? value === false && settings.autoStretch : (id === 'symmetryPoint' || id === 'strength') && settings.autoStretch
    ) {
      if (stretchIsAutomatic(settings)) byHand(STRETCH_FOUND);
      next['autoStretch'] = false;
    }
    next[id] = value;
    if (typeof value !== 'number') return next;
    const at = (key: string, fallback: number): number => {
      const found = next[key];
      return typeof found === 'number' ? found : fallback;
    };
    if (id === 'symmetryPoint') {
      if (at('shadowsLinearTo', 0) > value) next['shadowsLinearTo'] = value;
      if (at('highlightsLinearFrom', 1) < value) next['highlightsLinearFrom'] = value;
    } else if (id === 'shadowsLinearTo' && value > at('symmetryPoint', 0)) {
      next['shadowsLinearTo'] = at('symmetryPoint', 0);
    } else if (id === 'highlightsLinearFrom' && value < at('symmetryPoint', 0)) {
      next['highlightsLinearFrom'] = at('symmetryPoint', 0);
    }
    return next;
  }

  /** Where a slider or marker is while it is dragged. */
  protected sketch(id: string, value: unknown): void {
    if (typeof value === 'number') this.draft.set({ id, value, from: this.params()[id] });
  }

  /** A setting is let go of, or typed: one edit, which keeps the ends of the linear parts where they may be. */
  protected commit(id: string, value: unknown): void {
    this.draft.set(undefined);
    const params = this.params();
    const next = this.ordered(params, id, value);
    if (Object.keys(next).every((key) => next[key] === params[key])) return;
    // (called what its control is called)
    this.apply(setParams(this.nodeId(), next, `Change ${shownField(GHT, id)?.label ?? id}`));
  }

  protected sketchMarker(change: MarkerChange | undefined): void {
    this.touch();
    if (change) this.sketch(change.id, change.value);
    else this.draft.set(undefined);
  }

  protected commitMarker(change: MarkerChange): void {
    this.commit(change.id, change.value);
  }

  protected setSymmetryPoint(value: number): void {
    this.touch();
    this.commit('symmetryPoint', Number(value.toFixed(6)));
  }

  /** What is said of the automatic settings: what they come to for the image arriving, or why that is not shown. */
  protected readonly automaticText = computed(() => {
    const settings = ghsSettingsOf(this.values());
    const statistics = valueOf(this.statistics());
    const problem = automaticProblem(settings, statistics?.channels.length ?? 3);
    if (problem) return `The step would fail: ${problem}. Set it by hand instead.`;
    const summary = statistics && automaticSummary(settings, statistics.channels);
    if (summary === undefined) return 'Found from the image when the step is generated. Generate the step before this one to see it here.';
    return `For the image arriving: ${summary}. Found again from the image whenever the step is generated.`;
  });

  /**
   * Why Siril cannot run the step with the settings as they are, if it cannot: what building its commands
   * (shared/src/tool/sirilscript.ts) throws, for an image of as many channels as the one arriving (a colour one
   * where that is not known yet). What the automatic settings cannot do is said beside them (`automaticText`).
   */
  protected readonly problem = computed((): string | undefined => {
    const values = this.values();
    const asked = ghsSettingsOf(values);
    const channels = this.colour() === false ? 1 : 3;
    if (automaticProblem(asked, channels)) return undefined;
    const statistics = valueOf(this.statistics())?.channels;
    if ((blackPointIsAutomatic(asked) || stretchIsAutomatic(asked)) && !statistics) return undefined;
    try {
      sirilScript(GHT, values, { connected: new Set([IMAGE_INPUT]), image: { width: 1, height: 1, channels }, statistics });
      return undefined;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  });

  /**
   * Where Siril applies another colour model than the one chosen (ghs.ts, `appliedTo`): linstretch has no
   * luminance, and a luminance of some of the channels it weights evenly.
   */
  protected readonly modelNote = computed((): string | undefined => {
    if (this.colour() === false) return undefined;
    const settings = ghsSettingsOf(this.values());
    const applied = appliedTo(settings, 3).model;
    if (applied === settings.colourModel) return undefined;
    if (settings.stretch === 'linstretch') return 'linstretch has no luminance model: Siril stretches each chosen channel on its own.';
    return 'Siril weighs a luminance of only some of the channels evenly: the step stretches it so.';
  });

  /** How much of the image arriving the black point cuts off, counted in its histogram at full size. */
  protected readonly clippedText = computed(() => {
    const histogram = valueOf(this.histogram());
    return histogram ? clippedBlackText(clippedBlack(histogram, this.settings().blackPoint)) : undefined;
  });

  protected togglePicking(): void {
    this.touch();
    this.picking.update((on) => !on);
  }

  protected pickedOnPicture(value: number): void {
    this.picking.set(false);
    this.setSymmetryPoint(value);
  }
}
