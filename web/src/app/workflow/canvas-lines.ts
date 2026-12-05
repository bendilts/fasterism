import { afterRenderEffect, computed, inject, Injectable, signal } from '@angular/core';
import { isEdgeId, type EdgeId, type NodeId } from '@fasterism/shared/workflow/ids';
import { StepStatuses } from '../execution/step-statuses';
import { Canvas } from './canvas';
import { CanvasMotion } from './canvas-motion';
import { CanvasView } from './canvas-view';
import type { DrawnLine, LineLabel } from './lines';
import type { LinkHandles, LinkPreview } from './link-overlay';
import { Linking } from './linking';
import { entry } from './lookup';
import { forks, gutter, labelSpots, pathOf, resolve, type Geometry, type LabelSpot, type Point } from './routing/draw';
import { portKey, type Routing } from './routing/route';
import { Selection } from './selection';
import { sameEntries, sameMembers } from './stable';
import { ROW_HEIGHT, ROW_PADDING } from '@fasterism/shared/workflow/span';
import { WorkflowStore } from './workflow-store';

/** The space a cell leaves around its step, in pixels: half of the gap between two steps. More where many lines pass. */
const PAD_X = 24;
const PAD_Y = ROW_PADDING;

function sameGeometry(a: Geometry | undefined, b: Geometry | undefined): boolean {
  const flat = (g: Geometry | undefined) => g && JSON.stringify([g.vertical, g.horizontal, [...g.ports]]);
  return flat(a) === flat(b);
}

/** The room above the steps of a frame's first row, in pixels, for the frame's title: the row is that much taller. */
export const FRAME_HEAD = 40;
/** How tall a frame's title is, in pixels, and how far above the steps of its row it ends. */
export const FRAME_TITLE = 28;
export const FRAME_TITLE_GAP = 8;
/**
 * The room between a frame's edge and the steps in it on its other three sides, in pixels, beyond the usual gap
 * around a step: its last row is that much taller, and its first and last column that much wider.
 */
export const FRAME_PAD = 16;

/** The rows and columns that are the first or the last of a frame: where the cells have the room a frame's edge takes. */
export interface FrameEdges {
  readonly heads: ReadonlySet<number>;
  readonly feet: ReadonlySet<number>;
  readonly lefts: ReadonlySet<number>;
  readonly rights: ReadonlySet<number>;
}
const NONE: ReadonlySet<number> = new Set();
export const NO_FRAME_EDGES: FrameEdges = { heads: NONE, feet: NONE, lefts: NONE, rights: NONE };

/** The room above the steps of a row for the lines that pass there, in pixels: where a frame's title is, if the row is the first of one. */
export function rowGutter({ horizontal }: Routing, row: number): number {
  return gutter(horizontal[row] ?? 0, PAD_Y, row === 0);
}

/**
 * The padding of the cell of a step that spans `span` rows: the usual gap, or as much as the lines that pass on
 * that side need, and the room a frame's edge takes (`edges`) where its row or column is the first or the last
 * of a frame: for the title above, and between the edge and the steps on the other sides. Every step of such a
 * row or column has it, in a frame or not, so that they stay in line.
 */
export function cellPadding(
  { vertical, horizontal }: Routing,
  column: number,
  row: number,
  span = 1,
  edges: FrameEdges = NO_FRAME_EDGES,
): string {
  const sides = [
    gutter(horizontal[row] ?? 0, PAD_Y, row === 0) + (edges.heads.has(row) ? FRAME_HEAD : 0),
    gutter(vertical[column + 1] ?? 0, PAD_X, false) + (edges.rights.has(column) ? FRAME_PAD : 0),
    gutter(horizontal[row + span] ?? 0, PAD_Y, false) + (edges.feet.has(row + span - 1) ? FRAME_PAD : 0),
    gutter(vertical[column] ?? 0, PAD_X, column === 0) + (edges.lefts.has(column) ? FRAME_PAD : 0),
  ];
  return sides.map((side) => `${side}px`).join(' ');
}

/**
 * The height of each of the first `count` rows of the grid, in pixels: every row the same (ROW_HEIGHT), and
 * more only by what the lines that pass above and below it need beyond the usual gap, and by the room for a
 * frame's title where the row is the first of a frame, and for its lower edge where it is the last (`edges`). So a step that spans a number of rows is
 * never less tall than that number says, however many lines pass.
 */
