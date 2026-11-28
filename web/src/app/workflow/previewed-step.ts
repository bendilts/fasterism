import { afterNextRender, computed, Directive, effect, ElementRef, inject, Injector, signal, untracked, type Signal } from '@angular/core';
import type { Linearity } from '@fasterism/shared/execution/linearity';
import type { FrameSource } from '@fasterism/shared/generation';
import type { PictureHistogram, PictureStatistics, PictureValues } from '@fasterism/shared/picture/values';
import { connectedPorts } from '@fasterism/shared/tool/layout';
import { STARS_IN } from '@fasterism/shared/tool/stretchstars';
import { nameOf, type ReadonlyStepNode } from '@fasterism/shared/workflow/graph';
import { StepStatuses } from '../execution/step-statuses';
import { entry } from './lookup';
import { followScrolling } from './preview-follow';
import { Selection } from './selection';
import { StepBody } from './step-body';
import { liveTargetKey } from './steps/live-follow';
import { fetched, PictureData, type Fetched } from './steps/picture-values';

const NONE: Readonly<Record<string, unknown>> = {};

/**
 * A step body that shows, beside its step, a live picture of what its settings will do: a sketch worked out
 * in the browser from every pixel of the images arriving at the step (steps/sketch/), quick enough to follow a drag.
 * What every such step shares is here; the sketch itself is the step's own.
 *
 * The preview opens once the body has been used (a press or the focus anywhere in it), which also selects the
 * step, and stays until the step is no longer selected or has been generated: the real image is then on the
 * step, and the sketch has done its job. An earlier version that is only looked at opens none.
 *
 * Shown on a composite the step is inside of (`hosted`, see HostedStep), the body works on that step all the
 * same: its settings are read and changed where they are, the pictures arriving are the ones arriving there,
 * and the step that is selected, and beside which the preview stands, is the composite. Where only the preview
 * is wanted (`previewOnly`), it is open for as long as the composite has it there, and everything else of the
 * body is hidden (the `step-body` mixin does that: the preview is the element of class `preview`).
 *
 * So a new body gets all of this by extending this class, if it keeps to four things: its preview is in an
 * element of class `preview` (a direct child of the body, which is also what slides down beside the step as the
 * canvas scrolls: preview-follow.ts), its styles `@include step-body` on `:host`, it reads the settings from `params`,
 * and it changes the workflow with `setParam` or `apply` (never with the store itself, which would change
 * what is on the canvas). A body that is one control with no single settings says so with `static whole`.
 */
@Directive({ host: { '(pointerdown)': 'touch()', '(focusin)': 'touch()', '[class.preview-only]': 'previewOnly()' } })
export abstract class PreviewedStep<S extends ReadonlyStepNode = ReadonlyStepNode> extends StepBody<S> {
  private readonly selection = inject(Selection);
  private readonly statuses = inject(StepStatuses);
  private readonly pictureData = inject(PictureData);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly injector = inject(Injector);

  /**
   * The body is one control for all of its step's settings, with none shown one by one (the curves): a
   * composite that shows a setting of such a step shows the control itself. Otherwise the composite shows the
   * settings, and only the body's preview beside them.
   */
  static readonly whole: boolean = false;

  /**
   * The body works from the image arriving also where that is worked out live in place of generating the steps
   * before (steps/live-arriving.ts: stretches in a row are set one after the other, and generated at the end).
   * For a body that gets at the image arriving only through PictureData (a live picture, `arrivingHistogram` and
   * the like): such an address is no picture to show, and the server knows nothing of it.
   */
  protected readonly followsLive: boolean = false;

  /** The body has been used since its step was last selected: the preview is open. */
  private readonly touched = signal(false);
  /** The step of the canvas the body is shown on: its own, or the composite that hosts it. */
  private readonly owner = computed(() => this.within()[0] ?? this.nodeId());
  private readonly selected = computed(() => this.selection.nodes().has(this.owner()));
  /** The step is what is being worked on: its preview is open, or it alone is selected. Only then is an image worked out live for it. */
  private readonly attended = computed(() => this.previewing() || (this.selected() && this.selection.nodes().size === 1));
  /** Only the preview is shown: the body is on a composite that has the settings that matter itself. */
  protected readonly previewOnly = computed(() => this.hosted()?.previewOnly ?? false);
  protected readonly previewing = computed(() => (this.previewOnly() || this.touched()) && this.selected());
  /** The step's place in the document: the composites it is inside of, then itself. */
  protected readonly path = computed(() => [
    ...this.store.pathTo(this.owner()),
    ...this.within().slice(1),
    ...(this.hosted() ? [this.nodeId()] : []),
  ]);

  /**
   * The step's settings, read from the workflow itself: the `step` input is only as new as the last time the
   * page was rendered, and a change made from here builds on the settings as they are. While a setting of the
   * step is being dragged on the composite that hosts the body (a slider there), it is here as the drag has it:
   * so the preview follows that drag like one of the body's own.
   */
  protected readonly params = computed((): Readonly<Record<string, unknown>> => {
    const params: Readonly<Record<string, unknown>> = (entry(this.around()?.graph.nodes ?? {}, this.nodeId()) ?? this.step()).params;
    const drafts = this.hosted()?.drafts() ?? NONE;
    return Object.keys(drafts).length > 0 ? { ...params, ...drafts } : params;
  });

  // What follows is the live picture being of a step after this one (steps/live-follow.ts): a body whose step
  // is worked out live (sketch/stages.ts) puts `<app-live-follow>` at the top of its preview, given these, and
  // shows its own picture only while `followed()` is undefined.

