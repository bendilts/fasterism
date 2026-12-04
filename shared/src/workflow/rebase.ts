// Rebasing: what several editors of one workflow are kept together by.
//
// Whoever edits a workflow holds three documents: `base`, the last revision they and the server agreed on;
// `mine`, the base with their own changes that the server does not have yet; and, once somebody else has saved,
// `theirs`, the revision the server has now. Rebasing makes of the three the document that `mine` would have
// been had its changes been made to `theirs`: everything they did, with everything I did on top. Where both
// changed the very same thing (one setting of one step, where one step sits), mine is what stays.
//
// It is a merge of workflows and not of JSON, because a workflow has rules a merge of JSON knows nothing of:
//  - Ids are counted up (`node_7`), so two editors that each add a step both call theirs `node_7`. Mine gets
//    another id, in the document and in every line and cell that names it; the same for lines.
//  - A step sits in exactly one cell and a cell holds one step. Where a step is goes by the step, not by the
//    cell: it is where I moved it, or else where they have it. If that cell is taken by now, mine goes to the
//    next free cell below it. How many rows it spans is mine if I resized it, or else theirs, and the cells it
//    covers must be free like its own.
//  - Columns and rows are ordered lists. Theirs is the order; what I added goes in after what it followed in
//    mine, and what I took out goes unless something sits in it now.
//  - A frame is mine if I changed it (or theirs), and gone if either of us removed it; one I added gets another
//    id where they added one under the same. A frame of mine that no longer fits (it would share cells with one
//    of theirs, or cut a step where it is now) is left out.
//  - A step either of us deleted is gone, with its lines.
//  - A composite step both of us changed is merged the same way inside.
// What comes out is checked like any workflow. If the lines do not hold together (both of us connected the one
// input, or closed a loop between us), mine are taken back out one by one until they do; if nothing helps, the
// part in question is theirs as it is. So the result is always a workflow, and never less than what they saved.
import { sameJson } from "../delta.ts";
import { COMPOSITE } from "../tool/custom.ts";
import type { DeepReadonly } from "../tool/field.ts";
import { compositeErrors, consistencyErrors } from "./consistency.ts";
import { freshId } from "./edit.ts";
import { isStepNode, type CompositeParams, type Edge, type Graph, type PromotedField, type ReadonlyStepNode } from "./graph.ts";
import type { Layout } from "./layout.ts";
import { isWorkflow, type ReadonlyWorkflow } from "./workflow.ts";

type Step = ReadonlyStepNode;
type Line = DeepReadonly<Edge>;
type Cells = Readonly<Record<string, Readonly<Record<string, string>>>>;

/** A workflow, or the inside of a composite step: ids here are plain strings, since they are compared across documents. */
interface Level {
  readonly graph: { readonly nodes: Readonly<Record<string, Step>>; readonly edges: Readonly<Record<string, Line>> };
  readonly layout: {
    readonly columns: readonly string[];
    readonly rows: readonly string[];
    readonly cells: Cells;
    readonly spans?: Readonly<Record<string, number>>;
    readonly frames?: Readonly<Record<string, FrameOf>>;
  };
}

/** A frame as a level has it: its title and colour, and the columns and rows it goes from and to. */
interface FrameOf {
  readonly title: string;
  readonly colour: string;
  readonly columns: { readonly first: string; readonly last: string };
  readonly rows: { readonly first: string; readonly last: string };
}

/** The other ids that steps and lines of mine get, where theirs took the same ones. */
interface Renames {
  readonly nodes: ReadonlyMap<string, string>;
  readonly edges: ReadonlyMap<string, string>;
}

interface Position {
  readonly column: string;
  readonly row: string;
}

function own<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** The inside of the composites `path` names, outermost first; undefined if one of them is not there, or no composite. */
function levelAt(workflow: Level, path: readonly string[]): Level | undefined {
  let level: Level = workflow;
  for (const id of path) {
    const step = own(level.graph.nodes, id);
    if (step?.tool !== COMPOSITE.id) return undefined;
    level = step.params;
  }
  return level;
}

function positions(cells: Cells): Map<string, Position> {
  const found = new Map<string, Position>();
  for (const [column, rows] of Object.entries(cells)) {
    for (const [row, id] of Object.entries(rows)) found.set(id, { column, row });
  }
  return found;
}

/** Mine if I changed it, or else theirs. */
function chosen<T>(base: T, mine: T, theirs: T): T {
  return sameJson(mine, base) ? theirs : mine;
}

/** Settings merged one by one: each is mine if I changed it (or took it out), or else theirs. */
function mergedRecord(
  base: Readonly<Record<string, unknown>>,
  mine: Readonly<Record<string, unknown>>,
  theirs: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
    const value = chosen(own(base, key), own(mine, key), own(theirs, key));
    if (value !== undefined) merged[key] = value;
  }
  return merged;
}

