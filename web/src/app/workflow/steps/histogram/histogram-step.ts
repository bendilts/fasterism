import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { autoStretch, SCREEN_STRETCH } from '@fasterism/shared/picture/stretch';
import type { FieldDefinition } from '@fasterism/shared/tool/field';
import {
  clippedBy,
  clippedTogether,
  cumulative,
  isIdentityLevels,
  levelsOf,
  mtfSettingsOf,
  mtfTransfer,
  NO_LEVELS,
  sameLevels,
  stretchedChannels,
  transformedHistograms,
  withHigh,
  withLow,
  withMid,
  type Clipped,
  type MtfLevels,
  type MtfSettings,
} from '@fasterism/shared/tool/mtf';
import { MTF } from '@fasterism/shared/tool/siril';
import { sirilScript } from '@fasterism/shared/tool/sirilscript';
import { setParams } from '@fasterism/shared/workflow/edit';
import { Field } from '../../field';
import { LiveFollow } from '../live-follow';
import { PreviewedStep } from '../../previewed-step';
import type { StepFor } from '../../step-body';
import { valueOf } from '../picture-values';
import { HistogramEditor, type Trace } from './histogram-editor';
import { StretchPreview } from './stretch-preview';

/** The inputs of the step: the image that is stretched, and the mask that says where. */
const IMAGE_INPUT = 'in_image';
const MASK_INPUT = 'in_mask';

/** The colour each channel's histogram is drawn in (tokens of _tokens.scss), and what it is called. */
const COLOUR_TRACES = [
  { id: 'red', name: 'red', color: 'var(--channel-red)' },
  { id: 'green', name: 'green', color: 'var(--channel-green)' },
  { id: 'blue', name: 'blue', color: 'var(--channel-blue)' },
] as const;
const GREY_TRACE = { id: 'grey', name: 'grey', color: 'var(--text)' } as const;

/** The kinds of change the control makes. */
type Change = 'Change' | 'Reset' | 'Auto stretch';

/** The three numbers and the channels, as the tool defines them. */
const FIELDS: Readonly<Record<'low' | 'mid' | 'high' | 'channels' | 'starsLuminance', FieldDefinition>> = {
  low: MTF.fields.low,
  mid: MTF.fields.mid,
  high: MTF.fields.high,
  channels: MTF.fields.channels,
  // (while stars arrive on its Stars port: PreviewedStep.starsArrive)
  starsLuminance: MTF.fields.starsLuminance,
};

/**
 * The Histogram transformation step (Siril's `mtf low mid high [channels]`): a histogram control in place of
 * its three numbers (HistogramEditor): the histogram of the image arriving, of the channels chosen, drawn from
 * the 65536 levels the engine keeps of it at full size, with the three markers to drag; the histogram of the
 * result, worked out from the arriving one; how many pixels the clipping points clip; the numbers themselves and
 * the channels; and Auto stretch, which fills in the numbers Siril's `autostretch -linked` would choose for the
 * channels chosen of this image.
 *
 * A drag changes nothing in the workflow until it is let go, and is then one edit.
 *
 * Once the control has been touched, and until its step is no longer selected or has been generated, a large
 * picture beside the step shows the image arriving with the stretch applied (StretchPreview), following a drag
 * as it happens. (When the preview is open is PreviewedStep's business.) Shown on a composite for its preview
 * alone, the control stands with the picture, since the composite has only the numbers.
 */
@Component({
  selector: 'app-histogram-step',
  imports: [Field, HistogramEditor, LiveFollow, NgTemplateOutlet, StretchPreview],
  styleUrl: './histogram-step.scss',
  templateUrl: './histogram-step.html',
})
export class HistogramStep extends PreviewedStep<StepFor<typeof MTF.id>> {
  /** What arrives may be worked out live from steps before that are not generated (PreviewedStep.followsLive). */
  protected override readonly followsLive = true;

  /** The settings as they are now, a drag of the markers included: what a step after this one is drawn with (PreviewedStep.liveSettings). */
  protected override liveSettings(): Readonly<Record<string, unknown>> {
    const draft = this.draft();
    return draft ? { ...this.params(), ...draft } : this.params();
  }

  protected readonly fields = FIELDS;

