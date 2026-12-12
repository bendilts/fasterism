import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import {
  linearities,
  linearityIssues,
  linearityOn,
  linearityWarnings,
  pictureKindOn,
  settingNotes,
  type Linearity,
  type SettingNote,
} from '@fasterism/shared/execution/linearity';
import { arrivingAt, flatten, shownOn, sourcesBehind, stepsBehind, type Shown } from '@fasterism/shared/execution/plan';
import { importedRecord } from '@fasterism/shared/execution/sharing';
import { attemptWarnings, type AttemptWarning } from '@fasterism/shared/execution/warnings';
import { besideTheImage } from '@fasterism/shared/workflow/carried';
import { starWarnings } from '@fasterism/shared/execution/stars';
import { compressedWarnings } from '@fasterism/shared/execution/compressed';
import { flatKindIssues, type KindIssue } from '@fasterism/shared/workflow/kinds';
import {
  fullPictureUrl,
  isFinished,
  isOutcome,
  isStepStatusList,
  outputUrl,
  previewUrl,
  type FrameSource,
  type StepRecord,
  type StepStatusRequest,
} from '@fasterism/shared/generation';
import { psfMeasurementsOf } from '@fasterism/shared/execution/measuredpsf';
import type { PsfResults, StepResults } from '@fasterism/shared/execution/results';
import { JPEG } from '@fasterism/shared/tool/custom';
import type { NodeId, OutputPortId } from '@fasterism/shared/workflow/ids';
import { apiPost } from '../api';
import { entry } from '../workflow/lookup';
import { arrivingLive, drafted, liveChain, liveFollowers, type LiveChain, type LiveWorkflow } from '../workflow/steps/live-arriving';
import { WorkflowStore } from '../workflow/workflow-store';
import { Generations } from './generations';
import type { DotStatus } from './status-dot';

/** What the dot of a step on the canvas shows, and says when pointed at. */
export interface CanvasStatus {
  readonly status: Exclude<DotStatus, 'pending' | 'cached'>;
  readonly label: string;
}

/** What a step on the canvas shows of its last run, under its ports. Empty where there has been none as the step is now. */
export interface StepDisplay {
  /** The status lines: the step's own, or for a composite those of the steps its "Status to display" step names. */
  readonly lines: readonly {
    readonly text: string;
    /** The line is why the step failed. */
    readonly failed: boolean;
    /**
     * The line is a warning about what the step is brought (an image of the kind its tool is not meant for by
     * convention, a Select by header that picked none of the files given it, a Calibrate without flats):
     * said, and in the way of nothing.
     */
    readonly warning?: true;
    /** The line, after the name of the step that reported it. */
    readonly title: string;
  }[];
  /** The picture of the image it gave: its own first one, or for a composite the one its "Image to display" step names. */
  readonly image:
    | {
        readonly url: string;
        /** The picture's id (previewUrl): the content hash of the image, which "Open in Siril" opens. */
        readonly id: string;
        readonly alt: string;
        /** What a click on the picture opens: a bigger picture of the image, or the image itself where a browser shows it (a JPEG step's). */
        readonly full: string;
        /** The picture of the image at its own size, to look closely at (fullPictureUrl); absent where `full` is the image itself. */
        readonly original?: string;
        /** The image is linear, and this picture of it was stretched for the screen (StretchedPictures): said on the picture. */
        readonly linear?: true;
      }
    | undefined;
  /**
   * The pictures of each of its outputs that gave an image, in the order of its ports, on a step that gave more
   * than one (the starless image and the stars, a corrected image and its model, the three channels): what the
   * step can show in place of `image` (the first of them), one at a time. Absent where there is one or none.
   */
  readonly pictures?: readonly StepPicture[];
  /**
   * The step can show a picture once it is generated: what it shows the image of is an output that gives one
   * image (not a set of files, and not a document such as a write-up). The room for the picture is kept on such a step also while there is none, so that the step is as
   * tall before it is generated as after.
   */
  readonly expectsImage: boolean;
  /**
   * The step that gave the picture was run over a set (FlatStep.mapped): what it gave on each output is a set,
   * and the picture is of the first image of it (by the order of a set: its files' content hashes).
   */
  readonly firstOfSet?: true;
}