export function rowHeights({ horizontal }: Routing, count: number, edges: FrameEdges = NO_FRAME_EDGES): number[] {
  return Array.from(
    { length: count },
    (_, row) =>
      ROW_HEIGHT +
      gutter(horizontal[row] ?? 0, PAD_Y, row === 0) -
      PAD_Y +
      gutter(horizontal[row + 1] ?? 0, PAD_Y, false) -
      PAD_Y +
      (edges.heads.has(row) ? FRAME_HEAD : 0) +
      (edges.feet.has(row) ? FRAME_PAD : 0),
  );
}

/**
 * The lines of the canvas as they are drawn: where they run is the router's business (`Canvas.routing`), where
 * that is on the page is measured here, after every render that may have moved a step or a port, and from the
 * two come the paths, the dots where lines fork, what is written on a line, the handles of the selected line
 * and the line that is being dragged.
 *
 * It belongs to one editor, whose grid (`CanvasView`) is what is measured.
 */
@Injectable()
export class CanvasLines {
  private readonly store = inject(WorkflowStore);
  private readonly canvas = inject(Canvas);
  private readonly view = inject(CanvasView);
  private readonly linking = inject(Linking);
  private readonly selection = inject(Selection);
  private readonly statuses = inject(StepStatuses);
  /** What moves the steps to where an edit put them (docs/editor.md, "Motion"); not there where the lines are drawn without an editor. */
  private readonly motion = inject(CanvasMotion, { optional: true });

  /** Where the channels and the ports are on the page, measured after every render that may have moved them. */
  private readonly geometry = signal<Geometry | undefined>(undefined, { equal: sameGeometry });

  /** The height of every row of the grid that is drawn, in pixels (`rowHeights`): the layout's rows, and those beyond them as far as the window reaches. */
  /** The rows and columns that are the first or the last of a frame: the ones with the room a frame's edge takes. */
  readonly frameEdges = computed(
    (): FrameEdges => {
      const frames = [...this.canvas.frames().values()];
      return {
        heads: new Set(frames.map((frame) => frame.top)),
        feet: new Set(frames.map((frame) => frame.bottom)),
        lefts: new Set(frames.map((frame) => frame.left)),
        rights: new Set(frames.map((frame) => frame.right)),
      };
    },
    {
      equal: (a, b) =>
        sameMembers(a.heads, b.heads) && sameMembers(a.feet, b.feet) && sameMembers(a.lefts, b.lefts) && sameMembers(a.rights, b.rights),
    },
  );

  readonly rowHeights = computed(
    () =>
      rowHeights(
        this.canvas.routing(),
        // (the workflow's rows alone where the canvas is no more than the workflow: CanvasView.bare)
        this.view.bare()
          ? Math.max(1, this.canvas.layout().rows.length)
          : Math.max(this.canvas.layout().rows.length + 1, this.view.reach().rows),
        this.frameEdges(),
      ),
    { equal: (a, b) => a.length === b.length && a.every((height, row) => height === b[row]) },
  );

  /**
   * How tall a step is that spans `span` rows from `row`, in pixels: its rows as they are now, which are taller
   * where many lines pass or a frame begins or ends, less the padding of its cell above and below (`cellPadding`).
   */
  stepHeight(row: number, span: number): number {
    const heights = this.rowHeights();
    const { horizontal } = this.canvas.routing();
    const edges = this.frameEdges();
    let rows = 0;
    for (let at = row; at < row + span; at++) rows += heights[at] ?? ROW_HEIGHT;
    const above = gutter(horizontal[row] ?? 0, PAD_Y, row === 0) + (edges.heads.has(row) ? FRAME_HEAD : 0);
    const below = gutter(horizontal[row + span] ?? 0, PAD_Y, false) + (edges.feet.has(row + span - 1) ? FRAME_PAD : 0);
    return rows - above - below;
  }

  /**
   * The line between two rows that is nearest to `y` (in the grid's own pixels), as the number of the row under
   * it: where the bottom of a step that is being resized would go.
   */
  rowBoundary(y: number): number {
    let top = 0;
    let row = 0;
    for (const height of this.rowHeights()) {
      if (y < top + height / 2) return row;
      top += height;
      row++;
    }
    return row + Math.round((y - top) / ROW_HEIGHT);
  }

