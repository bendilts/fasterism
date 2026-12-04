import { NgComponentOutlet } from '@angular/common';
import { afterNextRender, Component, computed, effect, ElementRef, inject, Injector, signal, untracked, type Type } from '@angular/core';
import { COMPOSITE } from '@fasterism/shared/tool/custom';
import { withParameterValue } from '@fasterism/shared/tool/sirilpm';
import { insideComposite, insideCompositeTogether, setPromoted } from '@fasterism/shared/workflow/edit';
import { nameOf } from '@fasterism/shared/workflow/graph';
import { isNodeId } from '@fasterism/shared/workflow/ids';
import { compositeDisplay, isCompositeOnly } from '@fasterism/shared/workflow/ports';
import { promotedOrigin, promotedSettings, type PromotedOrigin, type PromotedSetting } from '@fasterism/shared/workflow/promoted';
import { StepStatuses } from '../../execution/step-statuses';
import { Field } from '../field';
import { HoistRow } from '../hoist-row';
import { followScrolling } from '../preview-follow';
import { PreviewedStep } from '../previewed-step';
import { Selection } from '../selection';
import { stepBodyFor } from '../step-bodies';
import { StepBody, type HostedStep, type StepFor } from '../step-body';
import { UserFilters } from '../user-filters';
import { LiveFollow, liveTargetKey } from './live-follow';

/** A promoted setting as the composite shows it: with the step it is in the end a setting of, and that step's body if it has a live preview. */
interface Shown extends PromotedSetting {
  readonly origin: PromotedOrigin | undefined;
  /** Tells one step inside from another: the same for every setting of the same step. */
  readonly key: string | undefined;
  readonly body: HostedBody | undefined;
  /** What the body is given to work on that step from here. */
  readonly inputs: Record<string, unknown> | undefined;
  /** Where its help is: the setting of the step inside that it stands for. */
  readonly helpOf: { readonly tool: string; readonly field: string } | undefined;
  /** It sets a step that came with a shared workflow, which takes no change: shown disabled. */
  readonly kept: boolean;
}

/** The body of a step inside that a composite shows of it: one with a live preview. */
interface HostedBody {
  readonly component: Type<unknown>;
  /** The composite shows the body whole in place of the setting (PreviewedStep.whole); otherwise its preview only. */
  readonly whole: boolean;
}

/** The body of a tool's steps, if it is one with a live preview: every body that extends PreviewedStep is. */
function hostedBodyFor(toolId: string): HostedBody | undefined {
  const component: unknown = stepBodyFor(toolId);
  if (typeof component !== 'function' || !(component.prototype instanceof PreviewedStep)) return undefined;
  return { component: component as Type<unknown>, whole: (component as unknown as typeof PreviewedStep).whole };
}

const NO_DRAFTS: Readonly<Record<string, unknown>> = {};

/**
 * What a setting of a step is while a control of the composite is dragged to `value`: the value itself, or for
 * one parameter of a Pixel math step the whole text with that number in it. Undefined if it cannot be said.
 */
function draftOf(origin: PromotedOrigin, value: unknown): unknown {
  if (origin.parameter === undefined) return value;
  const params: Readonly<Record<string, unknown>> = origin.step.params;
  const text = params[origin.field];
  return typeof text === 'string' && typeof value === 'number' ? withParameterValue(text, origin.parameter, value) : undefined;
}

/**
 * A composite step, from outside: its promoted settings (the interior settings it shows as its own, each
 * changing every interior setting it stands for; where the step is itself inside a composite, each can be shown
 * on that one in turn, by the name it has here; a filter choice offers the user's filters, and sets each
 * interior setting from the one chosen), and how much is in it, on the button that opens it: the
 * canvas then shows the sub-workflow inside (the store's `enter`).
 *
 * A setting of a step that has a live preview (a crop, a combination of channels) brings the preview along:
 * once such a setting has been used here, and until the composite is no longer selected or that step has been
 * generated, the step's own preview stands beside the composite, as it would beside the step. It is the step's
 * body itself that shows it (HostedStep), so whatever is done on the picture is done to that step, to all of
 * its settings and not only the ones shown here, and to every other step a setting shown here sets along with
 * it (insideCompositeTogether); and a drag follows from one to the other while it goes on. A
 * step whose body is one control (the curves) is shown as that control, whole.
 *
 * Where the composite's "Image to display" step says so ("Follow the composite's settings live"), and that image
 * can be worked out in the browser from the step the setting is of onwards (every step between them is one of
 * sketch/stages.ts: a formula, the colour taken out after it, stretches), the picture beside the composite is of
 * that image instead, the composite's own result (CompositePicture): it
 * follows whichever of the settings is dragged, through all of those steps. Such a setting needs no preview of
 * its own step to open one (a parameter of a Pixel math step). Above that picture is a list of the steps
 * after the result, outside the composite too, that can be drawn the same way (LiveFollow): with one of them
 * chosen the picture is of what that step gives, so a formula in here is tuned on what the stretches after the
 * composite make of it.
 */
