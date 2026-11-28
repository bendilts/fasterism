import { computed, DestroyRef, Directive, effect, inject, signal, untracked, type Signal } from '@angular/core';
import {
  framesUrl,
  isFrameList,
  isPictureSize,
  pictureSizeUrl,
  previewUrl,
  type FrameList,
  type FrameSource,
} from '@fasterism/shared/generation';
import {
  isRealPreview,
  type AbandonPreviewRequest,
  type PreviewRegion,
  type RealPreviewDone,
  type RealPreviewRequest,
} from '@fasterism/shared/realpreview';
import type { FieldDefinition } from '@fasterism/shared/tool/field';
import { holds } from '@fasterism/shared/tool/layout';
import { findTool } from '@fasterism/shared/tool/registry';
import {
  centreBox,
  fittedBox,
  layeredSetting,
  realPreviewOf,
  REDUCED_SIZE,
  reductionFactor,
  scaledSetting,
  type ImageSize,
  type PreviewBox,
  type PreviewForm,
  type PreviewOverlaySpec,
  type RealPreviewSpec,
} from '@fasterism/shared/tool/realpreview';
import { isObject } from '@fasterism/shared/validator';
import { insideComposite, setParam, type WorkflowEdit } from '@fasterism/shared/workflow/edit';
import type { ReadonlyStepNode } from '@fasterism/shared/workflow/graph';
import type { NodeId } from '@fasterism/shared/workflow/ids';
import type { ReadonlyWorkflow } from '@fasterism/shared/workflow/workflow';
import { apiGet, apiPost, errorMessage } from '../../../api';
import { WorkflowFile } from '../../../files/workflow-file';
import { frameHash } from '../../../frames/frame-chooser';
import { entry } from '../../lookup';
import { PreviewedStep } from '../../previewed-step';
import { PreviewRegions } from './preview-regions';
import { sameBox } from './region';

/** How long the settings have to hold still before the preview is run again: a number typed in is several changes. */
export const RERUN_DELAY = 300;

/** How many previews a step remembers here, for going back to without asking. */
const REMEMBERED = 24;

const isNothing = isObject({});

/** A frame of a set, as GET framesUrl lists it. */
export type SetFrame = FrameList['frames'][number];

/** The image arriving at the step, as far as the preview needs it. */
export type PreviewSource =
  /** Nothing arrives that could be previewed: nothing is connected, or what is before the step is not generated as it is now. */
  | { readonly state: 'none' }
  | { readonly state: 'loading' }
  /** Its picture is there, but not how large the image is (a picture from before sizes were kept). */
  | { readonly state: 'unsized' }
  | {
      readonly state: 'ready';
      /** Where the small picture of the image is. */
      readonly picture: string;
      readonly size: ImageSize;
      /** For one frame of a set: its content hash. */
      readonly frame: string | undefined;
      /** For one frame of a set: the name of its file. */
      readonly name?: string;
    };

/** How the preview is doing. */
export type PreviewProgress =
  | { readonly kind: 'idle' }
  /** Asked for, and not answered yet: waiting for the engine's worker, or being worked on by it. */
  | { readonly kind: 'running' }
  | { readonly kind: 'failed'; readonly message: string }
  /** Stopped by the user: not run again until asked. */
  | { readonly kind: 'stopped' };

/** A setting counted in pixels that the reduced form runs with another value of. */
export interface ScaledSetting {
  readonly label: string;
  /** What the step has it at, and what the preview runs with. */
  readonly from: number;
  readonly to: number;
}

/**
 * What the preview panel (RealPreview) shows and does: everything of a step's real preview, by the step body
 * that has it (RealPreviewedStep). A body hands it to the panel whole: `<app-real-preview [of]="preview" />`.
 */
