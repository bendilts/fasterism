import { TestBed } from '@angular/core/testing';
import { addFrame, addStep as addStepOfSpan, connect, type NewStep } from '@fasterism/shared/workflow/edit';
import type { OutputRef } from '@fasterism/shared/workflow/graph';
import type { EdgeId, FrameId, NodeId } from '@fasterism/shared/workflow/ids';
import { frameBoxes as frameRects } from '@fasterism/shared/workflow/layout';
import { CanvasPointer, crosses, EDGE_SPEED, EDGE_ZONE, edgeSpeed, overlap, type PointerSurface, type Rect } from './canvas-pointer';
import { Linking } from './linking';
import type { Point } from './routing/draw';
import { portKey } from './routing/route';
import { Selection } from './selection';
import { WorkflowStore } from './workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('overlap and crosses', () => {
  const rect: Rect = { left: 10, top: 10, right: 20, bottom: 20 };

  it('counts rectangles that only touch as overlapping', () => {
    expect(overlap(rect, { left: 20, top: 20, right: 30, bottom: 30 })).toBe(true);
    expect(overlap(rect, { left: 21, top: 0, right: 30, bottom: 30 })).toBe(false);
    expect(overlap(rect, { left: 0, top: 0, right: 30, bottom: 9 })).toBe(false);
  });

  it('finds a line in a rectangle by any of its pieces, not by its corners alone', () => {
    // right through, with both ends outside
    expect(
      crosses(
        [
          { x: 0, y: 15 },
          { x: 40, y: 15 },
        ],
        rect,
      ),
    ).toBe(true);
    // around it
    expect(
      crosses(
        [
          { x: 0, y: 0 },
          { x: 40, y: 0 },
          { x: 40, y: 40 },
        ],
        rect,
      ),
    ).toBe(false);
    expect(
      crosses(
        [
          { x: 0, y: 0 },
          { x: 15, y: 0 },
          { x: 15, y: 12 },
        ],
        rect,
      ),
    ).toBe(true);
    expect(crosses([{ x: 15, y: 15 }], rect)).toBe(false); // no piece at all
  });
});

