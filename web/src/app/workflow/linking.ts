import { inject, Injectable, signal } from '@angular/core';
import {
  caresAboutKind,
  linearities,
  linearityIssues,
  linearityOn,
  linearityWarnings,
  settingNotes,
  type KindWarning,
  type SettingNote,
} from '@fasterism/shared/execution/linearity';
import { flatten, sourcesBehind } from '@fasterism/shared/execution/plan';
import { caresAboutStars, starWarnings } from '@fasterism/shared/execution/stars';
import { compressedWarnings, compresses, isCompressed } from '@fasterism/shared/execution/compressed';
import { connectIssue, type ConnectIssue } from '@fasterism/shared/workflow/connect';
import { connect, reconnect, withoutEdge } from '@fasterism/shared/workflow/edit';
import type { InputRef, OutputRef } from '@fasterism/shared/workflow/graph';
import type { EdgeId } from '@fasterism/shared/workflow/ids';
import { isInputPortId, isOutputPortId } from '@fasterism/shared/workflow/ids';
import { Canvas } from './canvas';
import type { Point } from './routing/draw';
import { portKey } from './routing/route';
import { WorkflowStore } from './workflow-store';

/** The end of a line that stays where it is while the other end is dragged. */
export type LinkEnd = { readonly side: 'output'; readonly ref: OutputRef } | { readonly side: 'input'; readonly ref: InputRef };

/** A port the dragged end is, or is not, allowed to end on: the line that would make, and what is wrong with it. */
export interface LinkTarget {
  readonly from: OutputRef;
  readonly to: InputRef;
  /** Why the line cannot end here (it would close a loop, the input is taken, ...); undefined if it can. */
  readonly issue: ConnectIssue | undefined;
  /**
   * What is not advised about a line that can end here, if anything: it would bring a step the kind of image
   * its tool is not meant for by convention, or one a setting of the step says is the other kind. It may be
   * drawn all the same.
   */
  readonly warning?: string;
}

/** A line being drawn, or an end of an existing line being moved: pressed, and perhaps dragged. */
export interface LinkDrag {
  readonly anchor: LinkEnd;
  /** The line whose other end is being moved; undefined for a new line. */
  readonly edge: EdgeId | undefined;
  /** The dot a new line starts at. */
  readonly handle: HTMLElement | undefined;
  /** The pointer that holds the line (a finger, the mouse): what another one does meanwhile is not about it. */
  readonly pointerId: number | undefined;
  /**
   * Every port on another step that is of the kind the dragged end goes on (inputs, for a line from an output),
   * by port key. Empty until the press has become a drag: a click needs none of it.
   */
  readonly targets: ReadonlyMap<string, LinkTarget>;
  /** The target the line would end on if dropped now, allowed or not. */
  readonly hover: string | undefined;
  /** Where the pointer went down, in viewport pixels. */
  readonly start: Point;
  /** The pointer has moved far enough for this to be a drag and not a click. */
  readonly dragging: boolean;
}

const mistakeKey = (issue: KindWarning): string => `${issue.step} ${issue.port}`;
const noteKey = (note: SettingNote): string => `${note.step} ${note.field}`;

/** What is known of the kinds of image in the document as it is, looked up once for all the ports a line is judged for. */
interface KindsNow {
  /** The inputs that are brought the wrong kind already: not what a new line would be to blame for. */
  readonly mistakes: ReadonlySet<string>;
  /** The same of the warnings, and of the settings that say the other kind arrives. */
  readonly warnings: ReadonlySet<string>;
  readonly notes: ReadonlySet<string>;
  /**
   * Whether any step in the document has anything to say of the kind of image it is brought (a need, a
   * convention, a setting that follows it). Where none has, no line can be a mistake or be warned of.
   */
  readonly needed: boolean;
  /** Whether an output of the canvas is known to give linear or stretched images. One that is not can be connected anywhere. */
  readonly known: (from: OutputRef) => boolean;
}

/**
 * The line the user is drawing or re-attaching right now, if any. Not part of the workflow (the change is made
 * by an edit when the drag ends on a port): this is only what the steps need to see to light up the ports it
 * may end on.
 */
@Injectable({ providedIn: 'root' })
export class Linking {
  private readonly store = inject(WorkflowStore);
  private readonly canvas = inject(Canvas);
  readonly drag = signal<LinkDrag | undefined>(undefined);
  /**
   * Where the pointer that holds the line is, in viewport pixels. Not in `drag`: it changes with every move
   * of the pointer, and only the line being drawn follows it; what the ports show changes when `hover` does.
   */
  readonly pointer = signal<Point>({ x: 0, y: 0 });

  private kindsNow(): KindsNow {
    const document = this.store.document();
    const steps = flatten(document);
    const kinds = linearities(steps);
    const known = new Map<string, boolean>();
    return {
      mistakes: new Set(linearityIssues(steps, kinds).map(mistakeKey)),
      warnings: new Set([...linearityWarnings(steps, kinds), ...starWarnings(steps), ...compressedWarnings(steps)].map(mistakeKey)),
      notes: new Set(settingNotes(steps, kinds).map(noteKey)),
      needed: [...steps.values()].some((step) => caresAboutKind(step.tool.id) || caresAboutStars(step.tool.id) || compresses(step.tool.id)),
      known: (from) => {
        const key = portKey(from.node, from.port);
        let answer = known.get(key);
        if (answer === undefined) {
          try {
            // (or a JPEG, which is a warning wherever it is worked on)
            answer = sourcesBehind(document, this.store.pathTo(from.node), from.port).some(
              (source) => linearityOn(steps, kinds, source) !== 'unknown' || isCompressed(steps, source),
            );
          } catch {
            answer = true; // not found: nothing is taken for granted about it
          }
          known.set(key, answer);
        }
        return answer;
      },
    };
  }