@Component({
  selector: 'app-composite-step',
  imports: [Field, HoistRow, LiveFollow, NgComponentOutlet],
  styles: `
    @use 'step' as *;

    :host {
      @include step-body;
    }
    .mixed {
      @include step-note;
      font-size: 0.85em;
    }
    .whole {
      @include step-body;
    }
    .open {
      @include step-button;
    }
    .preview {
      @include step-preview;
    }
    .kept {
      cursor: not-allowed;

      app-field {
        opacity: 0.55;
      }
    }
    /* (in a composite that is drawn back as a whole, they are drawn back with it and no further) */
    :host-context(app-node.imported) .kept app-field {
      opacity: 1;
    }
    /* looking inside changes nothing: also possible in an earlier version, where the rest of a step is not */
    /* (and in a composite that came with a shared workflow, whose settings take no change: docs/sharing.md) */
    :host-context(.readonly) .open,
    :host-context(app-node.imported) .open {
      pointer-events: auto;
    }
  `,
  template: `
    @for (setting of settings(); track setting.index) {
      @if (setting.kept) {
        <!-- a setting of a step that came with a shared workflow: shown, and takes no change (docs/sharing.md) -->
        <div class="kept" [title]="keptHint">
          <app-field inert [name]="setting.field.label" [field]="setting.field" [helpOf]="setting.helpOf" [value]="setting.value" />
        </div>
      } @else if (setting.body?.whole && setting.inputs) {
        <div class="whole">
          <app-hoist-row [always]="true" [name]="setting.field.label" [label]="setting.field.label" />
          <ng-container *ngComponentOutlet="setting.body.component; inputs: setting.inputs" />
        </div>
      } @else {
        <app-field
          [name]="setting.field.label"
          [field]="setting.field"
          [helpOf]="setting.helpOf"
          [value]="shownValue(setting)"
          (pointerdown)="touch(setting)"
          (focusin)="touch(setting)"
          (draft)="drafting(setting, $event)"
          (commit)="set(setting.index, $event)"
        />
      }
      @if (setting.mixed) {
        <p class="mixed">Set differently inside; changing it here sets it everywhere.</p>
      }
      @if (setting.filter && setting.value === undefined) {
        <p class="mixed">Set inside for none of the filters in the app’s settings; choosing one here sets everything for it.</p>
      }
    }
    @if (result(); as giving) {
      <aside class="preview">
        <app-live-follow
          [targets]="followers()"
          [(chosen)]="following"
          [chain]="giving"
          own="This composite’s result"
          [first]="firstName()"
        />
      </aside>
    } @else if (previewed(); as setting) {
      <ng-container *ngComponentOutlet="setting.body.component; inputs: setting.inputs" />
    }
    <button type="button" class="open" title="Open this step and edit what is inside" (click)="store.enter(nodeId())">
      {{ summary() }} <span data-icon="chevron_right" aria-hidden="true"></span>
    </button>
  `,
})
export class CompositeStep extends StepBody<StepFor<typeof COMPOSITE.id>> {
  private readonly selection = inject(Selection);
  private readonly userFilters = inject(UserFilters);
  private readonly statuses = inject(StepStatuses);
  private readonly element: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly injector = inject(Injector);

  /** The step inside whose preview is open here (a `key` of `settings`), after one of its settings was used. */
  private readonly active = signal<string | undefined>(undefined);
  /** A setting shown here that is being dragged (a slider): which step's and which field of it, and where it is. */
  protected readonly draft = signal<
    { readonly key: string | undefined; readonly field: string | undefined; readonly value: unknown } | undefined
  >(undefined);
  /** What a drag on the open preview has its step's settings at, by field. */
  private readonly sketched = signal<{ readonly key: string; readonly values: Readonly<Record<string, unknown>> } | undefined>(undefined);

  protected readonly keptHint =
    'A setting of a shared step: it came with this imported workflow as its author ran it. The original frames are not here, so it cannot be changed.';