export interface RealPreviewModel {
  /** How the step's tool is previewed. Undefined for a step whose tool has no real preview. */
  readonly spec: Signal<RealPreviewSpec | undefined>;
  /** What the tool is called. */
  readonly process: Signal<string>;
  readonly source: Signal<PreviewSource>;
  /**
   * The frames of the set whose frame is previewed, in the order of their positions in it (for a FrameChooser);
   * undefined while what arrives is no set (one image, or nothing), and until the frames are listed.
   */
  readonly frames: Signal<readonly SetFrame[] | undefined>;
  /** The content hash of the frame of the set previewed: the one chosen (chooseFrame), while it arrives, else the first. */
  readonly frame: Signal<string | undefined>;
  readonly form: Signal<PreviewForm>;
  /** The rectangle of the crop, a drag in progress included; undefined until the size of the image is known. */
  readonly box: Signal<PreviewBox | undefined>;
  /** By how much the reduced form reduces the image; 1 for a crop, and until the size of the image is known. */
  readonly factor: Signal<number>;
  /** The settings that the reduced form runs with another value of: counted in pixels, and so divided by `factor`. */
  readonly scaled: Signal<readonly ScaledSetting[]>;
  /** The last preview made, which stays while another is: see `stale`. */
  readonly result: Signal<RealPreviewDone | undefined>;
  /** `result` is not of the settings, the part and the image as they are now. */
  readonly stale: Signal<boolean>;
  readonly progress: Signal<PreviewProgress>;
  /** Where the preview cannot be trusted, in the form it is in. */
  readonly caution: Signal<string | undefined>;
  /** The pictures drawn here from two of the preview's (a mask over the image) that apply with the settings as they are. */
  readonly overlays: Signal<readonly PreviewOverlaySpec[]>;
  setForm(form: PreviewForm): void;
  /** Previews this frame of the set (its content hash) from now on: kept for the step, for the editor only (PreviewRegions). */
  chooseFrame(hash: string): void;
  /** A drag of the rectangle, as it goes; undefined when it is called off. */
  sketchBox(box: PreviewBox | undefined): void;
  /** The rectangle is now this. */
  setBox(box: PreviewBox): void;
  /** Runs the preview (again), as the settings are now. */
  run(): void;
  /** Stops the preview that is running: what the engine runs for it is ended. */
  stop(): void;
}

/** What is asked of the server for a preview, and what tells it from any other. */
interface Wanted {
  readonly identity: string;
  readonly region: PreviewRegion;
  readonly frame: string | undefined;
  /** Settings run with in place of the step's (RealPreviewedStep.previewOverrides). */
  readonly overrides: Readonly<Record<string, unknown>> | undefined;
}

/**
 * The workflow with the settings of the step at `path` (the composites it is inside of, then itself) changed:
 * what a preview with overrides is asked for with. Throws EditError for a value the field does not take.
 */
export function withPreviewSettings(
  workflow: ReadonlyWorkflow,
  path: readonly NodeId[],
  overrides: Readonly<Record<string, unknown>>,
): ReadonlyWorkflow {
  const id = path.at(-1);
  if (id === undefined) return workflow;
  const edit: WorkflowEdit = (inner) => ({
    workflow: Object.entries(overrides).reduce((changed, [field, value]) => setParam(id, field, value)(changed).workflow, inner),
    label: 'Preview',
  });
  return path.slice(0, -1).reduceRight((inner, composite) => insideComposite(composite, inner), edit)(workflow).workflow;
}