/** The picture of one output of a step. */
export interface StepPicture {
  readonly port: OutputPortId;
  /** The output's name, to choose it by. */
  readonly label: string;
  readonly url: string;
  /** As in StepDisplay.image. */
  readonly id: string;
  readonly alt: string;
  readonly full: string;
  readonly original?: string;
  /** As in StepDisplay.image. */
  readonly linear?: true;
}

/** The pictures of the image arriving on an input of a step (StepStatuses.arrivingPicture), as StepDisplay.image has them. */
export interface ArrivingPicture {
  readonly url: string;
  readonly full: string;
  readonly original: string;
  readonly linear?: true;
}

/** The PSF measured on the image a step works on (StepStatuses.measuredPsf), or why there is none to show. */
export type MeasuredPsf =
  /** Nothing is connected to the step's Image. */
  | { readonly state: 'unconnected' }
  /** No Measure PSF step is on the same image. */
  | { readonly state: 'none' }
  /** One is, `label`, but has not measured it as it is now (not generated, generating, or failed). */
  | { readonly state: 'not-generated'; readonly label: string }
  | { readonly state: 'measured'; readonly results: PsfResults; readonly label: string };

/** How long after a question about fingerprints went unanswered, with the server still connected, it is asked again. */
export const ASK_AGAIN_MS = 5000;

const NOTHING: Shown = { status: [], image: undefined };

/** One step that does something: where it stands, and the line it reported. */
type FlatStatus = Pick<CanvasStatus, 'status'> & { readonly message: string | null };

const STALE: FlatStatus = { status: 'stale', message: null };

/** Which status a step that stands for several (a composite) shows: the first of these that one of them has. */
const PRECEDENCE = ['working', 'queued', 'error', 'stale', 'completed', 'skipped'] as const;

const LABEL: Readonly<Record<CanvasStatus['status'], string>> = {
  stale: 'Not generated as it is now',
  queued: 'Waiting to be generated',
  working: 'Generating',
  completed: 'Generated',
  skipped: 'Skipped: nothing to work on',
  error: 'Failed',
};

/** A step whose result a live picture can be of, while the settings of a step before it are changed (StepStatuses.liveFollowers). */
export interface LiveTarget {
  readonly path: readonly NodeId[];
  readonly port: OutputPortId;
  /** Its name, after the names of the composites it is inside of. */
  readonly name: string;
  /** How many steps are drawn for it, the one whose settings change included. */
  readonly steps: number;
}

/**
 * The generation status of every step of the workflow as it is now, for the dots on the canvas.
 *
 * A step is known by its fingerprint (shared/src/execution/fingerprint.ts), which stands for the step and
 * everything upstream of it. Its status is how the last attempt at that fingerprint ended, so an edit to the
 * step or to anything before it, which gives it another fingerprint, leaves it with no attempt at all: stale,
 * the grey dot. Undoing the edit gives it the old fingerprint back, and the old status with it.
 *
 * Where the attempts come from: the server remembers them next to its cache and is asked about the
 * fingerprints on show (when a workflow is opened, and whenever an edit makes new ones), and the generations
 * it sends say how each of their steps is doing as it happens. A step that is waiting or being worked on in a
 * generation that is not finished shows that instead.
 */
@Injectable({ providedIn: 'root' })
export class StepStatuses {
  private readonly store = inject(WorkflowStore);
  private readonly generations = inject(Generations);

  /** The last attempt at each fingerprint, as far as is known here. */
  readonly #records = signal<ReadonlyMap<string, StepRecord>>(new Map());
  /** The fingerprints the server has been asked about on this connection. */
  #asked = new Set<string>();
  /** Counted up to have what is not known yet asked about once more. */
  readonly #again = signal(0);

  /** The steps of what is shown that do something, composites taken apart, and the fingerprint of each. */
  private readonly flat = computed(() => {
    const steps = flatten(this.store.shown());
    return { steps, prints: fingerprints(steps) };
  });