/**
 * One list of column or row ids of the three. The order is theirs (mine if they left the list alone). What the
 * other list has besides goes in after what it follows there, if it is new or `used`; and what was taken out
 * of the other list goes here too, unless it is `used` (something sits in it).
 */
function mergedList(base: readonly string[], mine: readonly string[], theirs: readonly string[], used: ReadonlySet<string>): string[] {
  const [order, other] = sameJson(theirs, base) ? [mine, theirs] : [theirs, mine];
  const old = new Set(base);
  const others = new Set(other);
  const merged = order.filter((id) => !old.has(id) || others.has(id) || used.has(id));
  other.forEach((id, index) => {
    if (merged.includes(id) || (old.has(id) && !used.has(id))) return;
    let after = -1;
    for (let earlier = index - 1; earlier >= 0 && after < 0; earlier--) after = merged.indexOf(other[earlier] ?? "");
    merged.splice(after + 1, 0, id);
  });
  return merged;
}

function renamedLevel(level: Level, { nodes, edges }: Renames): Level {
  if (nodes.size === 0 && edges.size === 0) return level;
  const node = (id: string): string => nodes.get(id) ?? id;
  return {
    graph: {
      nodes: Object.fromEntries(Object.entries(level.graph.nodes).map(([id, step]) => [node(id), step])),
      edges: Object.fromEntries(
        Object.entries(level.graph.edges).map(([id, line]): [string, Line] => [
          edges.get(id) ?? id,
          // sound: an id is only ever replaced by another id of its kind
          { from: { ...line.from, node: node(line.from.node) }, to: { ...line.to, node: node(line.to.node) } } as Line,
        ]),
      ),
    },
    layout: {
      ...level.layout,
      ...(level.layout.spans
        ? { spans: Object.fromEntries(Object.entries(level.layout.spans).map(([id, span]) => [node(id), span])) }
        : {}),
      cells: Object.fromEntries(
        Object.entries(level.layout.cells).map(([column, rows]) => [
          column,
          Object.fromEntries(Object.entries(rows).map(([row, id]) => [row, node(id)])),
        ]),
      ),
    },
  };
}

const NO_RENAMES: Renames = { nodes: new Map(), edges: new Map() };

class Rebase {
  readonly #base: ReadonlyWorkflow;
  readonly #theirs: ReadonlyWorkflow;
  readonly #mine: readonly ReadonlyWorkflow[];
  readonly #renames = new Map<string, Renames>();

  constructor(base: ReadonlyWorkflow, theirs: ReadonlyWorkflow, mine: readonly ReadonlyWorkflow[]) {
    this.#base = base;
    this.#theirs = theirs;
    this.#mine = mine;
  }