/** The pointer on the canvas, without a canvas: the page is what the test says it is. */
describe('CanvasPointer', () => {
  let pointer: CanvasPointer;
  let store: WorkflowStore;
  let selection: Selection;
  let linking: Linking;

  // what the page is said to be: two steps side by side and a line between them (screen and grid pixels are the same)
  let under: Element | null;
  let measured: number;
  let offered: OutputRef[];
  // how far the canvas has been scrolled, and whether it scrolls at all (it is at its end otherwise)
  let scrolled: Point;
  let scrolls: boolean;
  const boxes: (readonly [NodeId, Rect])[] = [
    ['node_1', { left: 0, top: 0, right: 100, bottom: 50 }],
    ['node_2', { left: 200, top: 0, right: 300, bottom: 50 }],
  ];
  let frameBoxes: (readonly [FrameId, Rect])[];
  const lines = new Map<EdgeId, readonly Point[]>([
    [
      'edge_1',
      [
        { x: 100, y: 25 },
        { x: 200, y: 25 },
      ],
    ],
  ]);
  const surface: PointerSurface = {
    toGrid: () => {
      measured++;
      return (point) => point;
    },
    elementAt: () => under,
    steps: () => boxes,
    frames: () => frameBoxes,
    lines: () => lines,
    rowBoundary: (y) => Math.round(y / 100),
    viewport: () => ({ left: 0, top: 0, right: 1000, bottom: 600 }),
    scrollBy: (x, y) => {
      if (!scrolls) return false;
      scrolled = { x: scrolled.x + x, y: scrolled.y + y };
      return true;
    },
    offer: (from) => offered.push(from),
  };

  /** A piece of page to press on: the canvas, with a step in it that has a title bar, a body and a button. */
  const canvas = document.createElement('div');
  canvas.innerHTML = `
    <div class="cell" data-cell="0:0">
      <app-node data-node="node_1">
        <header></header>
        <a class="image"><img /></a>
        <div class="body"><label><span class="name"></span><input /></label><button></button><div data-drag="own"><i></i></div></div>
      </app-node>
    </div>
    <div class="cell" data-cell="1:0"><app-node data-node="node_2"><header></header></app-node></div>
    <div class="cell" data-cell="2:0"></div>
    <div class="cell" data-cell="2:1"></div>
    <svg><path data-hit="edge_1" /></svg>`;
  const part = (selector: string): Element => {
    const element = canvas.querySelector(selector);
    if (!element) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  const header = (id: NodeId) => part(`[data-node="${id}"] header`);

  /** An event of a pointer, as the browser reports it: by default the mouse, with its button held until it comes up. */
  const event = (type: string, at: Point, init: PointerEventInit = {}) =>
    new PointerEvent(type, {
      bubbles: true,
      button: 0,
      buttons: type === 'pointerup' ? 0 : 1,
      pointerId: 1,
      isPrimary: true,
      pointerType: 'mouse',
      clientX: at.x,
      clientY: at.y,
      ...init,
    });
  const down = (target: Element, at: Point = { x: 0, y: 0 }, init: PointerEventInit = {}) => {
    target.addEventListener('pointerdown', (pressed) => pointer.down(pressed as PointerEvent), { once: true });
    target.dispatchEvent(event('pointerdown', at, init));
  };
  const move = (at: Point, init: PointerEventInit = {}) => pointer.move(event('pointermove', at, init));
  const up = (init: PointerEventInit = {}) => pointer.up(event('pointerup', { x: 0, y: 0 }, init));
  const selected = () => ({ nodes: [...selection.nodes()].sort(), edges: [...selection.edges()].sort() });
  const placed = () => {
    const { layout } = store.workflow();
    return layout.rows.map((row) => layout.columns.map((column) => layout.cells[column]?.[row] ?? null));
  };

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [CanvasPointer] });
    pointer = TestBed.inject(CanvasPointer);
    store = TestBed.inject(WorkflowStore);
    selection = TestBed.inject(Selection);
    linking = TestBed.inject(Linking);
    store.apply(addStep('tool_app_files', { column: 0, row: 0 }));
    store.apply(addStep('tool_app_pick', { column: 1, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_files' }, { node: 'node_2', port: 'in_files' }));
    under = null;
    frameBoxes = [];
    measured = 0;
    offered = [];
    scrolled = { x: 0, y: 0 };
    scrolls = true;
    pointer.attach(surface);
  });

  describe('near an edge of the visible canvas', () => {
    // the frames of the browser, run by hand: each is so many milliseconds after the one before
    let frames: FrameRequestCallback[];
    let now: number;
    const frame = (after = 16) => {
      now += after;
      for (const callback of frames.splice(0)) callback(now);
    };

    beforeEach(() => {
      frames = [];
      now = 0;
      vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
      vi.stubGlobal('cancelAnimationFrame', () => (frames = []));
    });
    afterEach(() => vi.unstubAllGlobals());

    it('scrolls the canvas under a drag, faster the nearer the edge, and what is dragged follows', () => {
      down(canvas, { x: 500, y: 300 });
      move({ x: 600, y: 400 });
      frame();
      frame();
      expect(scrolled).toEqual({ x: 0, y: 0 }); // nowhere near an edge
      move({ x: 1000, y: 400 });
      measured = 0;
      frame(10);
      expect(scrolled).toEqual({ x: EDGE_SPEED / 100, y: 0 });
      expect(measured).toBe(1); // the rectangle was drawn again, to where the pointer now is on the canvas
      move({ x: 1000 - EDGE_ZONE / 2, y: 0 });
      scrolled = { x: 0, y: 0 };
      frame(10);
      expect(scrolled).toEqual({ x: EDGE_SPEED / 400, y: -EDGE_SPEED / 100 });
      // a frame long in coming is no jump
      frame(5000);
      expect(scrolled.y).toBe((-EDGE_SPEED / 100) * 6);
    });

    it('leaves what is dragged alone where the canvas is at its end, and stops with the drag', () => {
      scrolls = false;
      down(canvas, { x: 500, y: 300 });
      move({ x: 999, y: 300 });
      frame();
      measured = 0;
      frame();
      expect(measured).toBe(0);
      scrolls = true;
      up();
      frame();
      frame();
      expect(scrolled).toEqual({ x: 0, y: 0 });
      // and a press that is no drag scrolls nothing
      down(header('node_1'), { x: 999, y: 300 });
      move({ x: 1000, y: 300 });
      frame();
      frame();
      expect(scrolled).toEqual({ x: 0, y: 0 });
      up();
    });

    it('scrolls under a line and under steps that are dragged, too', () => {
      linking.begin({ side: 'output', ref: { node: 'node_1', port: 'out_files' } }, { x: 500, y: 300 }, { pointerId: 1 });
      move({ x: 500, y: 600 });
      const before = linking.pointer();
      frame();
      frame(10);
      expect(scrolled).toEqual({ x: 0, y: EDGE_SPEED / 100 });
      expect(linking.pointer()).not.toBe(before);
      expect(linking.pointer()).toEqual(before);
      up();
      scrolled = { x: 0, y: 0 };
      down(header('node_1'), { x: 500, y: 300 });
      move({ x: 0, y: 300 });
      frame();
      frame(10);
      expect(scrolled).toEqual({ x: -EDGE_SPEED / 100, y: 0 });
      up();
    });
  });

  it('scrolls nothing in the middle of the canvas, and at full speed on an edge and beyond', () => {
    const viewport: Rect = { left: 100, top: 50, right: 1100, bottom: 650 };
    expect(edgeSpeed({ x: 600, y: 350 }, viewport)).toEqual({ x: 0, y: 0 });
    expect(edgeSpeed({ x: 100 + EDGE_ZONE, y: 650 - EDGE_ZONE }, viewport)).toEqual({ x: 0, y: 0 });
    expect(edgeSpeed({ x: 100, y: 650 }, viewport)).toEqual({ x: -EDGE_SPEED, y: EDGE_SPEED });
    expect(edgeSpeed({ x: 2000, y: -40 }, viewport)).toEqual({ x: EDGE_SPEED, y: -EDGE_SPEED });
    expect(edgeSpeed({ x: 100 + EDGE_ZONE / 2, y: 350 }, viewport)).toEqual({ x: -EDGE_SPEED / 4, y: 0 });
  });

  it('selects a step or a line on a click, and adds it or takes it out with Shift, Ctrl or Cmd', () => {
    down(header('node_1'));
    expect(selected().nodes).toEqual(['node_1']); // at once, so that a drag moves it
    up();
    down(header('node_2'), undefined, { shiftKey: true });
    up();
    expect(selected().nodes).toEqual(['node_1', 'node_2']);
    // a click on one of several selected steps leaves that one, once the pointer is up (it may yet be a drag of them all)
    down(header('node_1'));
    expect(selected().nodes).toEqual(['node_1', 'node_2']);
    up();
    expect(selected().nodes).toEqual(['node_1']);
    down(part('[data-hit]'), undefined, { metaKey: true });
    up();
    expect(selected()).toEqual({ nodes: ['node_1'], edges: ['edge_1'] });
    down(part('[data-hit]'));
    up();
    expect(selected()).toEqual({ nodes: [], edges: ['edge_1'] });
    // a control in a step is left to itself
    down(part('button'));
    up();
    expect(selected()).toEqual({ nodes: [], edges: ['edge_1'] });
    // and a click on the empty canvas selects nothing
    down(canvas);
    up();
    expect(selection.empty()).toBe(true);
  });

  it('takes a press on a title bar for a drag only once the pointer has moved a little, and moves the steps where they are dropped', () => {
    under = part('[data-cell="2:0"]');
    down(header('node_1'), { x: 10, y: 10 });
    move({ x: 13, y: 10 });
    expect(pointer.moving()).toBeUndefined();
    expect(pointer.busy()).toBe(false);
    move({ x: 15, y: 10 });
    expect(pointer.moving()).toEqual({
      ids: new Set(['node_1']),
      anchor: 'node_1',
      frames: new Set(),
      target: { kind: 'cell', column: 2, row: 0 },
    });
    expect(pointer.dragging()).toBe(true);
    // back near where it began: still a drag
    move({ x: 11, y: 10 });
    expect(pointer.moving()).toBeDefined();
    up();
    expect(pointer.moving()).toBeUndefined();
    expect(placed()).toEqual([[null, 'node_2', 'node_1']]);
    expect(store.undoLabel()).toBe('Move Files');
  });

  it('moves a step dragged by any part of it that is not a control: its body, a label, its picture', () => {
    for (const selector of ['.body', '.name', 'img']) {
      under = part('[data-cell="2:0"]');
      down(part(selector), { x: 10, y: 10 });
      expect(selected().nodes).toEqual(['node_1']);
      move({ x: 60, y: 10 });
      expect(pointer.moving()?.target).toEqual({ kind: 'cell', column: 2, row: 0 });
      up();
      expect(placed()).toEqual([[null, 'node_2', 'node_1']]);
      store.undo();
      selection.clear();
    }
  });

  it('does not move a step that is dragged by a control, by a part with a drag of its own, by a finger off its title bar, or dropped on nothing', () => {
    under = part('[data-cell="2:0"]');
    for (const selector of ['input', 'button', '[data-drag="own"] i']) {
      down(part(selector), { x: 10, y: 10 });
      move({ x: 60, y: 10 });
      expect(pointer.moving()).toBeUndefined();
      up();
    }
    // a part with a drag of its own still selects its step; a control does not
    expect(selected().nodes).toEqual(['node_1']);
    // a finger's or a pen's drag on the body is the browser's, to scroll the canvas with
    for (const pointerType of ['touch', 'pen']) {
      down(part('.body'), { x: 10, y: 10 }, { pointerType });
      move({ x: 60, y: 10 }, { pointerType });
      expect(pointer.moving()).toBeUndefined();
      up({ pointerType });
    }
    under = null;
    down(header('node_1'), { x: 10, y: 10 });
    move({ x: 60, y: 10 });
    expect(pointer.moving()?.target).toBeUndefined();
    up();
    expect(placed()).toEqual([['node_1', 'node_2']]);
  });

  it('draws a rectangle from the empty canvas that selects what it touches: alone, added with Shift, toggled with Ctrl/Cmd', () => {
    // from between the steps, below them, up and left over the first step and the line
    const drag = (init: PointerEventInit = {}) => {
      down(canvas, { x: 150, y: 100 }, init);
      move({ x: 150, y: 103 }, init);
      expect(pointer.marquee()).toBeUndefined(); // not far enough yet
      move({ x: 50, y: 10 }, init);
      expect(pointer.marquee()).toEqual({ left: 50, top: 10, right: 150, bottom: 100 });
    };
    selection.set(['node_2'], []);
    drag();
    expect(selected()).toEqual({ nodes: ['node_1'], edges: ['edge_1'] });
    // it follows the pointer, and what it no longer touches is out again
    move({ x: 120, y: 60 });
    expect(selected()).toEqual({ nodes: [], edges: [] });
    move({ x: 50, y: 10 });
    up();
    expect(pointer.marquee()).toBeUndefined();
    expect(selected()).toEqual({ nodes: ['node_1'], edges: ['edge_1'] });

    selection.set(['node_2'], []);
    drag({ shiftKey: true });
    up();
    expect(selected()).toEqual({ nodes: ['node_1', 'node_2'], edges: ['edge_1'] });

    selection.set(['node_1', 'node_2'], []);
    drag({ ctrlKey: true });
    up();
    expect(selected()).toEqual({ nodes: ['node_2'], edges: ['edge_1'] });
  });

  it('selects a frame with the rectangle by its edge or as a whole, not from within it', () => {
    store.apply(addFrame({ left: 0, right: 0, top: 0, bottom: 0 }));
    frameBoxes = [['frame_1', { left: -10, top: -30, right: 110, bottom: 60 }]];
    const frames = () => [...selection.frames()];
    // within the frame: the step, not the frame
    down(canvas, { x: 5, y: 5 });
    move({ x: 60, y: 40 });
    up();
    expect(selected().nodes).toEqual(['node_1']);
    expect(frames()).toEqual([]);
    // over its edge: both; and with Shift the frame is added to what was selected
    down(canvas, { x: 150, y: 100 });
    move({ x: 50, y: 10 });
    up();
    expect(selected().nodes).toEqual(['node_1']);
    expect(frames()).toEqual(['frame_1']);
    selection.set(['node_2'], []);
    down(canvas, { x: 150, y: 100 }, { shiftKey: true });
    move({ x: 105, y: 55 }, { shiftKey: true });
    up({ shiftKey: true });
    expect(selected().nodes).toEqual(['node_2']);
    expect(frames()).toEqual(['frame_1']);
  });

  it('moves everything that is selected, steps and frames, by a drag of a frame’s title or of a step', () => {
    store.apply(addFrame({ left: 0, right: 0, top: 0, bottom: 0 }));
    const press = (init: PointerEventInit = {}) => pointer.holdFrame('frame_1', '', event('pointerdown', { x: 0, y: 0 }, init));
    const frame = () => frameRects(store.workflow().layout).get('frame_1');
    // a press on a title that is not selected selects that frame alone, and a drag moves it and what is in it
    selection.set(['node_2'], []);
    press();
    expect([...selection.frames()]).toEqual(['frame_1']);
    expect(selected().nodes).toEqual([]);
    under = part('[data-cell="0:0"]');
    move({ x: 0, y: 30 });
    under = part('[data-cell="2:0"]');
    move({ x: 250, y: 30 });
    up();
    expect(placed()).toEqual([[null, 'node_2', 'node_1']]);
    expect(frame()).toEqual({ left: 2, right: 2, top: 0, bottom: 0 });
    // with a step selected too: both go, by the frame's title
    selection.set(['node_2'], [], ['frame_1']);
    press();
    under = part('[data-cell="2:0"]');
    move({ x: 250, y: 30 });
    under = part('[data-cell="2:1"]');
    move({ x: 250, y: 130 });
    expect(pointer.framing()?.steps).toEqual(new Set(['node_2']));
    up();
    expect(placed()).toEqual([
      [null, null, null],
      [null, 'node_2', 'node_1'],
    ]);
    expect(frame()).toEqual({ left: 2, right: 2, top: 1, bottom: 1 });
    expect([...selection.frames()]).toEqual(['frame_1']);
    // and by the step
    down(header('node_2'), { x: 0, y: 0 });
    under = part('[data-cell="0:0"]');
    move({ x: 50, y: 30 });
    up();
    expect(placed()).toEqual([['node_2', 'node_1']]);
    expect(frame()).toEqual({ left: 1, right: 1, top: 0, bottom: 0 });
  });

  it('measures the grid once for each move of the rectangle, however many steps there are', () => {
    down(canvas, { x: 150, y: 100 });
    measured = 0;
    move({ x: 50, y: 10 });
    expect(measured).toBe(1);
    move({ x: 40, y: 10 });
    expect(measured).toBe(2);
    up();
  });

  it('gives a drag up without doing it when it is cancelled, and puts back what a rectangle had replaced', () => {
    selection.set(['node_2'], []);
    down(canvas, { x: 150, y: 100 });
    move({ x: 50, y: 10 });
    expect(selected().nodes).toEqual(['node_1']);
    pointer.cancel();
    expect(pointer.marquee()).toBeUndefined();
    expect(selected()).toEqual({ nodes: ['node_2'], edges: [] });
    // nothing is held any more: the pointer coming up does nothing
    up();
    expect(selected().nodes).toEqual(['node_2']);

    under = part('[data-cell="2:0"]');
    down(header('node_1'), { x: 10, y: 10 });
    move({ x: 60, y: 10 });
    pointer.cancel();
    up();
    expect(pointer.moving()).toBeUndefined();
    expect(placed()).toEqual([['node_1', 'node_2']]);
  });

  it('gives up what a pointer was doing when its button is no longer down', () => {
    under = part('[data-cell="2:0"]');
    down(header('node_1'), { x: 10, y: 10 });
    move({ x: 60, y: 10 });
    expect(pointer.moving()).toBeDefined();
    move({ x: 70, y: 10 }, { buttons: 0 });
    expect(pointer.moving()).toBeUndefined();
    expect(placed()).toEqual([['node_1', 'node_2']]);
  });

  it('follows the pointer that went down and no other: a second finger neither moves nor ends the drag', () => {
    const finger = { pointerType: 'touch', pointerId: 7 };
    const second = { pointerType: 'touch', pointerId: 8, isPrimary: false };
    under = part('[data-cell="2:0"]');
    down(header('node_1'), { x: 10, y: 10 }, finger);
    move({ x: 60, y: 10 }, finger);
    expect(pointer.moving()?.target).toEqual({ kind: 'cell', column: 2, row: 0 });

    // a second finger goes down on the other step, moves, is taken away by the browser, comes up
    down(header('node_2'), { x: 250, y: 10 }, second);
    expect(selected().nodes).toEqual(['node_1']);
    under = part('[data-cell="0:0"]');
    move({ x: 0, y: 0 }, second);
    expect(pointer.moving()?.target).toEqual({ kind: 'cell', column: 2, row: 0 });
    pointer.cancelled(event('pointercancel', { x: 0, y: 0 }, second));
    up(second);
    expect(pointer.moving()).toBeDefined();
    // so does the mouse, which is another pointer too
    move({ x: 0, y: 0 }, { buttons: 0 });
    expect(pointer.moving()).toBeDefined();

    under = part('[data-cell="2:0"]');
    up(finger);
    expect(placed()).toEqual([[null, 'node_2', 'node_1']]);
  });

  it("gives a finger's drag up when the browser takes the pointer away", () => {
    const finger = { pointerType: 'touch', pointerId: 7 };
    under = part('[data-cell="2:0"]');
    down(header('node_1'), { x: 10, y: 10 }, finger);
    move({ x: 60, y: 10 }, finger);
    pointer.cancelled(event('pointercancel', { x: 60, y: 10 }, finger));
    expect(pointer.moving()).toBeUndefined();
    up(finger);
    expect(placed()).toEqual([['node_1', 'node_2']]);
  });

  it('draws no rectangle with a finger, which scrolls the canvas; a tap still selects nothing, and a pen draws', () => {
    const finger = { pointerType: 'touch', pointerId: 7 };
    selection.set(['node_2'], []);
    down(canvas, { x: 150, y: 100 }, finger);
    expect(pointer.keepsFromScrolling()).toBe(false);
    move({ x: 50, y: 10 }, finger);
    expect(pointer.marquee()).toBeUndefined();
    expect(selected().nodes).toEqual(['node_2']);
    // the browser scrolls, and says so by taking the pointer away: what was selected stays
    pointer.cancelled(event('pointercancel', { x: 50, y: 10 }, finger));
    up(finger);
    expect(selected().nodes).toEqual(['node_2']);

    down(canvas, { x: 150, y: 100 }, finger);
    up(finger);
    expect(selection.empty()).toBe(true);

    const pen = { pointerType: 'pen', pointerId: 9 };
    down(canvas, { x: 150, y: 100 }, pen);
    expect(pointer.keepsFromScrolling()).toBe(true);
    move({ x: 50, y: 10 }, pen);
    expect(pointer.marquee()).toBeDefined();
    up(pen);
    expect(pointer.keepsFromScrolling()).toBe(false);
    expect(selected().nodes).toEqual(['node_1']);
  });

  it('follows a line held by its pointer: a click offers a step after an output with no line, a drag finds the ports only once it is one', () => {
    store.apply(addStep('tool_app_pick', { column: 2, row: 0 }));
    const handle = document.createElement('button');
    const from: OutputRef = { node: 'node_2', port: 'out_image' };
    // a click, by pointer 3: nothing is worked out, and the step is offered when that pointer comes up
    linking.begin({ side: 'output', ref: from }, { x: 10, y: 10 }, { handle, pointerId: 3 });
    expect(pointer.busy()).toBe(true);
    move({ x: 12, y: 10 }, { pointerId: 3 });
    expect(linking.drag()?.dragging).toBe(false);
    expect(linking.drag()?.targets.size).toBe(0);
    up({ pointerId: 4 });
    expect(offered).toEqual([]);
    up({ pointerId: 3 });
    expect(offered).toEqual([from]);
    expect(linking.drag()).toBeUndefined();

    // a drag from the first step's output: the inputs it may end on are known from where it becomes a drag
    linking.begin({ side: 'output', ref: { node: 'node_1', port: 'out_files' } }, { x: 10, y: 10 }, { handle, pointerId: 3 });
    const third = document.createElement('app-node');
    third.dataset['node'] = 'node_3';
    under = third;
    move({ x: 60, y: 10 }, { pointerId: 3 });
    const drag = linking.drag();
    expect(drag?.dragging).toBe(true);
    expect(linking.pointer()).toEqual({ x: 60, y: 10 });
    // the line that is there already may not be drawn again; anywhere on the third step means its input
    expect(drag?.targets.get(portKey('node_2', 'in_files'))?.issue?.kind).toBe('duplicate');
    expect(drag?.hover).toBe(portKey('node_3', 'in_files'));
    // following the pointer on is not a change to what the ports show
    move({ x: 70, y: 10 }, { pointerId: 3 });
    expect(linking.drag()).toBe(drag);
    expect(linking.pointer()).toEqual({ x: 70, y: 10 });
    up({ pointerId: 3 });
    expect(store.undoLabel()).toBe('Connect Files to Pick one frame');
    expect(Object.keys(store.workflow().graph.edges)).toEqual(['edge_1', 'edge_2']);
    expect(offered).toEqual([from]);
  });

  it('does nothing on an earlier version, which is only looked at', () => {
    store.view(store.document());
    down(header('node_1'));
    up();
    expect(selection.empty()).toBe(true);
  });
});
