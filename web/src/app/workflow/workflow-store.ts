import { computed, Injectable, signal } from '@angular/core';
import { withFollowingSettings } from '@fasterism/shared/execution/following';
import { COMPOSITE } from '@fasterism/shared/tool/custom';
import type { DeepReadonly } from '@fasterism/shared/tool/field';
import { assertValid } from '@fasterism/shared/validator';
import { insideComposite, interior, type WorkflowEdit } from '@fasterism/shared/workflow/edit';
import type { CompositeStep } from '@fasterism/shared/workflow/graph';
import type { NodeId } from '@fasterism/shared/workflow/ids';
import { rebaseAll } from '@fasterism/shared/workflow/rebase';
import { keepsImported } from '@fasterism/shared/execution/sharing';
import { emptyWorkflow, isWorkflow, type ReadonlyWorkflow } from '@fasterism/shared/workflow/workflow';

/** One step of history: an edit's label, and the document on the other side of it. */
interface Entry {
  readonly label: string;
  readonly workflow: ReadonlyWorkflow;
}

interface History {
  /** Oldest first: each holds the document as it was before the edit with that label. */
  readonly past: readonly Entry[];
  readonly present: ReadonlyWorkflow;
  /** Most recently undone last: each holds the document as it is after the edit with that label. */
  readonly future: readonly Entry[];
}

/** A composite step that has been opened: its id in the workflow around it, its name, and the sub-workflow inside it. */
interface Level {
  readonly id: NodeId;
  readonly name: string;
  readonly workflow: ReadonlyWorkflow;
}

/** How many edits can be undone. Documents share their unchanged parts, so each one costs little. */
const LIMIT = 500;

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    // parts shared with an earlier document are frozen already, and are skipped with all they contain
    for (const item of Object.values(value)) deepFreeze(item);
  }
  return value;
}

/**
 * The workflow being edited, and the only way to change it.
 *
 * `document` is the whole of it. `workflow` is the part of it on the canvas: the document itself, or, after
 * `enter`, the sub-workflow inside a composite step (and so on inwards: `path` lists the composites entered).
 * Everything on the canvas reads `workflow` and changes it with `apply`, and so works the same at any depth.
 * Undo and redo are of the document: there is one history, whatever is on the canvas.
 *
 * `workflow` is read-only three times over: its type has no writable member, the object is frozen (a write
 * throws), and the signal itself cannot be set from outside. Every change is an edit from
 * `@fasterism/shared/workflow/edit` passed to `apply`, which records it for undo, so there is no such
 * thing as a change that undo does not know about. Each result is checked with `isWorkflow`: an edit that
 * would leave an inconsistent document throws and changes nothing.
 */