  /**
   * The ids to give steps and lines of mine at one place in the document: for every id that is new in theirs
   * and new in one of mine too, one that none of the documents has there. Decided once for all of mine, so a
   * step is called the same in each of them.
   */
  #renamesAt(path: readonly string[]): Renames {
    const key = path.join("/");
    const known = this.#renames.get(key);
    if (known) return known;
    const base = levelAt(this.#base, path);
    const theirs = levelAt(this.#theirs, path);
    const mine = this.#mine.flatMap((workflow) => levelAt(workflow, path) ?? []);
    let renames = NO_RENAMES;
    if (base && theirs) {
      const plan = (pick: (level: Level) => Readonly<Record<string, unknown>>, prefix: string): Map<string, string> => {
        const taken = new Set([base, theirs, ...mine].flatMap((level) => Object.keys(pick(level))));
        const planned = new Map<string, string>();
        for (const id of Object.keys(pick(theirs))) {
          if (Object.hasOwn(pick(base), id) || !mine.some((level) => Object.hasOwn(pick(level), id))) continue;
          const fresh = freshId(prefix, taken);
          taken.add(fresh);
          planned.set(id, fresh);
        }
        return planned;
      };
      renames = { nodes: plan((level) => level.graph.nodes, "node_"), edges: plan((level) => level.graph.edges, "edge_") };
    }
    this.#renames.set(key, renames);
    return renames;
  }

  workflow(mine: ReadonlyWorkflow): ReadonlyWorkflow {
    const base = this.#base;
    const theirs = this.#theirs;
    if (sameJson(mine.graph, base.graph) && sameJson(mine.layout, base.layout)) return theirs;
    const level = sameJson(theirs.graph, base.graph) && sameJson(theirs.layout, base.layout) ? mine : this.#level(base, mine, theirs, []);
    // (the title is the name of the file, which is the server's to say)
    const merged: unknown = { ...theirs, graph: level.graph, layout: level.layout };
    return isWorkflow(merged) ? merged : theirs;
  }

  #level(base: Level, unrenamed: Level, theirs: Level, path: readonly string[]): Level {
    const mine = renamedLevel(unrenamed, this.#renamesAt(path));

    const nodes: Record<string, Step> = {};
    for (const [id, step] of Object.entries(theirs.graph.nodes)) {
      const before = own(base.graph.nodes, id);
      const here = own(mine.graph.nodes, id);
      if (!before) nodes[id] = step;
      else if (here) nodes[id] = this.#step(before, here, step, [...path, id]);
    }
    for (const [id, step] of Object.entries(mine.graph.nodes)) {
      if (!Object.hasOwn(base.graph.nodes, id)) nodes[id] = step;
    }

    const joins = (line: Line): boolean => Object.hasOwn(nodes, line.from.node) && Object.hasOwn(nodes, line.to.node);
    /** The lines as they are without what I did to them, and the ones I added or changed. */
    const settled: Record<string, Line> = {};
    const added: [string, Line][] = [];
    for (const [id, line] of Object.entries(theirs.graph.edges)) {
      const before = own(base.graph.edges, id);
      const here = own(mine.graph.edges, id);
      if (before && !here) continue;
      if (joins(line)) settled[id] = line;
      if (before && here && !sameJson(here, before) && joins(here)) added.push([id, here]);
    }
    for (const [id, line] of Object.entries(mine.graph.edges)) {
      if (!Object.hasOwn(base.graph.edges, id) && joins(line)) added.push([id, line]);
    }

    const layout = this.#layout(base, mine, theirs, Object.keys(nodes));
    // sound: every id is one that a valid document had in that place, or one made by freshId with its prefix
    const errors = (edges: Record<string, Line>): number =>
      consistencyErrors({ graph: { nodes, edges }, layout } as { graph: Graph; layout: Layout }, "workflow").length;
    let edges = { ...settled, ...Object.fromEntries(added) };
    if (errors(edges) === 0) return { graph: { nodes, edges }, layout };
    if (errors(settled) > 0) return theirs;
    edges = settled;
    for (const [id, line] of added) {
      const tried = { ...edges, [id]: line };
      if (errors(tried) === 0) edges = tried;
    }
    return { graph: { nodes, edges }, layout };
  }

  #step(base: Step, mine: Step, theirs: Step, path: readonly string[]): Step {
    if (sameJson(mine, base)) return theirs;
    if (sameJson(theirs, base)) return mine;
    const label = chosen(base.label, mine.label, theirs.label);
    const named = label === undefined ? {} : { label };
    if (base.tool === COMPOSITE.id && mine.tool === COMPOSITE.id && theirs.tool === COMPOSITE.id) {
      const inside = this.#level(base.params, mine.params, theirs.params, path);
      const renamed = this.#renamesAt(path).nodes;
      const minePromoted = mine.params.promoted.map((promoted) => ({
        ...promoted,
        targets: promoted.targets.map((target) => ({ ...target, node: renamed.get(target.node) ?? target.node })),
      }));
      const candidates: readonly DeepReadonly<PromotedField[]>[] = sameJson(mine.params.promoted, base.params.promoted)
        ? [theirs.params.promoted, []]
        : [minePromoted as DeepReadonly<PromotedField[]>, theirs.params.promoted, []];
      for (const promoted of candidates) {
        const params = { graph: inside.graph, layout: inside.layout, promoted };
        // sound: as for a level; and the promoted settings are checked right here
        if (compositeErrors(params as CompositeParams, "composite").length === 0) {
          return { tool: COMPOSITE.id, params, ...named } as Step;
        }
      }
      return theirs;
    }
    if (mine.tool !== base.tool || theirs.tool !== base.tool) return mine;
    // (what a step of a shared workflow carries of its run is nobody's to change: imported.ts)
    const imported = theirs.tool !== COMPOSITE.id && theirs.imported !== undefined ? { imported: theirs.imported } : {};
    const merged: unknown = { tool: mine.tool, params: mergedRecord(base.params, mine.params, theirs.params), ...named, ...imported };
    return isStepNode(merged) ? merged : mine;
  }

