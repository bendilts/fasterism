import { Component, computed, signal } from '@angular/core';
import type { FieldDefinition } from '@fasterism/shared/tool/field';
import { connectedPorts, layoutOf } from '@fasterism/shared/tool/layout';
import { LRGB, RGBCOMP } from '@fasterism/shared/tool/siril';
import { sirilScript } from '@fasterism/shared/tool/sirilscript';
import { Field } from '../../field';
import { PreviewedStep } from '../../previewed-step';
import { LiveFollow } from '../live-follow';
import { CombinationPreview, type CombinationSources } from './combination-preview';
import type { Combination } from './render';

/** The weight of each channel: its setting, the input its image arrives on, and the colour of its slider. */
const CHANNELS = [
  { channel: 'l', weight: 'kL', input: 'in_l', color: undefined },
  { channel: 'r', weight: 'kR', input: 'in_r', color: 'var(--channel-red)' },
  { channel: 'g', weight: 'kG', input: 'in_g', color: 'var(--channel-green)' },
  { channel: 'b', weight: 'kB', input: 'in_b', color: 'var(--channel-blue)' },
] as const;
type Channel = (typeof CHANNELS)[number]['channel'];
/** The LRGB combination's colour image, which takes the place of the three channel images. */
const COLOUR_INPUT = 'in_rgb';

interface Entry {
  readonly id: string;
  readonly field: FieldDefinition;
  readonly color: string | undefined;
}

const numberOr = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

/**
 * The steps that put images together as the channels of one: Channel combination (R, G, B) and LRGB combination
 * (a luminance image on a colour image, or on R, G and B), both Siril's rgbcomp. A slider for the weight of
 * each image that is weighted: every one but a colour image, which is taken as it is.
 *
 * Once the step has been touched, and until it is no longer selected or has been generated, a large picture
 * beside it shows the combination (CombinationPreview), following a slider as it is dragged: a drag changes
 * nothing in the workflow until the slider is let go, and is then one edit. The preview needs the picture of
 * every image arriving, so the steps before must have been generated as they are now. Where the step could not
 * be run as it is connected (no colour for a luminance, or two), it says so in the words it would fail with.
 */
@Component({
  selector: 'app-combination-step',
  imports: [Field, LiveFollow, CombinationPreview],
  styles: `
    @use '../step' as *;

    :host {
      @include step-body;
    }
    .preview {
      @include step-preview;
    }
  `,
  template: `
    @for (w of weights(); track w.id) {
      <app-field
        [name]="w.id"
        [field]="w.field"
        [value]="values()[w.id]"
        [style.--slider]="w.color"
        (draft)="sketch(w.id, $event)"
        (commit)="commitSlider(w.id, $event)"
      />
    }
    @if (previewing()) {
      <aside class="preview">
        <app-live-follow [targets]="followers()" [(chosen)]="following" [chain]="followed()" [first]="ownName()" />
        @if (followed()) {
        } @else if (problem(); as text) {
          <p>{{ text }}.</p>
        } @else if (sources(); as from) {
          <app-combination-preview [sources]="from" [combination]="combination()" [luminance]="luminance()" />
        } @else {
          <p>
            There is no picture of every image arriving here yet. Generate the steps before this one (or connect them) to see the
            combination as you change it.
          </p>
        }
      </aside>
    }
  `,
})
export class CombinationStep extends PreviewedStep {
  /** The settings as they are now, a drag included: what a step after this one is drawn with (PreviewedStep.liveSettings). */
  protected override liveSettings(): Readonly<Record<string, unknown>> {
    return this.values();
  }

  /** Where a slider is while it is dragged, and the setting as it was when the drag began: once that changes (the drag's own edit, an undo) the sketch is over. */
  private readonly draft = signal<{ readonly id: string; readonly value: unknown; readonly from: unknown } | undefined>(undefined);

