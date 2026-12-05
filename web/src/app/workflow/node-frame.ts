import { NgComponentOutlet } from '@angular/common';
import {
  afterNextRender,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { makesMask } from '@fasterism/shared/execution/linearity';
import { healthFindings, worstOf } from '@fasterism/shared/picture/health';
import type { ToolDefinition } from '@fasterism/shared/tool/definition';
import type { FieldDefinition } from '@fasterism/shared/tool/field';
import { INVERT_MASK, MASK_PORT, maskInverted } from '@fasterism/shared/tool/mask';
import { findTool } from '@fasterism/shared/tool/registry';
import { removeStep, renameStep, resizeStep, setParam } from '@fasterism/shared/workflow/edit';
import type { NodeId, OutputPortId } from '@fasterism/shared/workflow/ids';
import { MAX_SPAN } from '@fasterism/shared/workflow/layout';
import type { StepPorts } from '@fasterism/shared/workflow/ports';
import { spanHeight } from '@fasterism/shared/workflow/span';
import { Generations } from '../execution/generations';
import { StatusDot } from '../execution/status-dot';
import { COMPOSITE } from '@fasterism/shared/tool/custom';
import { StepStatuses } from '../execution/step-statuses';
import { LINEAR_HINT, PictureModal } from '../modal/picture-modal';
import { EASE_OUT, MOTION_MS, motionAllowed } from '../motion';
import { Canvas, type StepRun } from './canvas';
import { CanvasLines } from './canvas-lines';
import { CanvasPointer } from './canvas-pointer';
import { EnlargedPicture, type Direction } from './enlarged-picture';
import { Field } from './field';
import { ImageHealthTags } from './image-health';
import { entry } from './lookup';
import { MaskOverlay } from './mask/mask-overlay';
import { NodePorts } from './node-ports';
import { PictureHealth } from './picture-health';
import { STEP_TOOL, ToolHelpTip } from './label-help';
import { STEP_ID } from './promotion';
import { Selection } from './selection';
import { sameJson } from './stable';
import { StepExpansion } from './step-expansion';
import { comparedWith } from './step-bodies';
import { stepBodyFor } from './step-registry';
import { WorkflowStore } from './workflow-store';

/**
 * One step on the canvas: everything all steps have in common (the title bar with the name the step was given, if it was given one, the name of its tool on the right, where the pointer brings up what the tool is (ToolHelpTip), and the dot that
 * says whether the step is generated as it is now, the input and output ports, and while the step is selected
 * a delete button on its corner and beside it one that runs it again with its cache thrown away, and under the ports what its last run gave: its status line and a picture of
 * its image, or the room for one with a notice in it until there is one, see StepStatuses.shown; a click on the picture shows it large, in a PictureModal, where the left and right arrow keys go on to the picture of the step before or after (EnlargedPicture); and on a step with a line to its mask port a switch on the picture's corner that puts the image arriving with the mask laid over it in the picture's place, see `mask`, and under it the step's "Invert mask", see `inversion`) around a body that depends on the step's tool. The step is dragged by
 * its title bar, or with the mouse by any part of it that does nothing of its own with a drag (the editor's
 * CanvasPointer decides that); a double click on the title bar, or F2 with the focus on the step, edits the name. The ports are NodePorts' business. The body is whichever component step-registry.ts names for the tool; this
 * component knows nothing about any particular tool.
 *
 * The step is as tall as the rows it spans (docs/canvas.md, "Rows and spans"), whatever is in it. The title bar
 * and the ports are always there; what of the rest does not fit is cut off, and a button where the step ends
 * says so (how many settings are not seen) and shows all of it: the step is then as tall as what is in it, over
 * whatever is below, until another step is selected. Its lower edge is a grip: dragged, the step spans more
 * rows or fewer (CanvasPointer.resize), and a double click makes it span what its content needs.
 *
 * A step takes the keyboard focus as a whole, as a group that says its name, its tool and its status; what the
 * keys do there is the editor's business (CanvasKeys), all but F2. Only one step of the canvas is a stop of
 * the Tab key (`tabStop`), the others are reached from it with the arrow keys.
 */
@Component({
  selector: 'app-node',
  imports: [Field, ImageHealthTags, MaskOverlay, NgComponentOutlet, NodePorts, PictureModal, StatusDot, ToolHelpTip],
  // what is inside the frame (a setting, to be shown on the composite around) is told which step it is in
  providers: [
    StepExpansion,
    { provide: STEP_ID, useFactory: (): (() => NodeId) => inject(NodeFrame).nodeId },
    { provide: STEP_TOOL, useFactory: (): (() => ToolDefinition | undefined) => inject(NodeFrame).tool },
  ],
  styleUrl: './node-frame.scss',
  templateUrl: './node-frame.html',
  host: {
    role: 'group',
    '[attr.data-node]': 'nodeId()',
    '[attr.tabindex]': 'tabStop() ? 0 : -1',
    '[attr.aria-label]': 'label()',
    '[class.expanded]': 'expanded()',
    '[class.imported]': 'imported()',
    '(keydown.f2)': 'rename($event)',
  },
})
export class NodeFrame {
  readonly nodeId = input.required<NodeId>();
  /** Whether this is the step of the canvas that the Tab key stops at. */
  readonly tabStop = input(false);
  /** The dot of one of the step's outputs was used from the keyboard: which, and the dot itself. */
  readonly port = output<{ readonly port: OutputPortId; readonly handle: HTMLElement }>();

  protected readonly store = inject(WorkflowStore);
  private readonly canvas = inject(Canvas);
  private readonly selection = inject(Selection);
  private readonly statuses = inject(StepStatuses);
  private readonly generations = inject(Generations);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  protected readonly selected = computed(() => this.selection.nodes().has(this.nodeId()));
  /**
   * Whether the step is generated as it is now (the dot in the title bar), and what it shows of its last run,
   * if it has had one as it is now: its status lines and a picture of its image. Looked up for all steps
   * together (Canvas.runs), and the same object for as long as it says the same.
   */
  protected readonly run = computed((): StepRun => this.canvas.runs().get(this.nodeId()) ?? NO_RUN);
  /** The address of a picture that could not be loaded (its file is gone from the cache): it is not shown. */
  protected readonly missing = signal<string | undefined>(undefined);
  /**
   * What stands where the picture will be, on a step that can show one and has none: why not. The room is
   * kept so that the step does not grow when it is generated.
   */
  protected readonly noPicture = computed(() => {
    const { status, shown } = this.run();
    if (shown.image) return 'Picture no longer available'; // (it did not load)
    return NO_PICTURE[status.status];
  });
  private readonly enlargedPicture = inject(EnlargedPicture);
  /** The picture is shown large, in a dialog over the window (after a click on it, or the arrow keys in the dialog of a step beside it). */
  protected readonly enlarged = computed(() => this.enlargedPicture.step() === this.nodeId());
  /** The dialog shows the picture at the image's own size, not the quicker one (EnlargedPicture.fullResolution). */
  protected readonly fullResolution = this.enlargedPicture.fullResolution;
  /** What the dialog can go on to: the names of the steps before and after with a picture. */
  protected readonly neighbours = computed(() => {
    const previous = this.enlargedPicture.previous();
    const next = this.enlargedPicture.next();
    return {
      previous: previous === undefined ? undefined : this.canvas.nameOf(previous),
      next: next === undefined ? undefined : this.canvas.nameOf(next),
    };
  });
  /**
   * What the dialog shows while its picture is held: the image arriving at the step, on the step of a tool whose
   * live picture shows that while it is held (step-bodies.ts: comparedWith), once it is known.
   */
  protected readonly before = computed(
    () => {
      if (!this.enlarged()) return undefined;
      const tool = this.step()?.tool;
      const input = tool === undefined ? undefined : comparedWith(tool);
      return input === undefined ? undefined : this.statuses.arrivingPicture(this.store.pathTo(this.nodeId()), input);
    },
    { equal: sameJson },
  );
  /**
   * Of a step that gave an image on more than one output (StepDisplay.pictures: the starless image and the
   * stars, an image and its model), the output whose picture is shown, chosen under it; undefined: the first.
   * How the step is looked at, like the selection: not an edit.
   */
  protected readonly chosen = signal<string | undefined>(undefined);
  /** The output whose picture is shown, of those of `StepDisplay.pictures`: the one chosen, if the step gave one there, or else the first. */
  protected readonly shownPort = computed(() => {
    const { pictures } = this.run().shown;
    const chosen = this.chosen();
    return (pictures?.find((picture) => picture.port === chosen) ?? pictures?.[0])?.port;
  });
  /** The picture shown. */
  protected readonly picture = computed(() => {
    const { shown } = this.run();
    const port = this.shownPort();
    return shown.pictures?.find((picture) => picture.port === port) ?? shown.image;
  });

  private readonly pictureHealth = inject(PictureHealth);
  /**
   * What there is to say of the health of the image the picture shown is of (shared/src/picture/health.ts: how
   * much of it is blown and crushed, where its sky and its subject sit), once the server has said it. Blown and
   * crushed are held against the images the step's result is made of (StepStatuses.madeOf: the most any of them
   * has), so that only the step that did the damage says so; with none, or until the health of each has come, nobody is blamed. Of the step's first picture only, which is its
   * image (another output is its stars, a model, a map), and not of a mask a step makes, black and white as it
   * is meant to be. The picture says what is trouble in a tag on its corner; shown large, all of it.
   */
  protected readonly health = computed(() => {
    const image = this.picture();
    const tool = this.step()?.tool;
    const { pictures } = this.run().shown;
    if (!image || image.url === this.missing() || (pictures && this.shownPort() !== pictures[0]?.port)) return undefined;
    if (tool === undefined || makesMask(tool)) return undefined;
    const health = this.pictureHealth.of(image.url)();
    if (!health) return undefined;
    const from = this.statuses.madeOf(this.store.pathTo(this.nodeId())).filter((picture) => picture !== image.url);
    const arriving = from.map((picture) => this.pictureHealth.of(picture)());
    // (the health of one of them not known, yet or at all: held against nothing, and so nobody is blamed)
    const known = arriving.filter((one) => one !== undefined);
    return healthFindings(health, known.length === arriving.length ? worstOf(known) : undefined);
  });
  /** Of those, what is trouble: said on the picture. */
  protected readonly trouble = computed(() => (this.health() ?? []).filter((finding) => finding.level === 'warning'));

  /**
   * The step's mask is laid over the image arriving at it, in the place of the step's picture (the switch on
   * the picture's corner). How the step is looked at, like the selection: no part of the workflow, so not an
   * edit, and undo knows nothing of it.
   */
  protected readonly overlaid = signal(false);
  /** Whether a line ends on the step's mask port. */
  private readonly maskConnected = computed(() => {
    const id = this.nodeId();
    return Object.values(this.canvas.edges()).some((edge) => edge.to.node === id && edge.to.port === MASK_PORT);
  });
  /**
   * The mask of a step that has a line to its mask port and room for a picture: what the switch says, and the
   * pictures of the image and of the mask arriving (StepStatuses.arriving), once what is before the step has
   * been generated as it is now and gave both. It is the image ARRIVING that the mask is laid over, not the
   * one the step gave: that is the image the mask is applied to, and it is there before the step is generated,
   * which is when a mask the wrong way round is cheapest to find. Until the pictures are known the switch is
   * there and cannot be used, and says why.
   */
  protected readonly mask = computed(
    () => {
      const id = this.nodeId();
      const { shown } = this.run();
      if (!shown.image && !shown.expectsImage) return undefined;
      if (!this.maskConnected()) return undefined;
      const path = this.store.pathTo(id);
      const image = this.statuses.arriving(path, IMAGE_PORT);
      const mask = this.statuses.arriving(path, MASK_PORT);
      // as the step applies it: turned round by its "Invert mask" (shared/src/tool/mask.ts)
      const inverted = maskInverted(this.step()?.params ?? {});
      if (image === undefined || mask === undefined) return { pictures: undefined, inverted, label: '', hint: MASK_NOT_KNOWN };
      // a mask the workflow takes for linear may have a picture brighter than the mask is (previews.ts)
      const brightened = this.statuses.arrivingKind(path, MASK_PORT) === 'linear' ? ` ${MASK_LINEAR}` : '';
      return {
        pictures: { image, mask },
        inverted,
        label: `${this.canvas.nameOf(id)}: the image arriving, red where the mask keeps the step off it.${brightened}`,
        hint: brightened ? `${MASK_HINT}.${brightened}` : MASK_HINT,
      };
    },
    { equal: sameJson },
  );

  /**
   * The step's "Invert mask" (shared/src/tool/mask.ts), while a line ends on its mask port: shown here, beside
   * the mask, so that it is there whatever body the step has (a step's own body never shows it; nor does the
   * generic step's layout: Arrangement.mask). It is a setting like any other, an edit to make, and with a
   * toggle to show it on the composite around. Undefined for a tool without it, or with no mask connected.
   */
  protected readonly inversion = computed(
    () => {
      const step = this.step();
      const tool = step && findTool(step.tool);
      if (!step || !tool || tool.kind === 'composite' || !this.maskConnected()) return undefined;
      const fields: Readonly<Record<string, FieldDefinition>> = tool.fields;
      const field = Object.hasOwn(fields, INVERT_MASK) ? fields[INVERT_MASK] : undefined;
      return field && { field, value: maskInverted(step.params) };
    },
    { equal: sameJson },
  );

  /** The name is being typed (after a double click on the title bar, or F2); the title bar is then a text box, and not what the step is dragged by. */
  protected readonly editing = signal(false);
  private readonly titleInput = viewChild<ElementRef<HTMLInputElement>>('title');

  /** What is under the ports, as much of it as is seen, and all of it. */
  private readonly content = viewChild<ElementRef<HTMLElement>>('content');
  private readonly inner = viewChild<ElementRef<HTMLElement>>('inner');
  /** The whole step is shown, over what is below it: asked for with the button where it is cut off, until the step is no longer selected. */
  private readonly expansion = inject(StepExpansion);
  protected readonly expanded = this.expansion.expanded;
  /**
   * What of the step does not fit in its rows, which is all a step does not show: how many of its settings are
   * not seen (or not all of them), and how many of those are not at their default. Undefined while everything
   * fits: there is no button then. (`settings` 0: something else is cut off, a picture or a text.)
   */
  protected readonly more = signal<{ readonly settings: number; readonly changed: number } | undefined>(undefined, {
    equal: (a, b) => a?.settings === b?.settings && a?.changed === b?.changed,
  });
  /** The editor's pointer, which a drag of the lower edge is handed to. Not there where a step is shown without an editor. */
  private readonly pointer = inject(CanvasPointer, { optional: true });
  /** The editor's grid, whose rows say how tall a step of so many rows is. Not there where a step is shown without an editor. */
  private readonly lines = inject(CanvasLines, { optional: true });

  constructor() {
    effect(() => {
      const input = this.titleInput()?.nativeElement;
      input?.focus();
      input?.select();
    });
    // all of it is shown only while the step is selected (an earlier version, where nothing is selected, has "Show less")
    effect(() => {
      if (!this.selected() && !untracked(() => this.store.readOnly())) this.expanded.set(false);
    });
    // Shown whole, the step is as tall as the rows all of it needs, which is as tall as "Keep this size" makes it
    // for good: a step is whole rows tall, so what is kept is what was seen. It is seen growing to that, from as
    // tall as it was (docs/editor.md, "Motion"): it is that tall at once, for the layout, and what is new of it is
    // uncovered over a moment, downwards. (The clip is far off on the other three sides: what the step shows
    // beside itself, and on its corner, stays.)
    const injector = inject(Injector);
    let whole = false;
    effect(() => {
      const expanded = this.expanded();
      if (expanded === whole) return;
      whole = expanded;
      this.host.style.minHeight = '';
      if (!expanded) return;
      const before = this.host.offsetHeight;
      afterNextRender(
        () => {
          const needed = this.neededSpan();
          if (needed !== undefined) this.host.style.minHeight = `${this.heightOf(needed)}px`;
          const grown = this.host.offsetHeight - before;
          if (grown <= 0 || !motionAllowed()) return;
          this.host.animate([{ clipPath: `inset(-100px -100vw ${grown}px -100vw)` }, { clipPath: 'inset(-100px -100vw -100px -100vw)' }], {
            duration: MOTION_MS,
            easing: EASE_OUT,
          });
        },
        { injector },
      );
    });
    // Whether everything fits is a matter of sizes: looked at whenever the room or what is in it changes size.
    effect((onCleanup) => {
      const content = this.content()?.nativeElement;
      const inner = this.inner()?.nativeElement;
      if (!content || !inner || typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(() => this.measure(content, inner));
      observer.observe(content);
      observer.observe(inner);
      // (a setting put at its default, or off it, is no change of size: the rows say so themselves, Field)
      const marks = new MutationObserver(() => this.measure(content, inner));
      marks.observe(inner, { subtree: true, attributes: true, attributeFilter: ['data-changed'] });
      onCleanup(() => {
        observer.disconnect();
        marks.disconnect();
      });
    });
  }

  /** Says what of the step is cut off (`more`). While all of it is shown, nothing is, and what was said stays for when it is not. */
  private measure(content: HTMLElement, inner: HTMLElement): void {
    if (this.expanded()) return;
    // (the button that says so takes room itself: what would fit if it were not there is not cut off)
    const button = this.more() ? (this.host.querySelector<HTMLElement>(':scope > .more')?.offsetHeight ?? 0) : 0;
    if (inner.offsetHeight <= content.clientHeight + button + 1) {
      this.more.set(undefined);
      return;
    }
    const end = content.getBoundingClientRect().bottom;
    const cut = [...inner.querySelectorAll('app-field')].filter((field) => {
      const box = field.getBoundingClientRect();
      return box.height > 0 && box.bottom > end + 1;
    });
    this.more.set({ settings: cut.length, changed: cut.filter((field) => field.hasAttribute('data-changed')).length });
  }

  /** Shows all of the step, and selects it: what is shown so goes when the selection does. */
  protected expand(): void {
    if (!this.selected() && !this.store.readOnly()) this.selection.set([this.nodeId()], []);
    this.expanded.set(true);
  }

  /** The pointer went down on the lower edge: the editor's pointer takes the drag from here. */
  protected resize(event: PointerEvent): void {
    this.pointer?.resize(this.nodeId(), event);
  }

  /** "Keep this size", of a step shown whole: it spans the rows all of it needs from now on, and is then a step like any other. */
  protected keep(): void {
    this.fit();
    this.expanded.set(false);
  }

  /** A double click on the lower edge: the step spans the rows its content needs, no more and no fewer. */
  protected fit(): void {
    const needed = this.neededSpan();
    if (needed !== undefined && !this.store.readOnly()) this.store.apply(resizeStep(this.nodeId(), needed));
  }

  /**
   * How many rows the step needs to show all that is in it: the fewest that are tall enough together, as tall as
   * the rows under the step really are (`heightOf`). (The buttons of a step shown whole hang under it, and take no room.)
   */
  private neededSpan(): number | undefined {
    const content = this.content()?.nativeElement;
    const inner = this.inner()?.nativeElement;
    if (!content || !inner) return undefined;
    const needed = this.host.offsetHeight - content.clientHeight + inner.offsetHeight;
    let span = 1;
    while (span < MAX_SPAN && this.heightOf(span) < needed) span++;
    return span;
  }

  /**
   * How tall the step is when it spans `span` rows from where it is. A row is taller where many lines pass and
   * where a frame begins or ends (CanvasLines.stepHeight), so this is not a number of rows times one height;
   * where the step is shown without an editor's grid, it is.
   */
  private heightOf(span: number): number {
    const place = this.canvas.places().get(this.nodeId());
    return this.lines && place ? this.lines.stepHeight(place.row, span) : spanHeight(span);
  }

  /** The step itself: the very object the workflow holds, so the same one for as long as this step is not changed, whatever else is. */
  private readonly step = computed(() => entry(this.canvas.nodes(), this.nodeId()));

  /** The tool of the step: what the help of its settings (LabelHelp) and of the tool itself (ToolHelpTip) is looked up by. */
  readonly tool = computed((): ToolDefinition | undefined => {
    const step = this.step();
    return step && findTool(step.tool);
  });

  /** What to show; undefined in the instant between the step's removal and this component's. */
  /**
   * The step came with a shared workflow (docs/sharing.md): it shows what it gave where the workflow was made,
   * is never run here, and is not to be changed. A composite is one when everything inside it is.
   */
  protected readonly imported = computed(() => this.statuses.imported(this.store.pathTo(this.nodeId())));
  /** Whether the step is a composite: one that is still opened where it takes no change. */
  protected readonly composite = computed(() => this.step()?.tool === COMPOSITE.id);
  /** Why it takes no change, said on the step: brief, and what whoever imported it wants to know. */
  protected readonly importedHint =
    'Shared step: it came with this imported workflow as its author ran it. The original frames are not here, so it cannot be changed or run again. Everything after the masters can.';

  protected readonly view = computed(() => {
    const id = this.nodeId();
    const step = this.step();
    if (!step) return undefined;
    const tool = findTool(step.tool);
    return {
      step,
      toolName: tool?.name ?? step.tool,
      ports: this.canvas.ports().get(id) ?? NO_PORTS,
      /** Which filter's image each port carries, where that is known. */
      carried: this.canvas.carried().get(id),
      /** It is run over a set, and gives a set on every output. */
      mapped: this.canvas.mapped().has(id),
      body: stepBodyFor(step.tool),
      bodyInputs: { nodeId: id, step },
    };
  });

  /** What the step is called where it is not seen: its name, its tool, how it stands, and whether it is selected. */
  protected readonly label = computed(() => {
    const view = this.view();
    if (!view) return null;
    const name = view.step.label ? `${view.step.label}, ${view.toolName} step` : `${view.toolName} step`;
    return `${name}, ${this.run().status.label}${this.selected() ? ', selected' : ''}`;
  });

  /** F2 with the focus on the step itself: the name is typed, as after a double click on the title bar. */
  protected rename(event: Event): void {
    if (event.target !== this.host || this.store.readOnly()) return;
    event.preventDefault();
    this.editing.set(true);
  }

  /** The end of typing the name: Enter or leaving the box keeps it, Escape (`keep` false) does not. With a key, the focus goes back to the step. */
  protected finishRename(name: string, keep: boolean, byKey = false): void {
    if (!this.editing()) return; // the box going away after Escape or Enter also leaves it
    this.editing.set(false);
    if (keep) this.store.apply(renameStep(this.nodeId(), name));
    if (byKey) this.host.focus();
  }

  /**
   * A click on the picture shows it large, here. The picture is still a link to the large one, so what a
   * browser does with a link otherwise (a new tab on a middle click, or a click with a modifier key) stays.
   * Not of a step shown alone (WorkflowStore.single): its frame is the size of the step, with no room for a
   * larger picture, so the picture there is no link at all.
   */
  protected enlarge(event: MouseEvent): void {
    if (this.store.single()) return;
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    this.enlargedPicture.show(this.nodeId());
  }

  protected closeEnlarged(): void {
    this.enlargedPicture.close();
  }

  protected setFullResolution(on: boolean): void {
    this.enlargedPicture.setFullResolution(on);
  }

  protected goEnlarged(direction: Direction): void {
    this.enlargedPicture.go(direction);
  }

  protected readonly invertMask = INVERT_MASK;
  /** What the "Linear" on the picture of a linear image means: its tooltip. */
  protected readonly linearHint = LINEAR_HINT;

  protected setInverted(value: unknown): void {
    this.store.apply(setParam(this.nodeId(), INVERT_MASK, value));
  }

  protected remove(): void {
    this.store.apply(removeStep(this.nodeId()));
  }

  /** Runs the step again, its cached result thrown away (a composite: every step inside it). */
  protected regenerate(): void {
    void this.generations.regenerate(this.nodeId());
  }
}

const NO_PICTURE: Readonly<Record<StepRun['status']['status'], string>> = {
  stale: 'Not generated',
  queued: 'Waiting to be generated',
  working: 'Generating…',
  completed: 'No picture',
  skipped: 'No picture: skipped',
  error: 'No picture: failed',
};
/** The port the image a step's mask is applied to arrives on (the mask's: MASK_PORT), the same on every step that takes a mask. */
const IMAGE_PORT = 'in_image';
const MASK_HINT = 'Show the mask over the image arriving at this step: red where the mask keeps the step off the image';
const MASK_NOT_KNOWN = 'The mask can be shown over the image once the steps that give this step its image and its mask are generated';
const MASK_LINEAR = 'The mask comes from a linear image, so its picture may be brighter than the mask is.';
const NO_PORTS: StepPorts = { inputs: [], outputs: [] };
const NO_RUN: StepRun = {
  status: { status: 'stale', label: 'Not generated as it is now' },
  shown: { lines: [], image: undefined, expectsImage: false },
};
