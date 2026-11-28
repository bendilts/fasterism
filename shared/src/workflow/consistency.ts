// Cross-reference checks on a workflow, and on the sub-workflow inside a composite step.
import type { CompositeParams, Graph, StepNode } from "./graph.ts";
import { MAX_FRAME_TITLE, MAX_SPAN, type Layout } from "./layout.ts";
import { takes } from "../tool/definition.ts";
import { toolById } from "../tool/registry.ts";
import { duplicates } from "../validator.ts";
import { isCompositeOnly, portsOf } from "./ports.ts";
import { promotedErrors } from "./promoted.ts";

/**
 * The rules about a graph and its layout that their shapes cannot express: every edge joins existing ports of
 * existing nodes, a single-file input gets one edge and never a set of files unless it is mappable (a fileset
 * input and a mappable one take any number of edges of either kind), the edges close no loop, column and row ids are
 * unique, cells sit in existing columns and rows, every node is in exactly one cell, the rows a node spans
 * are rows of the layout that no other node is in, and the frames are rectangles of the layout that share no
 * cell and cut no node in two. Returns one message per violation, each starting with `path`
 * (the name of the workflow).
 */
export function consistencyErrors({ graph, layout }: { graph: Graph; layout: Layout }, path: string): string[] {
  const errors: string[] = [];
  const nodes = new Map<string, StepNode>(Object.entries(graph.nodes));

  const edgeInto = new Map<string, string>();
  const feeds: (typeof graph.edges)[keyof typeof graph.edges][] = [];
  for (const [edgeId, edge] of Object.entries(graph.edges)) {
    const edgePath = `${path}.graph.edges.${edgeId}`;
    const from = nodes.get(edge.from.node);
    const source = from && portsOf(from, { graph, id: edge.from.node }).outputs.find((candidate) => candidate.id === edge.from.port);
    if (!from) {
      errors.push(`${edgePath}.from.node refers to a node that does not exist ("${edge.from.node}")`);
    } else if (!source) {
      errors.push(`${edgePath}.from.port is not an output port of ${edge.from.node} ("${edge.from.port}")`);
    }
    const to = nodes.get(edge.to.node);
    if (!to) {
      errors.push(`${edgePath}.to.node refers to a node that does not exist ("${edge.to.node}")`);
      continue;
    }
    const port = portsOf(to, { graph, id: edge.to.node }).inputs.find((candidate) => candidate.id === edge.to.port);
    if (!port) {
      errors.push(`${edgePath}.to.port is not an input port of ${edge.to.node} ("${edge.to.port}")`);
      continue;
    }
    if (source) feeds.push(edge);
    const key = `${edge.to.node} ${edge.to.port}`;
    const earlier = edgeInto.get(key);
    // (by the kinds of the ports themselves: a line that carries a set only because a step upstream is run over
    // one is a mistake said on the line, workflow/kinds.ts, and the workflow is a workflow all the same)
    if (source && !takes(port, source.kind)) {
      errors.push(`${edgePath} carries a set of files into a port that takes a single file (${edge.to.node} "${edge.to.port}")`);
    }
    if (earlier !== undefined && !takes(port, "fileset")) {
      errors.push(`${edgePath}.to is a port that takes a single file and already has ${earlier}`);
    }
    edgeInto.set(key, earlier ?? edgeId);
  }

  // No loops: a workflow runs from its sources to its ends. Steps are taken away as nothing (left) feeds them;
  // what cannot be taken away is on a loop, or behind one. (Of the edges that join ports that exist: the others
  // have their own errors.)
  const waiting = new Map<string, number>([...nodes.keys()].map((id) => [id, 0]));
  for (const edge of feeds) waiting.set(edge.to.node, (waiting.get(edge.to.node) ?? 0) + 1);
  const free = [...waiting].filter(([, count]) => count === 0).map(([id]) => id);
  for (let id = free.pop(); id !== undefined; id = free.pop()) {
    waiting.delete(id);
    for (const edge of feeds) {
      if (edge.from.node !== id) continue;
      const left = (waiting.get(edge.to.node) ?? 0) - 1;
      waiting.set(edge.to.node, left);
      if (left === 0) free.push(edge.to.node);
    }
  }
  if (waiting.size > 0) errors.push(`${path}.graph.edges close a loop (through ${[...waiting.keys()].map((id) => `"${id}"`).join(", ")})`);

  for (const axis of ["columns", "rows"] as const) {
    for (const id of duplicates(layout[axis])) {
      errors.push(`${path}.layout.${axis} lists "${id}" more than once`);
    }
  }

  // Object.entries gives keys back as plain strings, so membership is checked on strings.
  const columns = new Set<string>(layout.columns);
  const rows = new Set<string>(layout.rows);
  const placed = new Set<string>();
  for (const [column, cellsByRow] of Object.entries(layout.cells)) {
    if (!columns.has(column)) {
      errors.push(`${path}.layout.cells.${column} is not a column in layout.columns`);
    }
    for (const [row, nodeId] of Object.entries(cellsByRow)) {
      const cellPath = `${path}.layout.cells.${column}.${row}`;
      if (!rows.has(row)) {
        errors.push(`${cellPath} is not a row in layout.rows`);
      }
      if (!nodes.has(nodeId)) {
        errors.push(`${cellPath} refers to a node that does not exist ("${nodeId}")`);
      } else if (placed.has(nodeId)) {
        errors.push(`${cellPath} places node "${nodeId}", which is already placed elsewhere`);
      }
      placed.add(nodeId);
    }
  }
  for (const nodeId of nodes.keys()) {
    if (!placed.has(nodeId)) {
      errors.push(`${path}.graph.nodes.${nodeId} is not placed in any layout cell`);
    }
  }

  // The rows a step spans, from its cell down: rows there are, and no cell of them is another step's.
  const spans = new Map<string, number>(Object.entries(layout.spans ?? {}));
  for (const [nodeId, span] of spans) {
    const spanPath = `${path}.layout.spans.${nodeId}`;
    if (!placed.has(nodeId)) errors.push(`${spanPath} is the span of a node that is in no layout cell`);
    if (!Number.isInteger(span) || span < 1 || span > MAX_SPAN)
      errors.push(`${spanPath} is not a number of rows from 1 to ${MAX_SPAN} (got ${span})`);
  }
  const cells = new Map<string, Record<string, string>>(Object.entries(layout.cells));
  for (const column of layout.columns) {
    let above: { node: string; end: number } | undefined;
    layout.rows.forEach((row, index) => {
      const inColumn = cells.get(column);
      const nodeId = inColumn && Object.hasOwn(inColumn, row) ? inColumn[row] : undefined;
      if (nodeId === undefined) return;
      const cellPath = `${path}.layout.cells.${column}.${row}`;
      if (above && index < above.end) errors.push(`${cellPath} is covered by node "${above.node}", which spans the rows down to it`);
      const span = spans.get(nodeId) ?? 1;
      const end = index + (Number.isInteger(span) && span >= 1 ? span : 1);
      if (end > layout.rows.length)
        errors.push(
          `${cellPath} places node "${nodeId}", which spans ${span} rows where the layout has ${layout.rows.length - index} left`,
        );
      if (!above || end > above.end) above = { node: nodeId, end };
    });
  }

  // The frames: rectangles of columns and rows there are, that share no cell, and no step half in one.
  const frames = Object.entries(layout.frames ?? {});
  const boxes: { id: string; left: number; right: number; top: number; bottom: number }[] = [];
  for (const [id, frame] of frames) {
    const framePath = `${path}.layout.frames.${id}`;
    const left = layout.columns.indexOf(frame.columns.first);
    const right = layout.columns.indexOf(frame.columns.last);
    const top = layout.rows.indexOf(frame.rows.first);
    const bottom = layout.rows.indexOf(frame.rows.last);
    if (frame.title.length > MAX_FRAME_TITLE) errors.push(`${framePath}.title is longer than ${MAX_FRAME_TITLE} characters`);
    if (left < 0) errors.push(`${framePath}.columns.first is not a column in layout.columns ("${frame.columns.first}")`);
    if (right < 0) errors.push(`${framePath}.columns.last is not a column in layout.columns ("${frame.columns.last}")`);
    if (top < 0) errors.push(`${framePath}.rows.first is not a row in layout.rows ("${frame.rows.first}")`);
    if (bottom < 0) errors.push(`${framePath}.rows.last is not a row in layout.rows ("${frame.rows.last}")`);
    if (left < 0 || right < 0 || top < 0 || bottom < 0) continue;
    if (right < left) errors.push(`${framePath}.columns ends before it starts`);
    if (bottom < top) errors.push(`${framePath}.rows ends before it starts`);
    if (right < left || bottom < top) continue;
    for (const other of boxes) {
      if (left <= other.right && other.left <= right && top <= other.bottom && other.top <= bottom)
        errors.push(`${framePath} shares cells with the frame "${other.id}"`);
    }
    boxes.push({ id, left, right, top, bottom });
  }
  if (boxes.length > 0) {
    layout.columns.forEach((column, columnIndex) => {
      const inColumn = cells.get(column);
      if (!inColumn) return;
      layout.rows.forEach((row, rowIndex) => {
        const nodeId = Object.hasOwn(inColumn, row) ? inColumn[row] : undefined;
        if (nodeId === undefined) return;
        const span = spans.get(nodeId) ?? 1;
        const end = rowIndex + (Number.isInteger(span) && span >= 1 ? span : 1) - 1;
        for (const box of boxes) {
          if (columnIndex < box.left || columnIndex > box.right) continue;
          const inside = rowIndex >= box.top && end <= box.bottom;
          const outside = end < box.top || rowIndex > box.bottom;
          if (!inside && !outside)
            errors.push(`${path}.layout.frames.${box.id} cuts node "${nodeId}" in two: a step is in a frame with all the rows it spans`);
        }
      });
    });
  }

  return errors;
}

/** A whole workflow document: consistent, and without Input, Output or display steps, which only mean something inside a composite. */
export function workflowErrors(workflow: { graph: Graph; layout: Layout }, path: string): string[] {
  const errors = consistencyErrors(workflow, path);
  for (const [id, node] of Object.entries(workflow.graph.nodes)) {
    if (!isCompositeOnly(node)) continue;
    const name = toolById(node.tool).name;
    errors.push(`${path}.graph.nodes.${id} is ${/^[AEIOU]/.test(name) ? "an" : "a"} ${name} step, which belongs inside a composite`);
  }
  return errors;
}

/**
 * The rules for the inside of a composite step: its sub-workflow is consistent like any workflow, and its
 * promoted settings are settings of interior steps (promoted.ts).
 */
export function compositeErrors(params: CompositeParams, path: string): string[] {
  return [...consistencyErrors(params, path), ...promotedErrors(params, path)];
}