  /** The row that a height in the grid's own pixels is in. */
  rowAt(y: number): number {
    let top = 0;
    let row = 0;
    for (const height of this.rowHeights()) {
      if (y < top + height) return row;
      top += height;
      row++;
    }
    return row + Math.floor((y - top) / ROW_HEIGHT);
  }

  /** The lines as corners and paths, and the dots where the lines from one output fork: what follows from the routes and the measurements alone. */
  private readonly traced = computed(() => {
    const routing = this.canvas.routing();
    const geometry = this.geometry();
    const paths: { readonly id: EdgeId; readonly d: string }[] = [];
    const points = new Map<EdgeId, readonly Point[]>();
    const nets = new Map<string, Point[][]>();
    for (const [id, vertices] of geometry ? routing.routes : []) {
      const corners = geometry && resolve(vertices, routing, geometry);
      const start = vertices[0]?.x;
      if (!corners || !start || !('port' in start) || !isEdgeId(id)) continue;
      paths.push({ id, d: pathOf(corners) });
      points.set(id, corners);
      nets.set(start.port, [...(nets.get(start.port) ?? []), corners]);
    }
    const spots = new Map<string, LabelSpot[]>();
    for (const [port, net] of nets) spots.set(port, labelSpots(net));
    return { paths, points, dots: [...nets.values()].flatMap((net) => forks(net)), spots };
  });

  /** What is wrong with each line that brings a step a set where it takes one file, or the kind of image its tool is not made for, by line. */
  private readonly mistakes = computed(
    (): ReadonlyMap<EdgeId, string> => {
      // (a line that carries a set into an input that takes one file, as the workflow is: shared/src/workflow/kinds.ts)
      const mistakes = new Map<EdgeId, string>(this.canvas.misfits());
      for (const [id, edge] of Object.entries(this.canvas.edges())) {
        const mistake = this.statuses.mistakeOn(this.store.pathTo(edge.to.node), edge.to.port);
        if (mistake !== undefined && isEdgeId(id) && !mistakes.has(id)) mistakes.set(id, mistake);
      }
      return mistakes;
    },
    { equal: sameEntries },
  );

  /** The warning on each line that brings a step the kind of image its tool is not meant for by convention, by line. */
  private readonly warnings = computed(
    (): ReadonlyMap<EdgeId, string> => {
      const warnings = new Map<EdgeId, string>();
      for (const [id, edge] of Object.entries(this.canvas.edges())) {
        const warning = this.statuses.warningOn(this.store.pathTo(edge.to.node), edge.to.port);
        if (warning !== undefined && isEdgeId(id)) warnings.set(id, warning);
      }
      return warnings;
    },
    { equal: sameEntries },
  );

  /**
   * How many files were sent along the lines from each output of the canvas that gives a set of files, by port
   * key: what it gave when it was last generated as it is now. No entry for an output that gives one file, and
   * for one that has not been generated as it is now.
   */
  private readonly sent = computed(
    (): ReadonlyMap<string, number> => {
      const sent = new Map<string, number>();
      const ports = this.canvas.ports();
      const asked = new Set<string>();
      for (const { from } of Object.values(this.canvas.edges())) {
        const key = portKey(from.node, from.port);
        if (asked.has(key)) continue;
        asked.add(key);
        if (ports.get(from.node)?.outputs.find((output) => output.id === from.port)?.kind !== 'fileset') continue;
        const files = this.statuses.sent(this.store.pathTo(from.node), from.port);
        if (files !== undefined) sent.set(key, files);
      }
      return sent;
    },
    { equal: sameEntries },
  );

  /** What each line is called where it is not seen: the two ports it joins. */
  private readonly names = computed((): ReadonlyMap<string, string> => {
    const names = new Map<string, string>();
    for (const [id, edge] of Object.entries(this.canvas.edges())) {
      names.set(id, `Line from ${this.canvas.portName(edge.from)} to ${this.canvas.portName(edge.to)}`);
    }
    return names;
  });