  /** What each step gives, linear or stretched, as far as the workflow says; and the inputs brought the kind their tool is not made for. */
  private readonly kinds = computed(() => linearities(this.flat().steps));
  // (and those brought a set of files where they take one: shared/src/workflow/kinds.ts)
  private readonly mistakes = computed((): readonly KindIssue[] => [
    ...flatKindIssues(this.flat().steps),
    ...linearityIssues(this.flat().steps, this.kinds()),
  ]);
  /** The inputs brought the other kind than their tool is meant for by convention: warnings, which change nothing else. */
  // (and those meant for a starless image brought one with its stars: shared/src/execution/stars.ts)
  // (and those of a step that works on its image brought a JPEG: shared/src/execution/compressed.ts)
  private readonly warnings = computed(() => [
    ...linearityWarnings(this.flat().steps, this.kinds()),
    ...starWarnings(this.flat().steps),
    ...compressedWarnings(this.flat().steps),
  ]);
  /** The settings that say the other kind of image arrives than does (the star removal's “Linear image”). */
  private readonly notes = computed(() => settingNotes(this.flat().steps, this.kinds()));

  /**
   * The last attempt at each fingerprint as it counts: what the server knows, and of a step that came with a
   * shared workflow what the step says of its run where it was made, which is never run here (docs/sharing.md).
   */
  private readonly records = computed((): ReadonlyMap<string, StepRecord> => {
    const { steps, prints } = this.flat();
    let records: Map<string, StepRecord> | undefined;
    for (const [id, step] of steps) {
      if (step.node.imported === undefined) continue;
      records ??= new Map(this.#records());
      records.set(prints.get(id) ?? '', importedRecord(step.node.imported));
    }
    return records ?? this.#records();
  });

  /** Whether a step of what is shown, named by its path, came with a shared workflow: it, or all that it stands for. */
  imported(path: readonly NodeId[]): boolean {
    // (where the whole document is only looked at, the viewer, no step is told from another by it)
    if (this.store.locked()) return false;
    const { steps } = this.flat();
    try {
      const { wanted } = stepsBehind(this.store.shown(), path, steps);
      return wanted.length > 0 && wanted.every((id) => steps.get(id)?.node.imported !== undefined);
    } catch {
      return false;
    }
  }

  /** Whether a step of what is shown, named by its path, is or holds a step that came with a shared workflow: what sets it would change one. */
  holdsImported(path: readonly NodeId[]): boolean {
    if (this.store.locked()) return false;
    const { steps } = this.flat();
    try {
      return stepsBehind(this.store.shown(), path, steps).wanted.some((id) => steps.get(id)?.node.imported !== undefined);
    } catch {
      return false;
    }
  }

  /** By the id of the flat step. */
  private readonly byStep = computed((): ReadonlyMap<string, FlatStatus> => {
    const active = new Map<string, 'working' | 'queued'>();
    for (const generation of this.generations.generations()) {
      if (isFinished(generation)) continue;
      for (const step of generation.steps) {
        if (step.status === 'working') active.set(step.fingerprint, 'working');
        else if (step.status === 'pending' && !active.has(step.fingerprint)) active.set(step.fingerprint, 'queued');
      }
    }
    const records = this.records();
    const statuses = new Map<string, FlatStatus>();
    const { steps } = this.flat();
    for (const [id, print] of this.flat().prints) {
      const record = records.get(print);
      // (a step that came with a shared workflow is done, and a generation only passes it by)
      // (but for the moment it fetches a file that did not come with the workflow, which it says)
      const doing = steps.get(id)?.node.imported === undefined || active.get(print) === 'working' ? active.get(print) : undefined;
      if (doing) statuses.set(id, { status: doing, message: null });
      else if (record) statuses.set(id, { status: record.status === 'cached' ? 'completed' : record.status, message: record.message });
      else statuses.set(id, STALE);
    }
    return statuses;
  });

  /** The last attempt at each step as it is now, by the id of the flat step. */
  /**
   * What the checks of the workflow read (shared/src/execution/checks.ts, docs/checks.md): its steps, what the
   * workflow says each gives, and the last attempt at each as it is now.
   */
  readonly forChecks = computed(() => ({ steps: this.flat().steps, kinds: this.kinds(), attempts: this.attempts() }));

  private readonly attempts = computed((): ReadonlyMap<string, StepRecord> => {
    const records = this.records();
    const attempts = new Map<string, StepRecord>();
    for (const [id, print] of this.flat().prints) {
      const record = records.get(print);
      if (record) attempts.set(id, record);
    }
    return attempts;
  });

  /**
   * What the last attempts say read together: a Select by header given files that picked none, a Calibrate that
   * went on without the master flat that never came (execution/warnings.ts). Said on the step and on every
   * composite it is inside of, as the warnings of the kinds are.
   */
  private readonly attemptWarnings = computed((): readonly AttemptWarning[] => {
    const attempts = this.attempts();
    return attemptWarnings(this.flat().steps, (id) => attempts.get(id));
  });

  constructor() {
    // what the generations say about their steps is kept: the history can be cleared, the statuses stay
    effect(() => {
      const found = new Map<string, StepRecord>();
      for (const generation of this.generations.generations()) {
        for (const step of generation.steps) {
          if (isOutcome(step.status) && step.finishedAt !== null) {
            found.set(step.fingerprint, {
              status: step.status,
              message: step.message,
              at: step.finishedAt,
              ...(step.images ? { images: step.images } : {}),
              ...(step.stretched ? { stretched: step.stretched } : {}),
              ...(step.counts ? { counts: step.counts } : {}),
              ...(step.outputs === undefined ? {} : { outputs: step.outputs }),
              ...(step.results === undefined ? {} : { results: step.results }),
              ...(step.log === undefined ? {} : { log: step.log }),
            });
          }
        }
      }
      untracked(() => this.learn(found));
    });
    // and the server is asked about every fingerprint on show that it has not been asked about yet
    effect(() => {
      this.#again();
      if (!this.generations.connected()) {
        this.#asked = new Set(); // on the next connection it may be another server, or know more
        return;
      }
      const unknown = [...new Set(this.flat().prints.values())].filter((print) => !this.#asked.has(print));
      if (unknown.length > 0) void this.ask(unknown);
    });
  }

  /**
   * The status of a step of what is shown, named by its path (the composites it is inside of, then the step).
   * A composite step stands for everything inside it, an Input or Output step of one for what it leads to,
   * exactly as when it is generated.
   */
  of(path: readonly NodeId[]): CanvasStatus {
    let wanted: readonly string[] = [];
    try {
      wanted = stepsBehind(this.store.shown(), path, this.flat().steps).wanted;
    } catch {
      // not a step of the workflow (any more)
    }
    // a step that is brought the wrong kind of image is not generated: that is what is wrong with it, whatever it did before
    const mistake = this.mistakes().find((issue) => wanted.includes(issue.step));
    if (mistake) return { status: 'error', label: `Cannot be generated: ${mistake.message}` };
    const statuses = wanted.map((id) => this.byStep().get(id) ?? STALE);
    const status = PRECEDENCE.find((candidate) => statuses.some((step) => step.status === candidate)) ?? 'stale';
    const message = statuses.find((step) => step.status === status && step.message !== null)?.message;
    if (statuses.length > 1 && status === 'stale' && statuses.some((step) => step.status !== 'stale')) {
      return { status, label: 'Not all of it is generated as it is now' };
    }
    if (status === 'skipped') return { status, label: message ? `Skipped: ${message}` : LABEL.skipped };
    return { status, label: message ? `${LABEL[status]}: ${message}` : LABEL[status] };
  }

  /**
   * What a step of what is shown, named by its path, shows of its run (`shownOn` says of which steps): the
   * lines and the picture of the last attempts at those steps as they are now. So an edit that makes a step
   * stale also takes these off it, and nothing is shown that the cache does not stand for.
   */
  shown(path: readonly NodeId[]): StepDisplay {
    let shown = NOTHING;
    try {
      shown = shownOn(this.store.shown(), path);
    } catch {
      // not a step of the workflow (any more)
    }
    const { steps } = this.flat();
    const attempts = this.attempts();
    const wrong = this.mistakesBehind(path).map((issue) => ({ text: issue.message, failed: true, title: issue.message }));
    const warned = [...this.behind(path, this.warnings()), ...this.behind(path, this.attemptWarnings())].map((issue) => ({
      text: issue.message,
      failed: false,
      warning: true as const,
      title: `Warning: ${issue.message}`,
    }));
    const lines = shown.status.flatMap((id) => {
      const record = attempts.get(id);
      if (!record?.message) return [];
      const name = steps.get(id)?.label ?? '';
      return [{ text: record.message, failed: record.status === 'error', title: `${name}: ${record.message}` }];
    });

    let image: StepDisplay['image'];
    let pictures: StepPicture[] | undefined;
    let expectsImage = false;
    let firstOfSet = false;
    if (shown.image) {
      const { step, port } = shown.image;
      firstOfSet = steps.get(step)?.mapped !== undefined;
      const record = attempts.get(step);
      const images = record?.images ?? {};
      const tool = steps.get(step)?.tool;
      const outputs = tool?.outputs ?? [];
      // (the engine makes a picture of the image that leaves on an output of the kind `file`, and of nothing else: previews.ts)
      expectsImage = outputs.some((output) => (port === undefined || output.id === port) && output.kind === 'file' && !output.notImage);
      const given = outputs.filter((output) => (port === undefined || output.id === port) && Object.hasOwn(images, output.id));
      const all = given.flatMap((from): StepPicture[] => {
        const id = images[from.id];
        if (id === undefined) return [];
        const whole = tool?.id === JPEG.id && record?.outputs !== undefined ? outputUrl(record.outputs, from.id) : undefined;
        const url = previewUrl(id);
        return [
          {
            port: from.id,
            label: from.label,
            url,
            id,
            alt: `${steps.get(step)?.label ?? ''}: ${from.label}${firstOfSet ? ' (the first image of the set)' : ''}`,
            full: whole ?? previewUrl(id, true),
            ...(whole === undefined ? { original: fullPictureUrl(id) } : {}),
            ...(record?.stretched?.includes(from.id) ? { linear: true as const } : {}),
          },
        ];
      });
      const [first] = all;
      if (first)
        image = {
          url: first.url,
          id: first.id,
          alt: first.alt,
          full: first.full,
          ...(first.original === undefined ? {} : { original: first.original }),
          ...(first.linear ? { linear: true as const } : {}),
        };
      if (all.length > 1) pictures = all;
    }
    return {
      lines: [...wrong, ...warned, ...lines],
      image,
      expectsImage,
      ...(pictures ? { pictures } : {}),
      ...(firstOfSet && image ? { firstOfSet: true as const } : {}),
    };
  }

  /** The inputs of the steps a step of what is shown stands for that are brought the kind of image their tool is not made for. */
  private mistakesBehind(path: readonly NodeId[]): KindIssue[] {
    return this.behind(path, this.mistakes());
  }

  /** Of `issues`, those of the steps a step of what is shown stands for. */
  private behind<T extends { readonly step: string }>(path: readonly NodeId[], issues: readonly T[]): T[] {
    if (issues.length === 0) return [];
    try {
      const { wanted } = stepsBehind(this.store.shown(), path, this.flat().steps);
      return issues.filter((issue) => wanted.includes(issue.step));
    } catch {
      return []; // not a step of the workflow (any more)
    }
  }

  /** What is wrong with the lines that end on an input of a step that does something itself, if they bring it the kind of image it is not made for. */
  mistakeOn(path: readonly NodeId[], port: string): string | undefined {
    const id = path.join('/');
    return this.mistakes().find((issue) => issue.step === id && issue.port === port)?.message;
  }

  /** The warning on the lines that end on an input of a step that does something itself, if they bring it the kind of image it is not meant for by convention. */
  warningOn(path: readonly NodeId[], port: string): string | undefined {
    const id = path.join('/');
    return this.warnings().find((issue) => issue.step === id && issue.port === port)?.message;
  }

  /** The settings of a step that does something itself that say the other kind of image arrives than does. */
  settingNotesOn(path: readonly NodeId[]): readonly SettingNote[] {
    const id = path.join('/');
    return this.notes().filter((note) => note.step === id);
  }

  /** Whether what arrives on an input of a step is linear or stretched, as far as the workflow says. */
  arrivingKind(path: readonly NodeId[], port: string): Linearity {
    const inputs = this.flat().steps.get(path.join('/'))?.inputs ?? {};
    const sources = entry(inputs, port) ?? [];
    const kinds = new Set(sources.map((source) => linearityOn(this.flat().steps, this.kinds(), source)));
    const [only] = kinds;
    return kinds.size === 1 && only !== undefined ? only : 'unknown';
  }

  /**
   * Where the file that a step of what is shown, named by its path, gave on one of its outputs is to be had,
   * whole: only for a step that does something itself and is generated as it is now.
   */
  output(path: readonly NodeId[], port: string): string | undefined {
    const record = this.attempts().get(path.join('/'));
    if (record?.outputs === undefined || (record.status !== 'completed' && record.status !== 'cached')) return undefined;
    return outputUrl(record.outputs, port);
  }

  /**
   * The outputs that bring a step of what is shown its files on one input, each as what it gave at its last
   * attempt as it is now: what the server lists the frames arriving there from (framesUrl). Undefined if nothing
   * is connected, or if one of them has not been generated as it is now or gave nothing that is kept (a Files
   * step, which reads its folder anew every time).
   */
  arrivingFrom(path: readonly NodeId[], port: string): readonly FrameSource[] | undefined {
    const inputs = this.flat().steps.get(path.join('/'))?.inputs ?? {};
    const sources = entry(inputs, port) ?? [];
    const from: FrameSource[] = [];
    for (const source of sources) {
      const record = this.attempts().get(source.step);
      if (record?.outputs === undefined || (record.status !== 'completed' && record.status !== 'cached')) return undefined;
      from.push({ outputs: record.outputs, port: source.port });
    }
    return from.length > 0 ? from : undefined;
  }

  /**
   * What a step of what is shown, named by its path, gave on one of its outputs at its last attempt as it is
   * now, as a source to list frames from (framesUrl): only for a step that does something itself, is generated
   * as it is now, and whose files the cache keeps.
   */
  gave(path: readonly NodeId[], port: string): FrameSource | undefined {
    const record = this.attempts().get(path.join('/'));
    if (record?.outputs === undefined || (record.status !== 'completed' && record.status !== 'cached')) return undefined;
    return { outputs: record.outputs, port };
  }

  /**
   * What the last attempt at a step of what is shown, named by its path, measured (execution/results.ts): only
   * for a step that does something itself, is generated as it is now, and whose run reported any.
   */
  results(path: readonly NodeId[]): StepResults | undefined {
    const record = this.attempts().get(path.join('/'));
    return record?.status === 'completed' || record?.status === 'cached' ? record.results : undefined;
  }

  /**
   * The PSF measured on the image a step of what is shown, named by its path, works on: by a Measure PSF step
   * whose Image is brought exactly what this step's Image is, composites taken apart (psfMeasurementsOf). Of
   * several, the first that has measured it as it is now; otherwise what is missing, for the step body to say.
   */
  measuredPsf(path: readonly NodeId[]): MeasuredPsf {
    const id = path.join('/');
    const step = this.flat().steps.get(id);
    if (!step || entry(step.inputs, 'in_image') === undefined) return { state: 'unconnected' };
    const measuring = psfMeasurementsOf(this.flat().steps, id);
    for (const other of measuring) {
      const results = this.results(other.path);
      if (results?.kind === 'psf') return { state: 'measured', results, label: other.label };
    }
    const [first] = measuring;
    return first ? { state: 'not-generated', label: first.label } : { state: 'none' };
  }

  /**
   * The input a step of what is shown that does something itself is run over, named by its path: the mappable
   * input on which a set arrives (FlatStep.mapped). Undefined for a step that is run once.
   */
  mappedOver(path: readonly NodeId[]): string | undefined {
    return this.flat().steps.get(path.join('/'))?.mapped;
  }

  /**
   * How many files arrive on an input of a step of what is shown, as far as the counts of what is connected to
   * it say: undefined unless exactly one output is connected there and it has been generated (or skipped) as it
   * is now (of several, a file that two of them give arrives once and cannot be told apart by counting; the
   * frames themselves are listed by framesUrl(arrivingFrom(...))).
   */
  arrivingCount(path: readonly NodeId[], port: string): number | undefined {
    const inputs = this.flat().steps.get(path.join('/'))?.inputs ?? {};
    const [source, ...more] = entry(inputs, port) ?? [];
    if (!source || more.length > 0) return undefined;
    const record = this.attempts().get(source.step);
    // (a step that was skipped gave nothing, and says so: its counts are 0)
    if (record?.status === 'error' || record?.counts === undefined) return undefined;
    return Object.hasOwn(record.counts, source.port) ? record.counts[source.port] : undefined;
  }

  /**
   * Where the picture of the one image arriving on an input of a step is: what the output connected there gave
   * at its last attempt as it is now. Undefined if nothing or more than one thing is connected, if what is
   * upstream has not been generated as it is now, or if it gave no image there.
   */
  arriving(path: readonly NodeId[], port: string): string | undefined {
    const inputs = this.flat().steps.get(path.join('/'))?.inputs ?? {};
    const [source, ...more] = entry(inputs, port) ?? [];
    if (!source || more.length > 0) return undefined;
    const image = entry(this.attempts().get(source.step)?.images ?? {}, source.port);
    return image === undefined ? undefined : previewUrl(image);
  }

  /**
   * Where the pictures of the images a step's result is made of are: of a step (a composite too, by what
   * arrives on its own ports), what each output with a line to an input that is not beside the image (a mask,
   * a reference: carried.ts `besideTheImage`) gave at its last attempt as it is now, each once. Those that gave
   * no image there, or have not been generated as they are now, are left out. What the health of the step's
   * picture is held against (workflow/node-frame.ts).
   */
  madeOf(path: readonly NodeId[]): string[] {
    let arriving: Map<string, readonly { readonly step: string; readonly port: OutputPortId }[]>;
    try {
      arriving = arrivingAt(this.store.shown(), path);
    } catch {
      // not a step of the workflow (any more)
      return [];
    }
    const tool = this.flat().steps.get(path.join('/'))?.node.tool ?? '';
    const attempts = this.attempts();
    const pictures = [...arriving]
      .filter(([port]) => !besideTheImage(tool, port))
      .flatMap(([, sources]) => sources)
      .flatMap((source) => {
        const image = entry(attempts.get(source.step)?.images ?? {}, source.port);
        return image === undefined ? [] : [previewUrl(image)];
      });
    return [...new Set(pictures)];
  }

  /**
   * As `arriving`, the pictures of that image at every size a step's own picture has (StepDisplay.image): the
   * small one, the bigger one and the one at its own size, and whether it is linear and was stretched for the
   * screen. What the dialog that shows a step's picture large shows while it is held (PictureModal `before`).
   */
  arrivingPicture(path: readonly NodeId[], port: string): ArrivingPicture | undefined {
    const inputs = this.flat().steps.get(path.join('/'))?.inputs ?? {};
    const [source, ...more] = entry(inputs, port) ?? [];
    if (!source || more.length > 0) return undefined;
    const record = this.attempts().get(source.step);
    const image = entry(record?.images ?? {}, source.port);
    if (image === undefined) return undefined;
    return {
      url: previewUrl(image),
      full: previewUrl(image, true),
      original: fullPictureUrl(image),
      ...(record?.stretched?.includes(source.port) ? { linear: true as const } : {}),
    };
  }

  /**
   * As `arriving`, and where the step before has not been generated as it is now but can be worked out in the
   * browser from what arrives at it in turn (a stretch: steps/sketch/stages.ts), the address of the image worked
   * out live in its place (steps/live-arriving.ts), which PictureData answers for as for a picture. Not an
   * address to show as a picture or to ask the server about.
   */
  arrivingLive(path: readonly NodeId[], port: string): string | undefined {
    return arrivingLive(this.liveWorkflow(), path.join('/'), port);
  }

  /** What live-arriving.ts is told of the workflow shown: its steps, their pictures, and which are generated as they are now. */
  private liveWorkflow(): LiveWorkflow {
    const { steps } = this.flat();
    const attempts = this.attempts();
    return {
      steps,
      picture: (source) => {
        const image = entry(attempts.get(source.step)?.images ?? {}, source.port);
        return image === undefined ? undefined : previewUrl(image);
      },
      generated: (step) => {
        const status = attempts.get(step)?.status;
        return status === 'completed' || status === 'cached';
      },
      kind: (source) => pictureKindOn(steps, this.kinds(), source),
    };
  }

  /**
   * What an output of a step (named by its path) gives while settings are being changed, as steps to draw live
   * (live-arriving.ts `liveChain`): with `drafts` in place of the settings of the steps they name (by path
   * joined with "/": the settings that differ, or none for a step that is only to count as changed), those
   * steps and every one from them to this, generated or not, applied one after the other to the image arriving
   * at the first. Undefined unless the step is one of them or comes after one, and each on the way can be worked
   * out live (steps/sketch/stages.ts). What a composite's picture of its result, following a setting it shows,
   * is drawn from.
   */
  liveGiving(
    path: readonly NodeId[],
    port: OutputPortId,
    drafts: ReadonlyMap<string, Readonly<Record<string, unknown>>>,
  ): LiveChain | undefined {
    return liveChain(drafted(this.liveWorkflow(), drafts), { step: path.join('/'), port });
  }

  /**
   * The steps after a step (named by its path) whose result follows that step's settings live, the nearest
   * first (live-arriving.ts `liveFollowers`): what the live picture beside the step can be of, in place of the
   * step's own result. Each with its path and port, as `liveGiving` takes them, and its name.
   */
  liveFollowers(path: readonly NodeId[]): readonly LiveTarget[] {
    const workflow = this.liveWorkflow();
    return liveFollowers(workflow, path.join('/')).flatMap((follower) => {
      const step = workflow.steps.get(follower.step);
      return step ? [{ path: step.path, port: follower.port, name: step.label, steps: follower.steps }] : [];
    });
  }

  /**
   * How many files were sent along the lines from an output of a step of what is shown, named by its path: what
   * the step gave there at its last attempt as it is now. An output of a composite step, or of the Input step of
   * one, stands for the outputs it leads to, and sends what those gave together (a file that two of them gave
   * is counted for each, though it arrives once). Undefined unless all of that has been generated as it is now.
   */
  sent(path: readonly NodeId[], port: OutputPortId): number | undefined {
    let total = 0;
    try {
      const sources = sourcesBehind(this.store.shown(), path, port);
      if (sources.length === 0) return undefined;
      for (const source of sources) {
        const record = this.attempts().get(source.step);
        const counts = record?.status === 'error' ? undefined : record?.counts;
        if (!counts || !Object.hasOwn(counts, source.port)) return undefined;
        total += counts[source.port] ?? 0;
      }
    } catch {
      return undefined; // not a step of the workflow (any more)
    }
    return total;
  }

  private async ask(prints: readonly string[]): Promise<void> {
    const asked = this.#asked;
    for (const print of prints) asked.add(print);
    const request: StepStatusRequest = { fingerprints: [...prints] };
    try {
      const { statuses } = await apiPost(isStepStatusList, '/api/steps/statuses', request);
      this.learn(new Map(Object.entries(statuses)));
    } catch {
      // Not answered, so not asked. If the connection has gone, everything is asked about when it is back (the
      // effect above); if it is still there, these are asked about again in a moment, and with any change.
      for (const print of prints) asked.delete(print);
      if (asked === this.#asked && this.generations.connected()) {
        setTimeout(() => this.#again.update((count) => count + 1), ASK_AGAIN_MS);
      }
    }
  }

  /** Takes in attempts heard of. Of two for one fingerprint the later one counts, whichever was heard of first. */
  private learn(found: ReadonlyMap<string, StepRecord>): void {
    const records = new Map(this.#records());
    let changed = false;
    for (const [print, record] of found) {
      const known = records.get(print);
      if (known && known.at >= record.at) continue;
      records.set(print, record);
      changed = true;
    }
    if (changed) this.#records.set(records);
  }
}