@Injectable({ providedIn: 'root' })
export class WorkflowStore {
  readonly #history = signal<History>({
    past: [],
    present: deepFreeze(emptyWorkflow()),
    future: [],
  });

  /** The whole document: what is saved, and what undo and redo step through. */
  readonly document = computed(() => this.#history().present);

  /** Another document shown in place of this one, to look at and not to change: see `view`. */
  readonly #viewed = signal<ReadonlyWorkflow | undefined>(undefined);
  /**
   * The document itself is only to be looked at, for good: the viewer of a shared workflow (docs/sharing.md,
   * "The viewer"), which has nowhere to save a change to.
   */
  readonly locked = signal(false);
  /**
   * The document is one step, shown alone to be looked at as the step it is (the viewer's `?step=`:
   * docs/sharing.md, "The viewer"): the canvas stays at its own size, and no help comes up over it.
   */
  readonly single = signal(false);
  /** Whether what is on the canvas is only being looked at (an earlier version, see `view`, or a locked document): nothing changes it. */
  readonly readOnly = computed(() => this.#viewed() !== undefined || this.locked());
  /** Whether what is on the canvas is an earlier version of the document (`view`), which the canvas says. */
  readonly past = computed(() => this.#viewed() !== undefined);
  /** The whole of what is shown: the document, or what `view` put in its place. */
  readonly shown = computed(() => this.#viewed() ?? this.document());
  /** What the last change to the document was, in words ("Add Files", "Undo Add Files"): what a save of it is called. */
  lastChange = '';

  /** The composite steps asked for by `enter`, outermost first. Some may not be there (any more): see #levels. */
  readonly #entered = signal<readonly NodeId[]>([]);
  /**
   * The composites that are open, outermost first: as far along #entered as each is a composite step of the
   * one before. Undoing the step that is open away shows what is around it, and redoing it shows it again.
   */
  readonly #levels = computed((): readonly Level[] => {
    const levels: Level[] = [];
    let around = this.shown();
    for (const id of this.#entered()) {
      const workflow = interior(around, id);
      if (!workflow) break;
      levels.push({ id, name: workflow.title, workflow });
      around = workflow;
    }
    return levels;
  });

  /** The composite the canvas is confined to (`confine`), by the ids that lead to it; empty where it is not. */
  readonly #confined = signal<readonly NodeId[]>([]);
  /**
   * How many of the composites that are open cannot be left (`confine`): the outermost of `path`. 0 everywhere
   * but in the viewer of one composite of a shared workflow.
   */
  readonly floor = computed(() => this.#confined().length);

  /** The composite steps the canvas is inside of, outermost first, each by its id where it is and its name. Empty at the top. */
  readonly path = computed((): readonly { readonly id: NodeId; readonly name: string }[] => this.#levels());
  /** The ids of `path` alone: the place in the document of what is on the canvas. */
  readonly #place = computed((): readonly NodeId[] => this.#levels().map((level) => level.id));
  /** Tells one place in the document from another: the same text for the same `path`. */
  readonly level = computed(() => this.#place().join('/'));
  /** What is on the canvas: the document, or the inside of the innermost composite of `path` as a workflow of its own. */
  readonly workflow = computed(() => this.#levels().at(-1)?.workflow ?? this.shown());
  /** The composite step whose inside is on the canvas, as the workflow around it holds it; undefined at the top. */
  readonly enclosing = computed((): { readonly id: NodeId; readonly step: DeepReadonly<CompositeStep> } | undefined => {
    const levels = this.#levels();
    const last = levels.at(-1);
    if (!last) return undefined;
    const step = (levels.at(-2)?.workflow ?? this.shown()).graph.nodes[last.id];
    return step?.tool === COMPOSITE.id ? { id: last.id, step } : undefined;
  });
  /**
   * The place in the document of a step of the canvas: the composites the canvas is inside of, then the step.
   * What everything that knows steps by their place in the whole document (statuses, generations) is asked with.
   */
  pathTo(id: NodeId): NodeId[] {
    return [...this.#place(), id];
  }

  /** What Undo would undo ("Add Files"); undefined when there is nothing to undo. */
  readonly undoLabel = computed(() => (this.readOnly() ? undefined : this.#history().past.at(-1)?.label));
  readonly redoLabel = computed(() => (this.readOnly() ? undefined : this.#history().future.at(-1)?.label));

  /**
   * Puts another document on the canvas in place of this one (an earlier version of it), to be looked at only:
   * until `view(undefined)` brings the document back, `apply`, `undo` and `redo` do nothing. The document
   * itself is not touched, and what is entered stays entered as far as the other document has it too.
   */
  view(workflow: ReadonlyWorkflow | undefined): void {
    if (workflow) assertValid(isWorkflow, workflow, 'workflow');
    this.#viewed.set(workflow && deepFreeze(workflow));
  }

  /** Shows the inside of a composite step of what is on the canvas now. Not an edit. Nothing happens if `id` is not one. */
  enter(id: NodeId): void {
    if (interior(this.workflow(), id)) this.#entered.set([...this.#levels().map((level) => level.id), id]);
  }

  /** Back out to where `path` was `depth` long: 0 is the document itself, or as far out as `confine` lets. Not an edit. */
  leaveTo(depth: number): void {
    this.#entered.set(
      this.#levels()
        .slice(0, Math.max(0, this.floor(), depth))
        .map((level) => level.id),
    );
  }

  /**
   * Shows the inside of the composite step that `ids` lead to (the composites it is inside of, then itself) and
   * nothing around it: `leaveTo` goes no further out than there, and the breadcrumb names nothing before it.
   * It may be said before the document is there: every document loaded from then on is shown from there. The document stays whole: what arrives at the composite from
   * outside is still what its Input steps show (docs/sharing.md, "The viewer").
   */
  confine(ids: readonly NodeId[]): void {
    this.#confined.set([...ids]);
    this.#entered.set([...ids]);
  }

  /**
   * Makes a change to what is on the canvas (`workflow`): inside a composite, that is a change to the
   * sub-workflow there. Throws (EditError, ValidationError) and changes nothing if the edit does not apply.
   */
  apply(edit: WorkflowEdit): void {
    this.applyToDocument(this.#onCanvas(edit));
  }

  /**
   * Draws or moves a line on the canvas (`connect`, `reconnect`, `addStepConnected`), as `apply` does, and in
   * the same change sets what the step it leads into has to say of the kind of image arriving (Separate
   * stars's "Linear input"): `withFollowingSettings`.
   */
  applyLine(edit: WorkflowEdit): void {
    this.applyToDocument(withFollowingSettings(this.#onCanvas(edit)));
  }

  /** `edit`, a change to what is on the canvas, as a change to the whole document. */
  #onCanvas(edit: WorkflowEdit): WorkflowEdit {
    return this.#levels().reduceRight((inner, level) => insideComposite(level.id, inner), edit);
  }

  /**
   * Makes a change to the composite step whose inside is on the canvas, in the workflow around it: to what it
   * holds besides the sub-workflow (its promoted settings). `edit` is given that step's id there. Nothing
   * happens at the top; throws like `apply`.
   */
  applyToEnclosing(edit: (id: NodeId) => WorkflowEdit): void {
    const levels = this.#levels();
    const last = levels.at(-1);
    if (!last) return;
    this.applyToDocument(levels.slice(0, -1).reduceRight((inner, level) => insideComposite(level.id, inner), edit(last.id)));
  }

  /**
   * What the document would be after a change to what is on the canvas, without making it: to judge a change
   * before it is offered. Undefined if the edit does not apply.
   */
  after(edit: WorkflowEdit): ReadonlyWorkflow | undefined {
    try {
      return this.#onCanvas(edit)(this.document()).workflow;
    } catch {
      return undefined;
    }
  }

  /** What the document would be after `applyLine(edit)`, without making the change; undefined if it does not apply. */
  afterLine(edit: WorkflowEdit): ReadonlyWorkflow | undefined {
    try {
      return withFollowingSettings(this.#onCanvas(edit))(this.document()).workflow;
    } catch {
      return undefined;
    }
  }

  /** Makes a change to the document as a whole (its title), wherever the canvas is. Throws like `apply`. */
  applyToDocument(edit: WorkflowEdit): void {
    if (this.readOnly()) return;
    const { past, present } = this.#history();
    const { workflow, label } = edit(present);
    if (workflow === present) return;
    // the steps that came with a shared workflow stay as they came: a change that would touch one is not made
    // (docs/sharing.md; the step says so itself, and offers nothing that would)
    if (!keepsImported(present, workflow)) return;
    assertValid(isWorkflow, workflow, 'workflow');
    this.lastChange = label;
    this.#history.set({
      past: [...past, { label, workflow: present }].slice(-LIMIT),
      present: deepFreeze(workflow),
      future: [],
    });
  }

  undo(): void {
    const { past, present, future } = this.#history();
    const entry = past.at(-1);
    if (!entry || this.readOnly()) return;
    this.lastChange = `Undo ${entry.label}`;
    this.#history.set({
      past: past.slice(0, -1),
      present: entry.workflow,
      future: [...future, { label: entry.label, workflow: present }],
    });
  }

  redo(): void {
    const { past, present, future } = this.#history();
    const entry = future.at(-1);
    if (!entry || this.readOnly()) return;
    this.lastChange = `Redo ${entry.label}`;
    this.#history.set({
      past: [...past, { label: entry.label, workflow: present }],
      present: entry.workflow,
      future: future.slice(0, -1),
    });
  }

  /** Replaces the document with another one (opening a file, starting anew). Not an edit: history starts over. */
  load(workflow: ReadonlyWorkflow): void {
    assertValid(isWorkflow, workflow, 'workflow');
    this.#history.set({ past: [], present: deepFreeze(workflow), future: [] });
    this.#entered.set(this.#confined());
    this.#viewed.set(undefined);
  }

  /**
   * Takes in what somebody else did to the document: `theirs` is what the document is for everyone now, and
   * `base` what it was when the changes here that nobody else has yet were begun (the last save from here, or
   * the last time this was called). The document becomes theirs with those changes made to it
   * (`workflow/rebase.ts`), and so does every step of undo and redo: undoing takes back what was done here,
   * and leaves what they did. Not an edit: nothing is added to the history. Returns `theirs` as the store
   * holds it; with no changes here, that is the document.
   */
  rebase(base: ReadonlyWorkflow, theirs: ReadonlyWorkflow): ReadonlyWorkflow {
    assertValid(isWorkflow, theirs, 'workflow');
    const onto = deepFreeze(theirs);
    const { past, present, future } = this.#history();
    const [now, ...others] = rebaseAll(base, onto, [present, ...[...past, ...future].map((entry) => entry.workflow)]);
    const entries = (list: readonly Entry[], from: number): Entry[] =>
      list.map((entry, index) => ({ label: entry.label, workflow: deepFreeze(others[from + index] ?? entry.workflow) }));
    this.#history.set({ past: entries(past, 0), present: deepFreeze(now ?? onto), future: entries(future, past.length) });
    return onto;
  }

  /**
   * Gives the document another title, now and at every step of undo and redo. Not an edit: the title is the
   * name of the workflow's file, which is renamed when this is called, and undoing something else must not
   * bring the old name back.
   */
  retitle(title: string): void {
    const retitled = (workflow: ReadonlyWorkflow): ReadonlyWorkflow =>
      workflow.title === title ? workflow : deepFreeze({ ...workflow, title });
    const entries = (list: readonly Entry[]): Entry[] => list.map((entry) => ({ label: entry.label, workflow: retitled(entry.workflow) }));
    const { past, present, future } = this.#history();
    if (present.title === title) return;
    this.lastChange = 'Rename';
    this.#history.set({ past: entries(past), present: retitled(present), future: entries(future) });
  }
}
