import { Component, computed, inject, signal, viewChildren } from '@angular/core';
import type { LaidOutField } from '@fasterism/shared/tool/layout';
import { maskInverted } from '@fasterism/shared/tool/mask';
import { PM } from '@fasterism/shared/tool/siril';
import { parameterConstants, PM_IMAGES, pmSettingsOf, type ExpressionField } from '@fasterism/shared/tool/sirilpm';
import { checkPm, type PmImageInfo } from '@fasterism/shared/tool/sirilpm-evaluate';
import { Field } from '../../field';
import { HoistRange } from '../../hoist-range';
import { HoistRow } from '../../hoist-row';
import { PreviewedStep } from '../../previewed-step';
import { Promotion } from '../../promotion';
import { isConnected } from '../connected';
import { arrivingSize } from '../crop/arriving';
import { LiveFollow } from '../live-follow';
import { valueOf } from '../picture-values';
import { ExpressionBox } from './expression-box';
import { FunctionList, type Insertion, type NamedImage } from './function-list';
import { PixelMathPreview, type PmImage } from './pixelmath-preview';

const MASK_INPUT = 'in_mask';

type Box = ExpressionField | 'parameters';

const FIELDS = PM.fields;

const stringOf = (value: unknown): string => (typeof value === 'string' ? value : '');

/** A box of an expression, as the editor shows it. */
interface ChannelBox {
  readonly id: ExpressionField;
  readonly label: string;
  /** Said to assistive technology and as the box's tooltip. */
  readonly title: string;
}

const SINGLE: readonly ChannelBox[] = [
  { id: 'expression', label: 'RGB/K', title: 'The expression of the whole result: of every channel in turn, or of a grey image' },
];
const CHANNELS: readonly ChannelBox[] = [
  { id: 'expressionRed', label: 'R', title: 'The expression of the red channel of the result' },
  { id: 'expressionGreen', label: 'G', title: 'The expression of the green channel of the result' },
  { id: 'expressionBlue', label: 'B', title: 'The expression of the blue channel of the result' },
];

/**
 * The Pixel math step, Siril's PixelMath: an expression editor in small. "Use single RGB/K expression", a box for
 * the expression (RGB/K while that is on; R, G and B, each its own, while it is off), the parameters, and the list
 * of the language's functions, statistics, operators and constants, which inserts at the caret of the box that
 * had it last. Every box is checked as it is typed, as Siril will read it (shared/src/tool/sirilpm.ts): names,
 * which are the images connected to the step's ports I1 … I10 and Siril's functions, the arguments a function
 * takes, the brackets, and the statistics Siril would not put in. What is wrong is said under the box, with the
 * line and the column, where it was typed. A box becomes an edit when it is left or when typing pauses
 * (ExpressionBox), not on every key.
 *
 * Inside a composite, each parameter whose value is a number (`k=0.5`) has a toggle of its own under the
 * parameters: on, the composite shows that number by itself, as a slider if it is given two ends there (HoistRow,
 * HoistRange), and setting it there changes that number in the text and nothing else of it.
 *
 * Then "Rescale", with its two ends right under it while it is on.
 *
 * Once the step is used, and until it is no longer selected or has been generated, a large picture beside it
 * shows the expressions worked out on the images arriving, as Siril works them out (PixelMathPreview).
 */
@Component({
  selector: 'app-pixelmath-step',
  imports: [ExpressionBox, Field, FunctionList, HoistRange, HoistRow, LiveFollow, PixelMathPreview],
  styleUrl: './pixelmath-step.scss',
  templateUrl: './pixelmath-step.html',
})
export class PixelMathStep extends PreviewedStep {
  /** What arrives may be worked out live from steps before that are not generated (PreviewedStep.followsLive). */
  protected override readonly followsLive = true;

  /** The settings as they are now, a draft included: what a step after this one is drawn with (PreviewedStep.liveSettings). */
  protected override liveSettings(): Readonly<Record<string, unknown>> {
    return this.values();
  }

  private readonly boxes = viewChildren(ExpressionBox);
  private readonly promotion = inject(Promotion);

  /**
   * What the boxes hold while it is not in the workflow yet, by setting, and what the workflow held when it was
   * typed: once that changes (the box's own edit, an undo) the draft is over.
   */
  private readonly drafts = signal<Readonly<Partial<Record<Box, { readonly text: string; readonly from: string }>>>>({});
  /** The box that had the caret last: where the list of functions inserts. */
  private readonly target = signal<Box>('expression');
  /** The list of functions is open. */
  protected readonly listing = signal(false);

  protected readonly singleField = FIELDS.singleExpression;
  protected readonly rescaleField = FIELDS.rescale;
  protected readonly ends: readonly LaidOutField[] = [
    { id: 'rescaleLow', field: FIELDS.rescaleLow },
    { id: 'rescaleHigh', field: FIELDS.rescaleHigh },
  ];