  #layout(base: Level, mine: Level, theirs: Level, nodes: readonly string[]): Level["layout"] {
    const was = positions(base.layout.cells);
    const here = positions(mine.layout.cells);
    const there = positions(theirs.layout.cells);
    /** Where each step is to go, theirs first: those are where they are, and mine go around them. */
    const settled: [string, Position][] = [];
    const moved: [string, Position][] = [];
    for (const id of nodes) {
      const before = was.get(id);
      const mineAt = here.get(id);
      const theirsAt = there.get(id);
      const mineMoved = mineAt !== undefined && (before === undefined || mineAt.column !== before.column || mineAt.row !== before.row);
      if (theirsAt && !mineMoved) settled.push([id, theirsAt]);
      else if (mineAt) moved.push([id, mineAt]);
      else if (theirsAt) settled.push([id, theirsAt]);
    }
    const wanted = [...settled, ...moved];
    // The frames: theirs as they have them or as I changed them, then the ones I added.
    const [baseFrames, mineFrames, theirFrames] = [base.layout.frames ?? {}, mine.layout.frames ?? {}, theirs.layout.frames ?? {}];
    const framed: { id: string; frame: FrameOf; mine: boolean }[] = [];
    for (const [id, frame] of Object.entries(theirFrames)) {
      const before = own(baseFrames, id);
      const here = own(mineFrames, id);
      if (before && !here) continue;
      const changed = before !== undefined && here !== undefined && !sameJson(here, before);
      framed.push({ id, frame: changed ? here : frame, mine: changed });
    }
    for (const [id, frame] of Object.entries(mineFrames)) {
      if (Object.hasOwn(baseFrames, id)) continue;
      const taken = [...Object.keys(theirFrames), ...Object.keys(mineFrames), ...framed.map((other) => other.id)];
      framed.push({ id: Object.hasOwn(theirFrames, id) ? freshId("frame_", taken) : id, frame, mine: true });
    }
    const anchors = (pick: (frame: FrameOf) => { first: string; last: string }): string[] =>
      framed.flatMap(({ frame }) => [pick(frame).first, pick(frame).last]);
    const columns = mergedList(
      base.layout.columns,
      mine.layout.columns,
      theirs.layout.columns,
      new Set([...wanted.map(([, at]) => at.column), ...anchors((frame) => frame.columns)]),
    );
    const rows = mergedList(
      base.layout.rows,
      mine.layout.rows,
      theirs.layout.rows,
      new Set([...wanted.map(([, at]) => at.row), ...anchors((frame) => frame.rows)]),
    );
    const cells: Record<string, Record<string, string>> = {};
    const spans: Record<string, number> = {};
    /** By column: the rows (by their place in `rows`) that a step is in. */
    const taken = new Map<string, Set<number>>();
    for (const [id, at] of wanted) {
      const span = Math.max(
        1,
        chosen(own(base.layout.spans ?? {}, id), own(mine.layout.spans ?? {}, id), own(theirs.layout.spans ?? {}, id)) ?? 1,
      );
      const column = (cells[at.column] ??= {});
      const inColumn = taken.get(at.column) ?? new Set<number>();
      taken.set(at.column, inColumn);
      // taken, or a cell under it that it is to cover: the next place below where all of them are free
      let index = Math.max(0, rows.indexOf(at.row));
      const free = (from: number): boolean =>
        Array.from({ length: span }, (_, covered) => from + covered).every((row) => !inColumn.has(row));
      while (!free(index)) index++;
      while (rows.length < index + span) rows.push(freshId("row_", rows));
      for (let covered = index; covered < index + span; covered++) inColumn.add(covered);
      column[rows[index] ?? at.row] = id;
      if (span > 1) spans[id] = span;
    }
    const laid = { columns, rows, cells, ...(Object.keys(spans).length > 0 ? { spans } : {}) };
    // Theirs stay, whatever they are (a level they do not fit is theirs as it is: `#level`); one of mine
    // stays if the layout with it is still one.
    const frames: Record<string, FrameOf> = {};
    // sound: every id is one that a valid document had in that place, or one made by freshId with its prefix
    const fits = (kept: Record<string, FrameOf>): boolean => {
      const level = { graph: { nodes: {}, edges: {} }, layout: { ...laid, frames: kept } } as unknown as { graph: Graph; layout: Layout };
      return !consistencyErrors(level, "workflow").some((error) => error.includes(".layout.frames."));
    };
    for (const { id, frame, mine: isMine } of framed) {
      if (!isMine) frames[id] = frame;
    }
    for (const { id, frame, mine: isMine } of framed) {
      if (isMine && fits({ ...frames, [id]: frame })) frames[id] = frame;
    }
    return { ...laid, ...(Object.keys(frames).length > 0 ? { frames } : {}) };
  }
}

/**
 * Each of `mine` as it would be had its changes to `base` been made to `theirs` instead (see the top of this
 * file). Several at once, for an editor's undo history: every document of it is another "mine", and a step
 * that has to be given another id gets the same one in all of them. One that has no changes is `theirs` itself.
 */
export function rebaseAll(base: ReadonlyWorkflow, theirs: ReadonlyWorkflow, mine: readonly ReadonlyWorkflow[]): ReadonlyWorkflow[] {
  const rebase = new Rebase(base, theirs, mine);
  return mine.map((workflow) => rebase.workflow(workflow));
}

/** `mine` as it would be had its changes to `base` been made to `theirs` instead. */
export function rebase(base: ReadonlyWorkflow, mine: ReadonlyWorkflow, theirs: ReadonlyWorkflow): ReadonlyWorkflow {
  return new Rebase(base, theirs, [mine]).workflow(mine);
}
