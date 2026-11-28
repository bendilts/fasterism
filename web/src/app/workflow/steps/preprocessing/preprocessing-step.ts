import { Component, computed, effect, inject, signal } from '@angular/core';
import { framesUrl, isFrameList, type FrameSource } from '@fasterism/shared/generation';
import { CALIBRATE, REGISTER, SKY_MATCHING, STACK } from '@fasterism/shared/tool/custom';
import { connectedPorts } from '@fasterism/shared/tool/layout';
import { findTool } from '@fasterism/shared/tool/registry';
import { setParam, setParams } from '@fasterism/shared/workflow/edit';
import { apiGet } from '../../../api';
import { StepStatuses } from '../../../execution/step-statuses';
import { FrameViewer } from '../../../frames/frame-viewer';
import { StepBody } from '../../step-body';
import { GenericStep, type FieldNote } from '../generic-step';
import { MASTERS, mastersInWords } from './masters';
import { limitsRefused, rejectionNote, suggestedRejection, USUAL_LIMITS } from './rejection';
import { StepResultsPanel } from './step-results';

const FRAMES = 'in_frames';
const REJECTION = 'rejection';

/** The set each step gives, where it gives one that is worth looking at frame by frame (a Stack gives one image). */
const GIVES: Readonly<Record<string, string>> = {
  [CALIBRATE.id]: 'out_files',
  [REGISTER.id]: 'out_files',
  [SKY_MATCHING.id]: 'out_files',
};

/**
 * The step of a stage of preprocessing, which works on a set of frames and takes minutes: Calibrate, Register,
 * Sky matching and Stack. Its settings are the generic step's (laid out essentials first), with what
 * helps to set them and to judge the run around them:
 *
 *   - Stack: beside `rejection`, the algorithm that suits the number of frames arriving, or the one the step's
 *     choice by their number comes to (rejection.ts), once that number is known (the step before has been
 *     generated as it is now); and where percentile clipping or the ESD test is chosen with sigmas for its
 *     two limits, which the step would fail with, what it takes in their place;
 *   - Calibrate: which masters are connected, in words;
 *   - all of them: after a run as the step is now, what it measured (StepResultsPanel: the share a stack
 *     rejected, the frames it took and its noise; the frames a registration aligned, how sharp they are and the
 *     frame they were aligned to; the transparency and the sky a sky matching found of each frame), and the
 *     frames arriving and given, one at a time and blinked (FrameViewer).
 */
@Component({
  selector: 'app-preprocessing-step',
  imports: [FrameViewer, GenericStep, StepResultsPanel],
  styles: `
    @use '../step' as *;

    :host {
      @include step-body;
    }
    .masters {
      @include step-note;
      font-size: 0.85em;
    }
    .frames {
      display: flex;
      flex-wrap: wrap;
      gap: 0.3rem;
    }
    .frames button {
      @include step-button;
      display: inline-flex;
      align-items: center;
      gap: 0.2rem;
    }
  `,
  template: `
    @if (masters(); as words) {
      <p class="masters">{{ words }}</p>
    }
    <app-generic-step [nodeId]="nodeId()" [step]="step()" [hosted]="hosted()" [notes]="notes()" />
    @if (results(); as measured) {
      <app-step-results [results]="measured" />
    }
    <div class="frames">
      <button
        type="button"
        [disabled]="incoming() === undefined"
        [title]="
          incoming() === undefined
            ? 'Generate what is before this step to look at the frames arriving'
            : 'Look at the frames arriving, one at a time'
        "
        (click)="view('in')"
      >
        <span data-icon="photo_library" aria-hidden="true"></span>
        Frames in
      </button>
      @if (gives()) {
        <button
          type="button"
          [disabled]="outgoing() === undefined"
          [title]="
            outgoing() === undefined
              ? 'Generate this step to look at the frames it gives'
              : 'Look at the frames this step gave, one at a time'
          "
          (click)="view('out')"
        >
          <span data-icon="photo_library" aria-hidden="true"></span>
          Frames out
        </button>
      }
    </div>
    @if (viewing(); as shown) {
      <app-frame-viewer [sources]="shown.sources" [label]="shown.label" (closed)="viewing.set(undefined)" />
    }
  `,
})
export class PreprocessingStep extends StepBody {
  private readonly stepStatuses = inject(StepStatuses);
  private readonly name = computed(() => this.step().label ?? findTool(this.step().tool)?.name ?? '');
  /** The step's place in the document: the composites it is inside of, then itself (as PreviewedStep has it). */
  private readonly path = computed(() => {
    const within = this.within();
    const owner = within[0] ?? this.nodeId();
    return [...this.store.pathTo(owner), ...within.slice(1), ...(this.hosted() ? [this.nodeId()] : [])];
  });
  private readonly connected = computed((): ReadonlySet<string> => connectedPorts(this.around()?.graph.edges, this.nodeId()));
  /** The step's settings, read by name: the body is that of four tools. */
  private readonly params = computed((): Readonly<Record<string, unknown>> => this.step().params);