  protected readonly settings = computed((): Shown[] => {
    const { params } = this.step();
    // (one object for every setting of the same step: the body is given the same thing whichever of them was used)
    const hosts = new Map<string, Record<string, unknown>>();
    const path = this.store.pathTo(this.nodeId());
    return promotedSettings(params, this.userFilters.filters()).map((setting): Shown => {
      const kept = (params.promoted[setting.index]?.targets ?? []).some((target) => this.statuses.holdsImported([...path, target.node]));
      const origin = promotedOrigin(params, setting.index);
      const body = origin && hostedBodyFor(origin.step.tool);
      const helpOf = origin && { tool: origin.step.tool, field: origin.field };
      if (!origin || kept) return { ...setting, origin, key: undefined, body: undefined, inputs: undefined, helpOf, kept };
      const key = [...origin.within, origin.node].join('/');
      if (!body) return { ...setting, origin, key, body: undefined, inputs: undefined, helpOf, kept };
      let inputs = hosts.get(key);
      if (!inputs) {
        inputs = { nodeId: origin.node, step: origin.step, hosted: this.host(key, origin, body.whole) };
        hosts.set(key, inputs);
      }
      return { ...setting, origin, key, body, inputs, helpOf, kept };
    });
  });

  /** The setting whose step's preview is open: the first shown here of that step. */
  protected readonly previewed = computed(() => {
    const active = this.active();
    const setting =
      active === undefined ? undefined : this.settings().find((candidate) => candidate.key === active && !candidate.body?.whole);
    return setting?.body && setting.inputs ? { body: setting.body, inputs: setting.inputs } : undefined;
  });

  /**
   * The step inside that gives the image the composite shows, where its "Image to display" step says that the
   * picture beside the composite is to be of that image (compositeDisplay, `live`), if it is a step of the
   * composite itself.
   */
  private readonly last = computed(() => {
    const { params } = this.step();
    const display = compositeDisplay(params);
    const source = display.live ? display.image : undefined;
    const node = source && Object.hasOwn(params.graph.nodes, source.node) ? params.graph.nodes[source.node] : undefined;
    return source && node && node.tool !== COMPOSITE.id && !isCompositeOnly(node) ? { source, node } : undefined;
  });
  /** What the step whose setting is being used is called: where the picture's chain of steps starts. */
  protected readonly firstName = computed(() => {
    const active = this.active();
    const shown = active === undefined ? undefined : this.settings().find((setting) => setting.key === active);
    return shown?.origin ? nameOf(shown.origin.step) : 'the first step';
  });

  /** The step after the composite's result that its picture is of (liveTargetKey), as chosen above the picture; undefined: the result itself. */
  protected readonly following = signal<string | undefined>(undefined);
  /**
   * The steps after the one whose setting is being used that the picture can be of in place of the composite's
   * result (StepStatuses.liveFollowers): those after the result, in the composite or after it. None unless the
   * result itself can be drawn live.
   */
  protected readonly followers = computed(() => {
    const active = this.active();
    const last = this.last();
    if (active === undefined || !last || this.hosted()) return [];
    const path = this.store.pathTo(this.nodeId());
    const result = [...path, last.source.node].join('/');
    return this.statuses
      .liveFollowers([...path, ...active.split('/').filter(isNodeId)])
      .filter((target) => target.path.join('/') !== result);
  });

  /**
   * What the composite's result is worked out from live, with the setting that is being used as it is dragged:
   * there while a setting was used here whose step is, with every step after it up to the one that gives the
   * result, worked out in the browser (StepStatuses.liveGiving). The picture beside the composite is then of
   * that (CompositePicture) and not of the setting's own step. With a step after the result chosen
   * (`following`), it is what that step gives instead, drawn the same way.
   */
  protected readonly result = computed(() => {
    const active = this.active();
    const last = this.last();
    if (active === undefined || !last || this.hosted()) return undefined;
    const path = this.store.pathTo(this.nodeId());
    const draft = this.draft();
    const settings = draft?.key === active && draft.field !== undefined ? { [draft.field]: draft.value } : NO_DRAFTS;
    const drafts = new Map([[`${path.join('/')}/${active}`, settings]]);
    const chosen = this.following();
    const target = chosen === undefined ? undefined : this.followers().find((follower) => liveTargetKey(follower) === chosen);
    return (
      (target && this.statuses.liveGiving(target.path, target.port, drafts)) ??
      this.statuses.liveGiving([...path, last.source.node], last.source.port, drafts)
    );
  });