  /**
   * Whether a line that may otherwise be drawn would bring a tool the kind of image it is not made for (a
   * linear one to curves, say): a mistake the workflow does not have yet, anywhere, with the line in it. A
   * line through the port of a composite is judged by where it leads. And if not, whether it would bring one
   * the kind it is not meant for by convention, or the kind a setting of a step says it is not: a warning,
   * for a line that may be drawn all the same.
   *
   * Finding that out for certain takes the whole document with the line in it, taken apart: too much to do
   * for every port of the canvas. Mostly it need not be done. Where no step needs one kind there is nothing
   * to get wrong; and a new line from an output that is not known to give either kind makes nothing known
   * downstream that was not, so it cannot be a mistake or cause one. (Not so for a line that is moved: taking
   * it away from where it was can itself make a kind known there.)
   */
  private wrongKind(
    target: { from: OutputRef; to: InputRef },
    moved: EdgeId | undefined,
    now: KindsNow,
  ): { readonly issue?: ConnectIssue; readonly warning?: string } {
    if (!now.needed || (moved === undefined && !now.known(target.from))) return {};
    const after = this.store.afterLine(moved !== undefined ? reconnect(moved, target) : connect(target.from, target.to));
    if (!after) return {};
    const steps = flatten(after);
    const kinds = linearities(steps);
    const made = linearityIssues(steps, kinds).find((issue) => !now.mistakes.has(mistakeKey(issue)));
    if (made) return { issue: { kind: 'linearity', message: made.message } };
    const warned = [...linearityWarnings(steps, kinds), ...starWarnings(steps), ...compressedWarnings(steps)].find(
      (issue) => !now.warnings.has(mistakeKey(issue)),
    );
    const noted = settingNotes(steps, kinds).find((note) => !now.notes.has(noteKey(note)));
    const warning = warned?.message ?? noted?.message;
    return warning === undefined ? {} : { warning };
  }

  /**
   * Every port a line may or may not end on whose other end is `anchor`, by port key: the ports of the other
   * steps that are of the kind the free end goes on, each with what would be wrong with the line. With
   * `moved`, the line whose end is being moved, they are judged as if that line were not there.
   */
  targets(anchor: LinkEnd, moved?: EdgeId): ReadonlyMap<string, LinkTarget> {
    const whole = { nodes: this.canvas.nodes(), edges: this.canvas.edges() };
    const graph = moved !== undefined ? withoutEdge(whole, moved) : whole;
    const targets = new Map<string, LinkTarget>();
    // (looked up only if a line can be drawn at all, and then once)
    let kinds: KindsNow | undefined;
    for (const [node, ports] of this.canvas.ports()) {
      if (node === anchor.ref.node) continue;
      for (const port of anchor.side === 'output' ? ports.inputs : ports.outputs) {
        const id: string = port.id;
        const target =
          anchor.side === 'output' && isInputPortId(id)
            ? { from: anchor.ref, to: { node, port: id } }
            : anchor.side === 'input' && isOutputPortId(id)
              ? { from: { node, port: id }, to: anchor.ref }
              : undefined;
        if (!target) continue;
        const refused = connectIssue(graph, target.from, target.to, this.canvas.outer());
        const judged = refused ? { issue: refused } : this.wrongKind(target, moved, (kinds ??= this.kindsNow()));
        targets.set(portKey(node, id), {
          ...target,
          issue: judged.issue,
          ...(judged.warning === undefined ? {} : { warning: judged.warning }),
        });
      }
    }
    return targets;
  }

  /**
   * The pointer went down on the free end of a line: a new one from an output's dot, or, with `edge`, the end
   * of that line opposite `anchor`. Nothing is worked out yet: this may be a click (see `start`).
   */
  begin(anchor: LinkEnd, at: Point, from: { edge?: EdgeId; handle?: HTMLElement; pointerId?: number } = {}): void {
    this.pointer.set(at);
    this.drag.set({
      anchor,
      edge: from.edge,
      handle: from.handle,
      pointerId: from.pointerId,
      targets: new Map(),
      hover: undefined,
      start: at,
      dragging: false,
    });
  }

  /**
   * The press has become a drag: now the ports the line may end on are found (`targets`). What an existing
   * line may be moved to is judged as if it were not there.
   */
  start(): void {
    const drag = this.drag();
    if (drag && !drag.dragging) this.drag.set({ ...drag, dragging: true, targets: this.targets(drag.anchor, drag.edge) });
  }

  /** The line is over another target than before, or over none. */
  hover(key: string | undefined): void {
    const drag = this.drag();
    if (drag && drag.hover !== key) this.drag.set({ ...drag, hover: key });
  }
}