  /** What the automatic stretch aims for: Siril's autostretch's defaults, until changed. None of this is part of the workflow. */
  protected readonly targetBackground = signal<number>(SCREEN_STRETCH.targetBackground);
  protected readonly shadowsClip = signal<number>(SCREEN_STRETCH.shadowsClip);
  /** The levels while a marker is being dragged: not in the workflow until let go. */
  protected readonly draft = signal<MtfLevels | undefined>(undefined);

  /** The picture of the image arriving at the step, if the step before has been generated as it is now. */
  protected readonly source = computed(() => this.arriving(IMAGE_INPUT));
  // (the histogram is part of the step at all times, not only of its preview)
  private readonly histogram = this.arrivingHistogram(IMAGE_INPUT, () => true);
  private readonly statistics = this.arrivingStatistics(IMAGE_INPUT, () => true);

  /** Something is connected to the mask input. */
  protected readonly masked = computed(() =>
    Object.values(this.around()?.graph.edges ?? {}).some((edge) => edge.to.node === this.nodeId() && edge.to.port === MASK_INPUT),
  );

  /** The settings as the workflow has them. */
  private readonly kept = computed((): MtfSettings => mtfSettingsOf(this.params()));
  /** The levels as the workflow has them: what the control edits. */
  protected readonly saved = computed((): MtfLevels => levelsOf(this.kept()));
  /** The settings as they are now, a drag in progress included. */
  protected readonly settings = computed((): MtfSettings => ({ ...this.kept(), ...this.draft() }));
  protected readonly levels = computed((): MtfLevels => levelsOf(this.settings()));
  protected readonly untouched = computed(() => isIdentityLevels(this.levels()));

  /** How many channels the image arriving has; undefined until its histogram is there. */
  private readonly channelCount = computed(() => valueOf(this.histogram())?.channels.length);
  /** The channels the step stretches, of the image arriving (of a colour one, if nothing is known yet). */
  private readonly stretched = computed(() => stretchedChannels(this.kept().channels, this.channelCount() ?? 3));
  private readonly sums = computed(() => valueOf(this.histogram())?.channels.map((bins) => cumulative(bins)) ?? []);

  /** The histograms of the channels the step stretches, as they arrive. */
  protected readonly arrivingTraces = computed((): readonly Trace[] => {
    const sums = this.sums();
    const traces = (this.channelCount() ?? 0) >= 3 ? COLOUR_TRACES : [GREY_TRACE];
    return this.stretched().flatMap((index): Trace[] => {
      const trace = traces[index];
      const of = sums[index];
      return trace && of ? [{ ...trace, sums: of }] : [];
    });
  });

  /**
   * The histograms of the result, of the channels the step stretches. Worked out again for every movement of a
   * marker, so the channels are sent through the transformation together: where a level goes is worked out once
   * for all of them (`transformedHistograms`).
   */
  protected readonly resultTraces = computed((): readonly Trace[] => {
    const histogram = valueOf(this.histogram());
    if (!histogram) return [];
    const traces = histogram.channels.length >= 3 ? COLOUR_TRACES : [GREY_TRACE];
    const shown = this.stretched().flatMap((index) => {
      const trace = traces[index];
      const bins = histogram.channels[index];
      return trace && bins ? [{ trace, bins }] : [];
    });
    const results = transformedHistograms(
      shown.map(({ bins }) => bins),
      mtfTransfer(this.levels()),
    );
    return shown.flatMap(({ trace }, at): Trace[] => {
      const result = results[at];
      return result ? [{ ...trace, sums: cumulative(result) }] : [];
    });
  });

  /** The pixels the clipping points clip, of the channels stretched together. */
  protected readonly clipped = computed((): Clipped | undefined => {
    const traces = this.arrivingTraces();
    const levels = this.levels();
    return traces.length > 0 ? clippedTogether(traces.map((trace) => clippedBy(trace.sums, levels))) : undefined;
  });

  /** What stands where the arriving histogram would be, while there is none. */
  protected readonly waiting = computed(() => {
    if (this.source() === undefined)
      return this.arrivesLive(IMAGE_INPUT)
        ? 'Select this step alone to see the histogram of the image arriving, worked out live from the steps before it.'
        : 'Generate the step before this one to see the histogram of the image arriving.';
    const { state } = this.histogram();
    if (state === 'missing') return 'The histogram of the image arriving was not kept: generate the step before this one again.';
    if (state !== 'ready') return 'Loading the histogram…';
    return this.stretched().length === 0
      ? 'The image arriving is greyscale, and Siril stretches its one channel only with red among the channels.'
      : '';
  });