  /** Which of the two tools the step is of. */
  private readonly tool = computed(() => (this.step().tool === LRGB.id ? LRGB : RGBCOMP));
  /** A luminance image is put on the colour. */
  protected readonly luminance = computed(() => this.tool().id === LRGB.id);

  /** The settings as they are now, a slider being dragged included. */
  protected readonly values = computed((): Readonly<Record<string, unknown>> => {
    const params = this.params();
    const draft = this.draft();
    return draft && params[draft.id] === draft.from ? { ...params, [draft.id]: draft.value } : params;
  });

  /** The ports of the step that have a line. */
  private readonly wired = computed((): ReadonlySet<string> => connectedPorts(this.around()?.graph.edges, this.nodeId()), {
    equal: (a, b) => a.size === b.size && [...a].every((port) => b.has(port)),
  });
  /** The colour of an LRGB combination is the colour image connected to it. */
  private readonly intoColour = computed(() => this.wired().has(COLOUR_INPUT));

  /** The weights this combination has as it is connected (the tool's layout says which), L first. */
  protected readonly weights = computed((): readonly Entry[] => {
    const shown = layoutOf(this.tool(), this.values(), this.wired()).essentials;
    return CHANNELS.flatMap(({ weight, color }) => {
      const entry = shown.find((candidate) => candidate.id === weight);
      return entry ? [{ id: entry.id, field: entry.field, color }] : [];
    });
  });

  protected readonly combination = computed((): Combination => {
    const values = this.values();
    const weight = (channel: Channel): number => numberOr(values[CHANNELS.find((c) => c.channel === channel)?.weight ?? ''], 1);
    return { weights: { r: weight('r'), g: weight('g'), b: weight('b'), l: weight('l') } };
  });

  /**
   * Why the step cannot be run as it is connected, if it cannot: what building its commands
   * (shared/src/tool/sirilscript.ts) throws for the lines there are.
   */
  protected readonly problem = computed((): string | undefined => {
    try {
      sirilScript(this.tool(), this.values(), { connected: this.wired() });
      return undefined;
    } catch (error) {
      return (error instanceof Error ? error.message : String(error)).replace(/\.$/, '');
    }
  });

  /**
   * The pictures of the images arriving: those of R, G and B (or the colour image of an LRGB combination), and
   * that of L where the step has one. Undefined until there is one of each (the steps before are generated as
   * they are now).
   */
  protected readonly sources = computed(
    (): CombinationSources | undefined => {
      const [l, r, g, b] = CHANNELS.map(({ input }) => this.arriving(input));
      const luminance = this.luminance();
      if (luminance && l === undefined) return undefined;
      if (luminance && this.intoColour()) {
        const rgb = this.arriving(COLOUR_INPUT);
        return rgb === undefined || l === undefined ? undefined : { rgb, l };
      }
      // of R, G and B those that have a line (a channel without one is black): a picture of each, and at least one
      const wired = this.wired();
      const channels = { r, g, b };
      const lined = (['r', 'g', 'b'] as const).filter((channel) => wired.has(`in_${channel}`));
      if (lined.length === 0 || lined.some((channel) => channels[channel] === undefined)) return undefined;
      const colour: CombinationSources = Object.fromEntries(lined.map((channel) => [channel, channels[channel]]));
      return luminance && l !== undefined ? { ...colour, l } : colour;
    },
    // the same pictures are not loaded again for an edit that leaves them be
    {
      equal: (a, b) =>
        a?.rgb === b?.rgb && a?.r === b?.r && a?.g === b?.g && a?.b === b?.b && a?.l === b?.l && (a === undefined) === (b === undefined),
    },
  );

  /** The slider was let go: the sketch is over, whatever the edit does (and an undo of it must not bring the sketch back). */
  protected commitSlider(id: string, value: unknown): void {
    this.draft.set(undefined);
    this.setParam(id, value);
  }

  protected sketch(id: string, value: unknown): void {
    this.draft.set({ id, value, from: this.params()[id] });
  }
}