  /** The settings as they are now: the workflow's, with what the boxes hold. */
  protected readonly values = computed((): Readonly<Record<string, unknown>> => {
    const params = this.params();
    const shown = new Set<Box>([...this.channelBoxes().map((box) => box.id), 'parameters']);
    const typed: Record<string, string> = {};
    for (const [id, draft] of Object.entries(this.drafts()))
      if (draft && shown.has(id as Box) && draft.from === stringOf(params[id])) typed[id] = draft.text;
    return { ...params, ...typed };
  });
  protected readonly settings = computed(() => pmSettingsOf(this.values()));
  /** The parameters whose value is a number, as the workflow holds them: each can be a number of the composite the step is inside of. */
  protected readonly constants = computed(() => (this.promotion.possible() ? parameterConstants(this.kept('parameters')) : []));
  /** What the workflow holds of a box. */
  protected kept(id: Box): string {
    return stringOf(this.params()[id]);
  }

  protected readonly mask = computed(() => this.arriving(MASK_INPUT));
  protected readonly masked = computed(() => isConnected(this.around(), this.nodeId(), MASK_INPUT));
  /** The step's "Invert mask" (shared/src/tool/mask.ts): the picture applies the mask the other way round too. */
  protected readonly inverted = computed(() => maskInverted(this.params()));

  /** The step's images, I1 … I10, and whether a line ends on each. */
  protected readonly images = computed((): readonly NamedImage[] =>
    PM_IMAGES.map((image) => ({ name: image.name, connected: isConnected(this.around(), this.nodeId(), image.port) })),
  );
  private readonly connected = computed(() => new Set(this.images().flatMap((image) => (image.connected ? [image.name] : []))));
  /** What is known of the image on each port, while the preview is open: its statistics (and so its channels) and its size. */
  private readonly portImages = PM_IMAGES.map((image) => ({
    image,
    statistics: this.arrivingStatistics(image.port),
    size: arrivingSize(() => (this.previewing() ? this.arriving(image.port) : undefined)),
  }));
  /** The connected images, with their pictures where there are any (for the live picture), I1 first. */
  protected readonly previewImages = computed(
    (): readonly PmImage[] =>
      this.portImages
        .filter(({ image }) => this.connected().has(image.name))
        .map(({ image, statistics, size }) => {
          const channels = valueOf(statistics())?.channels.length;
          const known = size();
          return {
            name: image.name,
            url: this.arriving(image.port),
            ...(channels === undefined ? {} : { channels }),
            ...(typeof known === 'object' ? { width: known.width, height: known.height } : {}),
          };
        }),
    {
      equal: (a, b) =>
        a.length === b.length &&
        a.every(
          (image, index) =>
            image.name === b[index]?.name &&
            image.url === b[index]?.url &&
            image.channels === b[index]?.channels &&
            image.width === b[index]?.width &&
            image.height === b[index]?.height,
        ),
    },
  );
  /** The picture of the image on I1, if the step before has been generated as it is now. */
  protected readonly source = computed(() => this.arriving('in_image'));

  /** The boxes of the expressions there are now (from the workflow, not the drafts: they do not change while one is typed in). */
  protected readonly channelBoxes = computed((): readonly ChannelBox[] =>
    pmSettingsOf(this.params()).singleExpression ? SINGLE : CHANNELS,
  );

  protected readonly problems = computed(() => {
    const infos: Record<string, PmImageInfo> = {};
    for (const image of this.previewImages()) if (image.channels !== undefined) infos[image.name] = { channels: image.channels };
    return checkPm(this.settings(), { connected: this.connected(), images: infos });
  });

  protected draft(id: Box, text: string): void {
    const from = this.kept(id);
    this.drafts.update((drafts) => (drafts[id]?.text === text && drafts[id]?.from === from ? drafts : { ...drafts, [id]: { text, from } }));
  }

  protected commit(id: Box, text: string): void {
    this.drafts.update((drafts) => ({ ...drafts, [id]: undefined }));
    if (text !== this.kept(id)) this.setParam(id, text);
  }

  protected focusBox(id: Box): void {
    this.target.set(id);
  }

  /** Puts something from the list of functions into the box that had the caret last, at its caret. */
  protected insert(insertion: Insertion): void {
    const target = this.target();
    const into: Box =
      target === 'parameters' || this.channelBoxes().some((box) => box.id === target)
        ? target
        : (this.channelBoxes()[0]?.id ?? 'expression');
    this.boxes()
      .find((box) => box.name() === into)
      ?.insert(insertion.text, insertion.caret);
  }
}