  protected readonly results = computed(() => this.stepStatuses.results(this.path()));
  protected readonly incoming = computed(() => this.stepStatuses.arrivingFrom(this.path(), FRAMES));
  protected readonly gives = computed(() => {
    const tool = this.step().tool;
    return Object.hasOwn(GIVES, tool) ? GIVES[tool] : undefined;
  });
  protected readonly outgoing = computed((): readonly FrameSource[] | undefined => {
    const port = this.gives();
    const gave = port === undefined ? undefined : this.stepStatuses.gave(this.path(), port);
    return gave && [gave];
  });
  protected readonly viewing = signal<{ readonly sources: readonly FrameSource[]; readonly label: string } | undefined>(undefined);

  /** Calibrate: the masters, in words. */
  protected readonly masters = computed((): string | undefined => {
    if (this.step().tool !== CALIBRATE.id) return undefined;
    const connected = this.connected();
    const empty = new Set(MASTERS.map((master) => master.port).filter((port) => this.stepStatuses.arrivingCount(this.path(), port) === 0));
    return mastersInWords(connected, empty);
  });

  /** A Stack that rejects: the only step the number of frames arriving is said for. */
  private readonly rejecting = computed(() => this.step().tool === STACK.id && this.params()['method'] === 'rej');

  /**
   * How many frames arrive, once that is known: counted by what the one step connected gave, or else listed
   * (several lines may bring the same frame, which arrives once).
   */
  private readonly listed = signal<{ readonly address: string; readonly count: number } | undefined>(undefined);
  protected readonly frameCount = computed((): number | undefined => {
    const counted = this.stepStatuses.arrivingCount(this.path(), FRAMES);
    if (counted !== undefined) return counted;
    const sources = this.incoming();
    const listed = this.listed();
    return sources !== undefined && listed?.address === framesUrl(sources) ? listed.count : undefined;
  });

  /** Stack: the algorithm that suits the frames arriving, beside `rejection`, and what a rejection that takes no sigmas takes for its limits. */
  protected readonly notes = computed((): Readonly<Record<string, FieldNote>> => {
    if (!this.rejecting()) return {};
    const notes: Record<string, FieldNote> = {};
    const params = this.params();
    const refused = limitsRefused(params);
    if (refused !== undefined) {
      const { sigmaLow, sigmaHigh, what } = USUAL_LIMITS[refused];
      notes['sigmaLow'] = {
        text: `The step would fail: ${what}. ${sigmaLow} and ${sigmaHigh} are usual.`,
        action: {
          label: 'Use them',
          title: `Set the low limit to ${sigmaLow} and the high limit to ${sigmaHigh}`,
          run: () => this.apply(setParams(this.nodeId(), { ...params, sigmaLow, sigmaHigh }, 'Set the limits of the rejection')),
        },
      };
    }
    const frames = this.frameCount();
    if (frames === undefined) return notes;
    const options = STACK.fields.rejection.options;
    const label = (value: string): string => {
      const found = options.find((option) => option.value === value)?.label ?? value;
      // (the long names say more than a sentence needs: "Generalized extreme Studentized deviate (ESD)")
      return value === 'generalized' ? 'the generalized ESD test' : found;
    };
    const chosen = params[REJECTION];
    const { rejection, fits } = suggestedRejection(frames, chosen);
    const text = rejectionNote(frames, chosen, label);
    notes[REJECTION] =
      rejection === undefined || fits
        ? { text }
        : {
            text,
            action: {
              label: 'Choose by the number of frames',
              title: 'Set Rejection to the choice by the number of frames, which sets its own limits',
              run: () => this.apply(setParam(this.nodeId(), REJECTION, 'auto')),
            },
          };
    return notes;
  });

  constructor() {
    super();
    // the frames are listed (not counted) only where counting cannot tell: several lines into the step
    effect((onCleanup) => {
      if (!this.rejecting() || this.stepStatuses.arrivingCount(this.path(), FRAMES) !== undefined) return;
      const sources = this.incoming();
      if (sources === undefined || sources.length < 2) return;
      const address = framesUrl(sources);
      if (this.listed()?.address === address) return;
      let current = true;
      onCleanup(() => (current = false));
      apiGet(isFrameList, address).then(
        (list) => {
          if (current) this.listed.set({ address, count: list.frames.length });
        },
        () => undefined, // (no suggestion then: the number is not known)
      );
    });
  }

  protected view(which: 'in' | 'out'): void {
    const sources = which === 'in' ? this.incoming() : this.outgoing();
    if (sources === undefined) return;
    const label = which === 'in' ? `Frames arriving at ${this.name()}` : `Frames given by ${this.name()}`;
    this.viewing.set({ sources, label });
  }
}