  /** The step after this one that the live picture is of (liveTargetKey), as chosen in the preview; undefined: this step's own. */
  protected readonly following = signal<string | undefined>(undefined);
  /** The steps after this one whose result follows its settings live (StepStatuses.liveFollowers), while the preview is open. */
  protected readonly followers = computed(() => (this.previewing() ? this.statuses.liveFollowers(this.path()) : []));
  /** What the result of the step chosen is drawn from, with this step's settings as they are being changed; undefined if none is chosen (any more). */
  protected readonly followed = computed(() => {
    const chosen = this.following();
    const target = chosen === undefined ? undefined : this.followers().find((follower) => liveTargetKey(follower) === chosen);
    return target && this.statuses.liveGiving(target.path, target.port, new Map([[this.path().join('/'), this.liveSettings()]]));
  });
  /**
   * Stars arrive at the step on its Stars port (a stretch's: shared/src/tool/stretchstars.ts): its "Stretch only
   * luminance" means something only then, and a body that lists its settings itself shows it only then.
   */
  protected readonly starsArrive = computed(() => connectedPorts(this.around()?.graph.edges, this.nodeId()).has(STARS_IN));
  /** What the step is called: where the picture of a step after it starts. */
  protected readonly ownName = computed(() => nameOf(this.step()));

  /**
   * The step's settings as they are at this moment, a drag in the body included: what a step after this one is
   * drawn with (`followed`). A body that keeps a drag of its own (a slider's draft) says them here.
   */
  protected liveSettings(): Readonly<Record<string, unknown>> {
    return this.params();
  }

  constructor() {
    super();
    // the preview stays until the step is no longer selected, and then needs a touch again
    effect(() => {
      if (!this.selected()) this.touched.set(false);
    });
    // and it goes when the step has been generated. Only a generation ending does that, not an undo that
    // brings an earlier result back.
    let before: string | undefined;
    effect(() => {
      const { status } = this.statuses.of(this.path());
      if ((before === 'queued' || before === 'working') && status === 'completed') {
        this.touched.set(false);
        untracked(() => this.hosted()?.close());
      }
      before = status;
    });
    // while it is open, the preview slides down beside the step to stay in sight (preview-follow.ts)
    effect((onCleanup) => {
      if (!this.previewing()) return;
      let stop: (() => void) | undefined;
      const rendered = afterNextRender(
        () => {
          const preview = this.host.nativeElement.querySelector<HTMLElement>(':scope > .preview');
          if (preview) stop = followScrolling(preview);
        },
        { injector: this.injector },
      );
      onCleanup(() => {
        rendered.destroy();
        stop?.();
      });
    });
  }

  /** Any use of the body opens the preview, and selects the step if it is not: the preview goes with the selection. */
  protected touch(): void {
    if (this.store.readOnly()) return;
    if (!this.selected()) this.selection.set([this.owner()], []);
    this.touched.set(true);
  }

  /** Whether the image arriving on an input of the step is linear or stretched, as far as the workflow says. */
  protected arrivingKind(port: string): Linearity {
    return this.statuses.arrivingKind(this.path(), port);
  }

  /** The input the step is run over, where a set arrives on a mappable input of it (StepStatuses.mappedOver). */
  protected mappedOver(): string | undefined {
    return this.statuses.mappedOver(this.path());
  }

  /** The outputs that bring the step its files on an input, if what is before it has been generated as it is now (StepStatuses.arrivingFrom). */
  protected arrivingFrom(port: string): readonly FrameSource[] | undefined {
    return this.statuses.arrivingFrom(this.path(), port);
  }

  /**
   * The picture of the image arriving on an input of the step, if the step before has been generated as it is
   * now. For a body that `followsLive`, while its step is being worked on: otherwise the address of that image
   * worked out live, where the steps before that are not generated can be.
   */
  protected arriving(port: string): string | undefined {
    const picture = this.statuses.arriving(this.path(), port);
    if (picture !== undefined || !this.followsLive || !this.attended()) return picture;
    return this.statuses.arrivingLive(this.path(), port);
  }

  /** There is no picture of the image arriving on an input, but it can be worked out live once the step is worked on. */
  protected arrivesLive(port: string): boolean {
    const path = this.path();
    return this.followsLive && this.statuses.arriving(path, port) === undefined && this.statuses.arrivingLive(path, port) !== undefined;
  }

  // What follows is the real values of the image arriving on an input (steps/picture-values.ts), where
  // `arriving` gives its picture. Each is to be called once, for a field of the body (it needs an injection
  // context), and gives a signal: `idle` while nothing arrives there or `when` says no, `loading`, then `ready`
  // with the value, or `missing` if the picture is from before these were kept (the step before has to be
  // generated again). Nothing is fetched until `when` says so: by default while the preview is open; a body
  // that shows something of it at all times says `() => true`.

  /** The image arriving on an input, reduced to the size of its picture, with its real values: what a sketch of a linear image is worked out from. */
  protected arrivingValues(port: string, when: () => boolean = () => this.previewing()): Signal<Fetched<PictureValues>> {
    return fetched(
      () => (when() ? this.arriving(port) : undefined),
      (picture) => this.pictureData.values(picture),
    );
  }

  /** The histogram of the image arriving on an input, at its full size: 65536 levels for each channel. */
  protected arrivingHistogram(port: string, when: () => boolean = () => this.previewing()): Signal<Fetched<PictureHistogram>> {
    return fetched(
      () => (when() ? this.arriving(port) : undefined),
      (picture) => this.pictureData.histogram(picture),
    );
  }

  /** The statistics of the image arriving on an input, at its full size, and the screen stretch its picture was given. */
  protected arrivingStatistics(port: string, when: () => boolean = () => this.previewing()): Signal<Fetched<PictureStatistics>> {
    return fetched(
      () => (when() ? this.arriving(port) : undefined),
      (picture) => this.pictureData.statistics(picture),
    );
  }
}