  /**
   * The lines as SVG paths, a dot wherever the lines from one output fork, and on the lines from an output that
   * gives a set of files the number of files that was sent along them (see `sent`).
   */
  readonly lines = computed(() => {
    const { paths, dots, spots } = this.traced();
    const mistakes = this.mistakes();
    const warnings = this.warnings();
    const names = this.names();
    const drawn: DrawnLine[] = paths.map((path) => {
      const mistake = mistakes.get(path.id);
      const warning = warnings.get(path.id);
      return {
        ...path,
        label: names.get(path.id) ?? 'Line',
        ...(mistake === undefined ? {} : { mistake }),
        ...(warning === undefined || mistake !== undefined ? {} : { warning }),
      };
    });
    const labels: LineLabel[] = [];
    for (const [port, files] of this.sent()) labels.push(...(spots.get(port) ?? []).map((spot) => ({ ...spot, files })));
    return { paths: drawn, dots, labels };
  });

  /** The corners of every line that is drawn, by line, in the grid's own pixels. */
  readonly points = computed(() => this.traced().points);

  /**
   * When one line is all that is selected: its two ends, each a handle that can be dragged to another port
   * (CanvasPointer.reconnect). Not while a line is being dragged.
   */
  readonly handles = computed((): LinkHandles | undefined => {
    const edges = this.selection.edges();
    if (edges.size !== 1 || this.selection.nodes().size > 0 || this.linking.drag()?.dragging) return undefined;
    const [id] = edges;
    const edge = entry(this.canvas.edges(), id);
    const ports = this.geometry()?.ports;
    const from = edge && ports?.get(portKey(edge.from.node, edge.from.port));
    const to = edge && ports?.get(portKey(edge.to.node, edge.to.port));
    return id !== undefined && from && to ? { id, from, to } : undefined;
  });

  /** Why the line being dragged cannot be dropped where it is; undefined if it can, or is over nothing. */
  private readonly refusal = computed((): string | undefined => {
    const drag = this.linking.drag();
    if (!drag?.dragging || drag.hover === undefined) return undefined;
    const target = drag.targets.get(drag.hover);
    if (!target) {
      // over a port of the kind the line's other end is on
      const wrong =
        drag.anchor.side === 'output'
          ? 'a line ends on an input, and this is an output'
          : 'a line starts at an output, and this is an input';
      return `Can’t connect here: ${wrong}.`;
    }
    if (!target.issue) return undefined;
    const name = (id: NodeId): string => this.canvas.nameOf(id);
    const reason =
      target.issue.kind === 'loop'
        ? `“${name(target.to.node)}” already feeds “${name(target.from.node)}”, so this line would make a loop`
        : target.issue.message;
    return `Can’t connect here: ${reason}.`;
  });

  /** Why the line being dragged cannot be dropped where it is, and where to say so: next to the pointer. */
  readonly linkError = computed(() => {
    const text = this.refusal();
    if (text === undefined) return undefined;
    const pointer = this.linking.pointer();
    return { text, left: pointer.x + 14, top: pointer.y + 16 };
  });

  /** What is not advised about dropping the line being dragged where it is, though it may be: undefined if nothing, or over nothing. */
  private readonly caution = computed((): string | undefined => {
    const drag = this.linking.drag();
    if (!drag?.dragging || drag.hover === undefined) return undefined;
    const target = drag.targets.get(drag.hover);
    return target && !target.issue && target.warning !== undefined ? `Can connect, but: ${target.warning}` : undefined;
  });

  /** The same, and where to say it: next to the pointer, where a refusal would be. */
  readonly linkWarning = computed(() => {
    const text = this.caution();
    if (text === undefined) return undefined;
    const pointer = this.linking.pointer();
    return { text, left: pointer.x + 14, top: pointer.y + 16 };
  });

  /**
   * The line being dragged: from the port of the end that stays to the pointer, or to the port it would end on.
   * `blocked` when it is over a port it may not end on.
   */
  readonly preview = computed((): LinkPreview | undefined => {
    const drag = this.linking.drag();
    const ports = this.geometry()?.ports;
    const fixed = drag?.dragging ? ports?.get(portKey(drag.anchor.ref.node, drag.anchor.ref.port)) : undefined;
    if (!drag || !fixed) return undefined;
    const free = (drag.hover !== undefined ? ports?.get(drag.hover) : undefined) ?? this.view.toGrid()(this.linking.pointer());
    // a line leaves an output to the right and enters an input from the left, whichever end is the dragged one
    const [from, to] = drag.anchor.side === 'output' ? [fixed, free] : [free, fixed];
    const reach = Math.max(40, Math.abs(to.x - from.x) / 2);
    return {
      d: `M${from.x} ${from.y}C${from.x + reach} ${from.y} ${to.x - reach} ${to.y} ${to.x} ${to.y}`,
      blocked: this.refusal() !== undefined,
      warned: this.caution() !== undefined,
    };
  });