function sessionId(): string {
  // (randomUUID is there on a secure page only, which the service on another machine of the network is not)
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `s${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

/**
 * A step body with a real preview beside it: the step's own operation, run by the engine on a part of the
 * image arriving at the step (a rectangle of it at full resolution, or all of it reduced), with the step's
 * settings and mask, shown as before and after (docs/editor.md, "A real preview"). It is a PreviewedStep, so it
 * opens, closes and is hosted by a composite as every preview is; what is different is that the picture is not
 * worked out here. Which tools have one, and how, is `shared/src/tool/realpreview.ts`.
 *
 * The preview is run when it opens, and again whenever something it depends on has changed and held still for
 * a moment: a setting (a slider says so when the pointer comes up, not while it is dragged), the rectangle (when
 * its drag ends), the form, or the image arriving. A run that is overtaken is abandoned: the server drops it if
 * the worker has not started on it, and its answer is not waited for. What was shown stays, dimmed, until the
 * new pictures are there. Previews seen before are shown again without asking.
 *
 * Where the rectangle is, the form, and which frame of a set arriving is previewed (the first, until another
 * is chosen: `preview.frames`, `preview.chooseFrame`), is kept with the step for the editor only
 * (PreviewRegions), never in the step's settings: it changes nothing the engine identifies the step by.
 *
 * A body of this kind keeps to what PreviewedStep asks, and has the panel in its template:
 *
 *     @if (previewing()) {
 *       <aside class="preview"><app-real-preview [of]="preview" /></aside>
 *     }
 *
 * RealPreviewStep is that with the generic settings, and is what a tool gets that has no body of its own.
 */
@Directive()
export abstract class RealPreviewedStep<S extends ReadonlyStepNode = ReadonlyStepNode> extends PreviewedStep<S> {
  private readonly regions = inject(PreviewRegions);
  private readonly file = inject(WorkflowFile);
  private readonly session = sessionId();

  private readonly tool = computed(() => {
    const tool = findTool(this.step().tool);
    return tool && tool.kind !== 'composite' ? tool : undefined;
  });
  private readonly spec = computed(() => realPreviewOf(this.step().tool));

  /**
   * The input whose image is previewed: the tool's own, or else the set of frames it is run on (the server
   * does the same). Frames of a set too where the step is run over the set that arrives on its image
   * (StepStatuses.mappedOver): one of them is previewed, the first unless another is chosen.
   */
  private readonly sourcePort = computed((): { readonly id: string; readonly frames: boolean } | undefined => {
    const tool = this.tool();
    const wanted = this.spec()?.source ?? 'in_image';
    const mapped = this.mappedOver();
    for (const id of [wanted, 'in_frames']) {
      const port = tool?.inputs.find((candidate) => candidate.id === id);
      if (port && this.arrivingFrom(id) !== undefined) return { id, frames: port.kind === 'fileset' || mapped === id };
    }
    return undefined;
  });

  /**
   * Where the picture of the image arriving is had from, while the preview is open: one image's picture, or the
   * outputs a set of frames comes from. The same while the same arrives: an edit to the step makes new objects
   * of all of it, which must not have the picture fetched again (and the rectangle flicker).
   */
  private readonly sourceOf = computed(
    (): { readonly picture: string | undefined; readonly from: readonly FrameSource[] | undefined } => {
      const port = this.previewing() ? this.sourcePort() : undefined;
      return {
        picture: port && !port.frames ? this.arriving(port.id) : undefined,
        from: port?.frames ? this.arrivingFrom(port.id) : undefined,
      };
    },
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );

  private readonly source = signal<PreviewSource>({ state: 'none' });
  /** The frames of the set arriving, once listed. */
  private readonly frameList = signal<readonly SetFrame[] | undefined>(undefined);
  /** A drag of the rectangle in progress. */
  private readonly draft = signal<PreviewBox | undefined>(undefined);
  private readonly result = signal<RealPreviewDone | undefined>(undefined);
  /** What `result` is the preview of. */
  private readonly shownIdentity = signal<string | undefined>(undefined);
  private readonly progress = signal<PreviewProgress>({ kind: 'idle' });
  /** Counted up to run the preview again though nothing has changed. */
  private readonly again = signal(0);

  private readonly remembered = computed(() => this.regions.of(this.file.path(), this.path()));
  private readonly form = computed((): PreviewForm => {
    const forms = this.spec()?.forms ?? ['crop'];
    const remembered = this.remembered()?.form;
    return remembered !== undefined && forms.includes(remembered) ? remembered : forms[0];
  });
  /** The rectangle as it is kept, fitted to the image that arrives now. */
  private readonly keptBox = computed((): PreviewBox | undefined => {
    const source = this.source();
    if (source.state !== 'ready') return undefined;
    return fittedBox(this.remembered()?.box ?? centreBox(source.size), source.size, this.spec()?.cropMin);
  });
  /** The frame of the set that is previewed: the one chosen, while it arrives, else the first. The same while it is the same frame. */
  private readonly frameShown = computed(
    (): SetFrame | undefined => {
      const list = this.frameList();
      const chosen = this.remembered()?.frame;
      return list?.find((frame) => chosen !== undefined && frameHash(frame) === chosen) ?? list?.[0];
    },
    { equal: (a, b) => a?.picture === b?.picture && a?.name === b?.name },
  );
  private readonly reducedSize = computed(() => this.spec()?.reducedSize ?? REDUCED_SIZE);

  /** The step's settings as the workflow has them: a drag on the composite that hosts the body is not among them until it ends. */
  private readonly settings = computed(
    (): Readonly<Record<string, unknown>> => (entry(this.around()?.graph.nodes ?? {}, this.nodeId()) ?? this.step()).params,
  );

  /** What to ask for now, if the preview is open and there is something to preview. */
  private readonly wanted = computed((): Wanted | undefined => {
    const source = this.source();
    const tool = this.tool();
    if (!this.previewing() || !this.spec() || !tool || source.state !== 'ready') return undefined;
    const box = this.keptBox();
    const region: PreviewRegion | undefined =
      this.form() === 'crop' ? (box ? { kind: 'crop', ...box } : undefined) : { kind: 'reduced', size: this.reducedSize() };
    if (!region) return undefined;
    // everything the pictures depend on that can change here: the settings, the part, and what arrives on every input
    const arriving = tool.inputs.map((port) => [port.id, this.arrivingFrom(port.id) ?? null]);
    const overrides = this.previewOverrides();
    return {
      identity: JSON.stringify([this.settings(), overrides ?? null, region, source.frame ?? null, arriving]),
      region,
      frame: source.frame,
      overrides,
    };
  });

  /**
   * Settings the preview runs with in place of the step's own, for a view of the step that a body offers
   * (one layer of several alone): sent in the copy of the workflow the request carries, never
   * written to the step. Undefined for none. A body overrides this; it is read inside a computation, so the
   * signals it reads are followed.
   */
  protected previewOverrides(): Readonly<Record<string, unknown>> | undefined {
    return undefined;
  }

  /** The previews seen, by what they are of, the latest last. */
  private readonly seen = new Map<string, RealPreviewDone>();
  /** The request that is waited for. */
  private pending: object | undefined;

  /** Everything of the preview, for the panel. */
  protected readonly preview: RealPreviewModel = {
    spec: this.spec,
    process: computed(() => this.tool()?.name ?? 'the step'),
    source: this.source.asReadonly(),
    frames: this.frameList.asReadonly(),
    frame: computed(() => {
      const frame = this.frameShown();
      return frame && frameHash(frame);
    }),
    form: this.form,
    box: computed(() => this.draft() ?? this.keptBox()),
    factor: computed(() => {
      const source = this.source();
      return this.form() === 'reduced' && source.state === 'ready' ? reductionFactor(source.size, this.reducedSize()) : 1;
    }),
    scaled: computed(() => {
      const fields: Readonly<Record<string, FieldDefinition>> = this.tool()?.fields ?? {};
      const factor = this.preview.factor();
      if (factor === 1) return [];
      const counted = [
        ...(this.spec()?.scaled ?? []).map((id) => ({ id, layers: false })),
        ...(this.spec()?.layers ?? []).map((id) => ({ id, layers: true })),
      ];
      return counted.flatMap(({ id, layers }): ScaledSetting[] => {
        const field = entry(fields, id);
        const value = this.settings()[id];
        if (field?.type !== 'number' || typeof value !== 'number') return [];
        return [{ label: field.label, from: value, to: (layers ? layeredSetting : scaledSetting)(value, factor, field) }];
      });
    }),
    result: this.result.asReadonly(),
    stale: computed(() => this.result() !== undefined && this.shownIdentity() !== this.wanted()?.identity),
    progress: this.progress.asReadonly(),
    caution: computed(() => this.spec()?.caution?.[this.form()]),
    overlays: computed(() => {
      const fields: Readonly<Record<string, FieldDefinition>> = this.tool()?.fields ?? {};
      const settings = this.settings();
      return (this.spec()?.overlays ?? []).filter((overlay) => overlay.when === undefined || holds(overlay.when, settings, fields));
    }),
    setForm: (form) => {
      if (form === this.form()) return;
      this.regions.remember(this.file.path(), this.path(), { form });
    },
    chooseFrame: (hash) => {
      if (hash === this.preview.frame() && this.remembered()?.frame === hash) return;
      this.regions.remember(this.file.path(), this.path(), { frame: hash });
    },
    sketchBox: (box) => this.draft.set(box),
    setBox: (box) => {
      this.draft.set(undefined);
      if (!sameBox(box, this.keptBox())) this.regions.remember(this.file.path(), this.path(), { box: { ...box } });
    },
    run: () => this.again.update((count) => count + 1),
    stop: () => {
      if (this.progress().kind !== 'running') return;
      this.pending = undefined;
      this.progress.set({ kind: 'stopped' });
      this.abandon(true);
    },
  };

  constructor() {
    super();
    // the picture of the image arriving, and the size of that image (or the frames of the set arriving): asked
    // for when the preview opens, and again when another image arrives
    effect((onCleanup) => {
      const { picture, from } = this.sourceOf();
      this.draft.set(undefined);
      this.frameList.set(undefined);
      if (picture === undefined && from === undefined) return this.source.set({ state: 'none' });
      this.source.set({ state: 'loading' });
      let current = true;
      onCleanup(() => (current = false));
      if (picture !== undefined) {
        void sizedPicture(picture).then((source) => {
          if (current) this.source.set(source);
        });
        return;
      }
      apiGet(isFrameList, framesUrl(from ?? [])).then(
        (list) => {
          if (!current) return;
          this.frameList.set(list.frames);
          if (list.frames.length === 0) this.source.set({ state: 'none' });
        },
        () => {
          if (current) this.source.set({ state: 'none' });
        },
      );
    });
    // the picture of the frame of the set previewed, and its size: again when another frame is chosen
    effect((onCleanup) => {
      const frame = this.frameShown();
      if (!frame) return;
      untracked(() => {
        this.draft.set(undefined);
        this.source.set({ state: 'loading' });
      });
      let current = true;
      onCleanup(() => (current = false));
      void framePicture(frame).then((source) => {
        if (current) this.source.set(source);
      });
    });
    // the preview, run when it opens and whenever what it is of has changed and held still
    effect((onCleanup) => {
      const wanted = this.wanted();
      this.again();
      if (!wanted) {
        // closed, or nothing to preview (any more): nobody waits for what was asked
        untracked(() => this.leave());
        return;
      }
      const known = this.seen.get(wanted.identity);
      if (known && untracked(() => this.progress().kind) !== 'failed') {
        untracked(() => {
          this.leave();
          this.show(wanted.identity, known);
        });
        return;
      }
      const timer = setTimeout(() => void this.ask(wanted), RERUN_DELAY);
      onCleanup(() => clearTimeout(timer));
    });
    inject(DestroyRef).onDestroy(() => this.leave());
  }

  private show(identity: string, preview: RealPreviewDone): void {
    this.seen.delete(identity);
    this.seen.set(identity, preview);
    for (const old of [...this.seen.keys()].slice(0, Math.max(0, this.seen.size - REMEMBERED))) this.seen.delete(old);
    this.result.set(preview);
    this.shownIdentity.set(identity);
    this.progress.set({ kind: 'idle' });
  }

  /** Nobody waits for the request that is under way, if one is. */
  private leave(): void {
    if (!this.pending) return;
    this.pending = undefined;
    if (this.progress().kind === 'running') this.progress.set({ kind: 'idle' });
    this.abandon(false);
  }

  private abandon(stop: boolean): void {
    const request: AbandonPreviewRequest = { session: this.session, ...(stop ? { stop } : {}) };
    apiPost(isNothing, '/api/previews/abandon', request).catch(() => undefined);
  }

  private async ask(wanted: Wanted): Promise<void> {
    const token = {};
    // (a request that is under way is abandoned by the server when this one arrives: the same session)
    this.pending = token;
    this.progress.set({ kind: 'running' });
    try {
      // sound: the store's document is a valid workflow, here read-only (and its copy with settings that were checked)
      const request = {
        workflow: wanted.overrides ? withPreviewSettings(this.store.document(), this.path(), wanted.overrides) : this.store.document(),
        target: this.path(),
        region: wanted.region,
        session: this.session,
        ...(wanted.frame === undefined ? {} : { frame: wanted.frame }),
      } as RealPreviewRequest;
      const preview = await apiPost(isRealPreview, '/api/previews', request);
      if (this.pending !== token) return;
      this.pending = undefined;
      if (preview.status === 'done') this.show(wanted.identity, preview);
      else this.progress.set({ kind: 'idle' });
    } catch (err) {
      if (this.pending !== token) return;
      this.pending = undefined;
      this.progress.set({ kind: 'failed', message: errorMessage(err) });
    }
  }
}

/** The picture of one image, with the size of the image itself. */
async function sizedPicture(picture: string, frame?: string): Promise<PreviewSource> {
  try {
    const size = await apiGet(isPictureSize, pictureSizeUrl(picture));
    return size.width >= 1 && size.height >= 1 ? { state: 'ready', picture, size, frame } : { state: 'unsized' };
  } catch {
    return { state: 'unsized' };
  }
}

/** One frame of a set: its picture, which the server makes when it is first asked for, and with it the size of the frame. */
async function framePicture(frame: SetFrame): Promise<PreviewSource> {
  try {
    const hash = frameHash(frame);
    if (hash === undefined) return { state: 'none' };
    // (the size is kept with the picture, under the frame's own hash, once the picture has been made)
    await fetch(frame.picture);
    const sized = await sizedPicture(previewUrl(hash), hash);
    return sized.state === 'ready' ? { ...sized, picture: frame.picture, name: frame.name } : sized;
  } catch {
    return { state: 'none' };
  }
}