  /** The steps that do something: the composite's ports and what it shows (Input, Output and display steps) are not counted. */
  protected readonly summary = computed(() => {
    const nodes = Object.values(this.step().params.graph.nodes);
    const count = nodes.filter((node) => !isCompositeOnly(node)).length;
    return nodes.length === 0 ? 'Empty' : count === 1 ? '1 step inside' : `${count} steps inside`;
  });

  constructor() {
    super();
    // a preview stays until the composite is no longer selected, and then needs a touch again
    effect(() => {
      if (!this.selection.nodes().has(this.nodeId())) this.active.set(undefined);
    });
    // the picture of the composite's result goes when the composite has been generated: the real image is then on it
    let before: string | undefined;
    effect(() => {
      const { status } = this.statuses.of(this.store.pathTo(this.nodeId()));
      if ((before === 'queued' || before === 'working') && status === 'completed' && untracked(() => this.result() !== undefined))
        this.active.set(undefined);
      before = status;
    });
    // and while it is open, it slides down beside the step to stay in sight, as a step's own preview does (preview-follow.ts)
    effect((onCleanup) => {
      if (this.result() === undefined) return;
      let stop: (() => void) | undefined;
      const rendered = afterNextRender(
        () => {
          const preview = this.element.nativeElement.querySelector<HTMLElement>(':scope > .preview');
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

  /** A control here is being dragged: where it is, as a setting of the step it is in the end a setting of. */
  protected drafting(setting: Shown, value: unknown): void {
    const { origin } = setting;
    const drafted = origin && draftOf(origin, value);
    this.draft.set(origin && drafted !== undefined ? { key: setting.key, field: origin.field, value: drafted } : undefined);
  }

  /** What a step inside is given to be shown here: where it is from the canvas (this composite, then on inwards), and the ways to and from this step. */
  private host(key: string, origin: PromotedOrigin, whole: boolean): HostedStep {
    return {
      // (for a composite that is itself shown hosted, there is nothing to host: it has no preview)
      within: [this.nodeId(), ...origin.within],
      previewOnly: !whole,
      drafts: computed(() => {
        const draft = this.draft();
        return draft?.key === key && draft.field !== undefined ? { [draft.field]: draft.value } : NO_DRAFTS;
      }),
      sketch: (values) => {
        if (values) this.sketched.set({ key, values });
        else if (this.sketched()?.key === key) this.sketched.set(undefined);
      },
      close: () => {
        if (this.active() === key) this.active.set(undefined);
      },
      // (so that a crop drawn on the picture of one channel's crop is every channel's crop the composite shows as one)
      apply: (edit) =>
        this.store.apply(
          insideCompositeTogether(
            this.nodeId(),
            origin.within.reduceRight((inner, id) => insideComposite(id, inner), edit),
          ),
        ),
    };
  }

  /** A setting's value as it is now: while its step's preview is being dragged on, what the drag has it at. */
  protected shownValue(setting: Shown): unknown {
    const sketched = this.sketched();
    // (a parameter is not something a drag on a preview sets)
    const field = setting.origin?.parameter === undefined ? setting.origin?.field : undefined;
    return sketched && field !== undefined && sketched.key === setting.key && Object.hasOwn(sketched.values, field)
      ? sketched.values[field]
      : setting.value;
  }

  /**
   * A setting was used: if its step has a live preview, or the composite's result can be worked out live from
   * that step on, the picture opens here, and the composite is selected, as a step is whose own preview opens.
   */
  protected touch(setting: Shown): void {
    if (this.store.readOnly() || setting.key === undefined) return;
    if (!setting.body && !this.followed(setting.key)) return;
    if (!this.selection.nodes().has(this.nodeId())) this.selection.set([this.nodeId()], []);
    this.active.set(setting.key);
  }

  /** Whether the composite's result can be worked out live from a step inside (a `key` of `settings`) onwards. */
  private followed(key: string): boolean {
    const last = this.last();
    if (!last || this.hosted()) return false;
    const path = this.store.pathTo(this.nodeId());
    const drafts = new Map([[`${path.join('/')}/${key}`, NO_DRAFTS]]);
    return this.statuses.liveGiving([...path, last.source.node], last.source.port, drafts) !== undefined;
  }

  /** Changes a promoted setting (an undoable edit). */
  protected set(index: number, value: unknown): void {
    this.draft.set(undefined);
    this.store.apply(setPromoted(this.nodeId(), index, value, this.userFilters.filters()));
  }
}