  constructor() {
    // After anything that can move a step or a port has been rendered (steps were added, moved or removed, a
    // step got other ports, the lines need other room between the cells, the canvas reaches further or is
    // zoomed, or a step grew by itself), measure where they ended up; the lines are drawn from that in a
    // second render, which changes nothing that is measured. A change to a setting alone is none of these.
    afterRenderEffect({
      read: () => {
        this.canvas.layout();
        this.canvas.ports();
        this.canvas.routing();
        this.view.reach();
        this.view.zoom();
        this.view.resized();
        // (and once what an edit moved has arrived: on its way it is measured as where it is going, a little less exactly)
        this.motion?.rested();
        const grid = this.view.grid();
        if (grid) this.geometry.set(this.measure(grid));
      },
    });
  }

  /**
   * Where the channels and the port dots are, in the grid's own pixels (what an SVG inside the grid draws in):
   * positions on screen relative to the grid's corner, with the zoom taken out.
   */
  private measure(grid: HTMLElement): Geometry {
    const zoom = this.view.zoom();
    const routing = this.canvas.routing();
    const origin = grid.getBoundingClientRect();
    /** Where a line meets a port's dot: the middle of its round end on the step's edge, whatever is written in the dot (node-ports.scss). */
    /** (`settled`: for a step that is on its way to where it was put, where that is: CanvasMotion) */
    const end = (dot: Element, output: boolean, settled: ((x: number, y: number) => Point) | undefined): Point => {
      const rect = dot.getBoundingClientRect();
      const x = output ? rect.right - rect.height / 2 : rect.left + rect.height / 2;
      const y = rect.top + rect.height / 2;
      return settled ? settled(x, y) : { x: (x - origin.left) / zoom, y: (y - origin.top) / zoom };
    };
    const corner = (element: Element): Point => {
      const rect = element.getBoundingClientRect();
      return { x: (rect.left - origin.left) / zoom, y: (rect.top - origin.top) / zoom };
    };
    // A channel is centred on the line between two columns (or rows); the first one lies in the first cell's padding.
    // By the first cell there is of each column: every cell of a column begins at the same place, and a column
    // always has one (a step that spans rows has no cell in those it covers, but it has its own). Not by the row
    // past the layout's last alone, which is not there where the canvas is the workflow and no more
    // (CanvasView.bare, the viewer): no line that turns was drawn there.
    const vertical: number[] = [];
    let last: HTMLElement | undefined;
    for (const cell of grid.querySelectorAll<HTMLElement>('.cell[data-cell]')) {
      const column = Number(cell.dataset['cell']?.split(':')[0]);
      if (!Number.isInteger(column) || vertical[column] !== undefined) continue;
      vertical[column] = corner(cell).x + (column === 0 ? gutter(routing.vertical[0] ?? 0, PAD_X, true) / 2 : 0);
      if (column === vertical.length - 1) last = cell;
    }
    // (and the channel right of the last column that is drawn, where that column's cell ends)
    if (last) vertical.push(corner(last).x + last.getBoundingClientRect().width / zoom);
    // (the rows are as tall as they are said to be, and a step that spans several has no cell in the ones it covers: nothing to measure)
    const horizontal: number[] = [];
    let top = 0;
    this.rowHeights().forEach((height, row) => {
      horizontal[row] = top + (row === 0 ? gutter(routing.horizontal[0] ?? 0, PAD_Y, true) / 2 : 0);
      top += height;
    });
    horizontal.push(top);
    const ports = new Map<string, Point>();
    for (const node of grid.querySelectorAll<HTMLElement>('app-node[data-node]')) {
      const settled = this.motion?.settled(grid, node, zoom);
      for (const port of node.querySelectorAll<HTMLElement>('li[data-port]')) {
        const dot = port.querySelector('.dot');
        if (!dot) continue;
        ports.set(portKey(node.dataset['node'] ?? '', port.dataset['port'] ?? ''), end(dot, port.closest('.outputs') !== null, settled));
      }
    }
    return { vertical, horizontal, ports };
  }
}