  /** Why Siril cannot run the step with its settings as they are, if it cannot: what building its commands (sirilscript.ts) throws. */
  private readonly problem = computed((): string | undefined => {
    try {
      sirilScript(
        MTF,
        { ...this.settings() },
        {
          connected: new Set([IMAGE_INPUT]),
          image: { width: 1, height: 1, channels: this.channelCount() ?? 3 },
        },
      );
      return undefined;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  });

  /** What the user should know of the settings as they are. */
  protected readonly warnings = computed(() => {
    const said: string[] = [];
    const problem = this.problem();
    if (problem !== undefined) said.push(`The step would fail: ${problem}.`);
    const count = this.channelCount();
    if (count !== undefined && count < 3 && this.stretched().length === 0) {
      said.push(
        'The image arriving is greyscale: Siril counts its one channel as red, and red is not among the channels. The step changes nothing.',
      );
    } else if ((count === undefined || count >= 3) && this.kept().channels !== 'all' && !this.untouched()) {
      said.push(
        'Only some of the channels are stretched: this changes the colour balance of the image, and undoes a colour calibration. For one stretch of all channels alike, choose All.',
      );
    }
    return said;
  });

  /**
   * The automatic stretch of the channels stretched: the black point and the midtones balance Siril's
   * `autostretch -linked` works out (from the medians and MADs of the image at full size, the channels together),
   * the highlights at 1.
   */
  protected readonly automatic = computed((): MtfLevels | undefined => {
    const statistics = valueOf(this.statistics());
    if (!statistics) return undefined;
    const of = this.stretched().flatMap((index) => {
      const channel = statistics.channels[index];
      return channel ? [channel] : [];
    });
    const stretch = autoStretch(of, { shadowsClip: this.shadowsClip(), targetBackground: this.targetBackground() });
    return stretch ? withMid(withLow({ ...this.saved(), high: 1 }, stretch.c0), stretch.m) : undefined;
  });
  /** Why the automatic stretch cannot be had, if it cannot. */
  protected readonly noAutomatic = computed(() => {
    if (this.automatic()) return undefined;
    if (!valueOf(this.statistics())) return 'Generate the step before this one first: the stretch is worked out from the image arriving';
    return this.stretched().length === 0
      ? 'The image arriving is greyscale, and red is not among the channels'
      : 'There is nothing to stretch: the image is blank, or as bright as the target already';
  });

  constructor() {
    super();
    // a composite that shows numbers of this step as its own shows them following a drag, as the step does
    effect(() => {
      const draft = this.draft();
      untracked(() => this.hosted()?.sketch(draft && { low: draft.low, mid: draft.mid, high: draft.high }));
    });
    inject(DestroyRef).onDestroy(() => this.hosted()?.sketch(undefined));
  }

  protected setNumber(of: 'target' | 'clip', box: HTMLInputElement): void {
    const value = box.valueAsNumber;
    if (of === 'target' && Number.isFinite(value)) this.targetBackground.set(Math.min(0.99, Math.max(0.01, value)));
    if (of === 'clip' && Number.isFinite(value)) this.shadowsClip.set(Math.min(0, value));
    box.value = String(of === 'target' ? this.targetBackground() : this.shadowsClip());
  }

  // ---- Changes to the workflow: each is one edit ----

  /** The levels are now these. */
  protected change(levels: MtfLevels, change: Change = 'Change'): void {
    this.draft.set(undefined);
    if (sameLevels(levels, this.saved())) return;
    const label = change === 'Change' ? 'Change histogram' : change === 'Reset' ? 'Reset histogram' : change;
    this.apply(setParams(this.nodeId(), { ...this.params(), ...levels }, label));
  }

  /** One of the numbers was typed. */
  protected set(field: 'low' | 'mid' | 'high', value: unknown): void {
    if (typeof value !== 'number') return;
    const levels = this.saved();
    this.change(field === 'low' ? withLow(levels, value) : field === 'high' ? withHigh(levels, value) : withMid(levels, value));
  }

  protected auto(): void {
    const levels = this.automatic();
    if (levels) this.change(levels, 'Auto stretch');
  }

  protected reset(): void {
    this.change(NO_LEVELS, 'Reset');
  }
}
