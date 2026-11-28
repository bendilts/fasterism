import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { addStep as addStepOfSpan, connect, type NewStep } from '@fasterism/shared/workflow/edit';
import type { NodeId } from '@fasterism/shared/workflow/ids';
import { neighbour } from './canvas-keys';
import { EditorPage } from './editor';
import { Selection } from './selection';
import { WorkflowStore } from './workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('neighbour', () => {
  // . A . .
  // B . C D
  // . . E .
  const places = new Map<NodeId, { column: number; row: number }>([
    ['node_a', { column: 1, row: 0 }],
    ['node_b', { column: 0, row: 1 }],
    ['node_c', { column: 2, row: 1 }],
    ['node_d', { column: 3, row: 1 }],
    ['node_e', { column: 2, row: 2 }],
  ]);
  const right = { dx: 1, dy: 0 };
  const left = { dx: -1, dy: 0 };
  const up = { dx: 0, dy: -1 };
  const down = { dx: 0, dy: 1 };

  it('is the nearest step that way in the same row or column, over empty cells', () => {
    expect(neighbour(places, 'node_b', right)).toBe('node_c');
    expect(neighbour(places, 'node_d', left)).toBe('node_c');
    expect(neighbour(places, 'node_c', down)).toBe('node_e');
    expect(neighbour(places, 'node_e', up)).toBe('node_c');
  });

  it('is, with none straight ahead, the step nearest to that in the nearest row or column that has one', () => {
    expect(neighbour(places, 'node_a', right)).toBe('node_c');
    expect(neighbour(places, 'node_a', left)).toBe('node_b');
    expect(neighbour(places, 'node_a', down)).toBe('node_b'); // B and C are as near: the first found
    expect(neighbour(places, 'node_d', up)).toBe('node_a');
    expect(neighbour(places, 'node_e', right)).toBe('node_d');
  });

  it('is nothing where no step lies that way, or for a step that is nowhere', () => {
    expect(neighbour(places, 'node_d', right)).toBeUndefined();
    expect(neighbour(places, 'node_a', up)).toBeUndefined();
    expect(neighbour(places, 'node_b', left)).toBeUndefined();
    expect(neighbour(places, 'node_zz', left)).toBeUndefined();
  });
});

describe('the keyboard on the canvas', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;
  let selection: Selection;

  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
  };
  const all = <E extends Element = HTMLElement>(selector: string) => [...page.querySelectorAll<E>(selector)];
  const one = <E extends Element = HTMLElement>(selector: string): E => {
    const element = page.querySelector<E>(selector);
    if (!element) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  const step = (id: string) => one(`app-node[data-node="${id}"]`);
  /** Presses a key with the focus on `target`, as the browser reports it; says whether what the key does by itself was prevented. */
  const key = async (target: EventTarget, name: string, more: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more });
    target.dispatchEvent(event);
    await settle();
    return event.defaultPrevented;
  };
  const selected = () => [...selection.nodes()].sort();
  const placed = () => {
    const { layout } = store.workflow();
    return layout.rows.map((row) => layout.columns.map((column) => layout.cells[column]?.[row] ?? null));
  };
  const out = (n: number) => ({ node: `node_${n}`, port: 'out_files' }) as const;
  const into = (n: number) => ({ node: `node_${n}`, port: 'in_files' }) as const;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    selection = TestBed.inject(Selection);
    // Files → Select by header → Select by header in a row, and a second Files under the first
    store.apply(addStep('tool_app_files', { column: 0, row: 0 }));
    store.apply(addStep('tool_app_select', { column: 1, row: 0 }));
    store.apply(addStep('tool_app_select', { column: 2, row: 0 }));
    store.apply(addStep('tool_app_files', { column: 0, row: 1 }));
    store.apply(connect(out(1), into(2)));
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    await settle();
  });

  it('removes the selection with Delete or Backspace only when the focus is on the canvas or nowhere, not on a control', async () => {
    const steps = () => Object.keys(store.workflow().graph.nodes).length;
    selection.set(['node_4'], []);
    await settle();
    // on a control in a step, on a button of the toolbar: the key is theirs
    for (const control of [
      one('app-node select'),
      one('app-node input[type=checkbox], app-node button'),
      one('app-node input[type=text]'),
      one('.toolbar button'),
    ]) {
      expect(await key(control, 'Backspace')).toBe(false);
      expect(await key(control, 'Delete')).toBe(false);
    }
    // on something outside the editor altogether
    const elsewhere = document.body.appendChild(document.createElement('button'));
    await key(elsewhere, 'Delete');
    elsewhere.remove();
    expect(steps()).toBe(4);

    // with the focus on nothing
    expect(await key(document.body, 'Delete')).toBe(true);
    expect(steps()).toBe(3);
    store.undo();
    // on a step itself, also one that is not the selected one; on the + of an empty cell; on the canvas
    await key(step('node_1'), 'Backspace');
    expect(steps()).toBe(3);
    store.undo();
    await key(one('.cell .add'), 'Delete');
    expect(steps()).toBe(3);
    store.undo();
    await key(one('.scroller'), 'Delete');
    expect(steps()).toBe(3);
    expect(store.undoLabel()).toBe('Remove Files');
  });

  it('undoes and redoes from anywhere but a box to type in, by the letter typed, or by the place of the key where the keyboard types no Latin letters', async () => {
    const steps = () => Object.keys(store.workflow().graph.nodes).length;
    // on a button, on a drop-down: there is no text of theirs to undo
    await key(one('.toolbar button'), 'z', { ctrlKey: true });
    expect(steps()).toBe(4); // (the line went)
    expect(store.redoLabel()).toContain('Connect');
    await key(one('app-node select'), 'z', { metaKey: true, shiftKey: true });
    expect(store.redoLabel()).toBeUndefined();
    await key(one('app-node input[type=text]'), 'z', { ctrlKey: true });
    expect(store.redoLabel()).toBeUndefined();

    // a Cyrillic layout: the key where QWERTY has Z types я, the one where it has Y types н
    await key(document.body, 'я', { code: 'KeyZ', ctrlKey: true });
    expect(store.redoLabel()).toContain('Connect');
    await key(document.body, 'Я', { code: 'KeyZ', ctrlKey: true, shiftKey: true });
    expect(store.redoLabel()).toBeUndefined();
    await key(document.body, 'я', { code: 'KeyZ', ctrlKey: true });
    await key(document.body, 'н', { code: 'KeyY', ctrlKey: true });
    expect(store.redoLabel()).toBeUndefined();

    // Dvorak: Z is typed with the key where QWERTY has the slash, and the key where QWERTY has Z types a semicolon
    await key(document.body, ';', { code: 'KeyZ', ctrlKey: true });
    expect(store.redoLabel()).toBeUndefined();
    await key(document.body, 'z', { code: 'Slash', ctrlKey: true });
    expect(store.redoLabel()).toContain('Connect');
    // German: Y and Z have changed places, and the letter is what counts
    await key(document.body, 'y', { code: 'KeyZ', ctrlKey: true });
    expect(store.redoLabel()).toBeUndefined();
    // a Latin letter that is neither, on the key where QWERTY has Z (French: W)
    await key(document.body, 'w', { code: 'KeyZ', ctrlKey: true });
    expect(store.undoLabel()).toContain('Connect');
  });

  it('makes every step a group with a name that takes the focus, one of them a stop of the Tab key', async () => {
    const stops = () =>
      all('app-node')
        .filter((node) => node.tabIndex === 0)
        .map((node) => node.dataset['node']);
    expect(all('app-node').map((node) => node.getAttribute('role'))).toEqual(['group', 'group', 'group', 'group']);
    expect(all('app-node').every((node) => node.tabIndex === 0 || node.tabIndex === -1)).toBe(true);
    expect(step('node_1').getAttribute('aria-label')).toBe('Files step, Not generated as it is now');
    // the first step, until the focus has been on another
    expect(stops()).toEqual(['node_1']);
    step('node_3').focus();
    await settle();
    expect(stops()).toEqual(['node_3']);
    // also when the focus is on something in the step
    one<HTMLInputElement>('app-node[data-node="node_2"] input').focus();
    await settle();
    expect(stops()).toEqual(['node_2']);
    // the step that Tab stops at is removed: the first one is the stop again
    selection.set(['node_2'], []);
    await key(document.body, 'Delete');
    expect(stops()).toEqual(['node_1']);
  });

  it('selects the step the focus is on with Enter or Space, adding or taking out with Shift, Ctrl or Cmd, and says so in its name', async () => {
    expect(await key(step('node_1'), 'Enter')).toBe(true);
    expect(selected()).toEqual(['node_1']);
    expect(step('node_1').getAttribute('aria-label')).toBe('Files step, Not generated as it is now, selected');
    expect(await key(step('node_2'), ' ', { shiftKey: true })).toBe(true);
    expect(selected()).toEqual(['node_1', 'node_2']);
    await key(step('node_1'), 'Enter', { ctrlKey: true });
    expect(selected()).toEqual(['node_2']);
    await key(step('node_3'), ' ');
    expect(selected()).toEqual(['node_3']);
    // the delete button of a selected step is a button like any other
    expect(one<HTMLButtonElement>('app-node.selected > .delete').getAttribute('aria-label')).toBe('Delete step');
    // not with the focus on a control in the step: there the keys are the control's
    await key(one('app-node[data-node="node_1"] input'), 'Enter');
    expect(selected()).toEqual(['node_3']);
  });

  it('goes from step to step with the arrow keys, and to the first and the last with Home and End', async () => {
    const focused = () => (document.activeElement instanceof HTMLElement ? document.activeElement.dataset['node'] : undefined);
    step('node_1').focus();
    expect(await key(step('node_1'), 'ArrowRight')).toBe(true);
    expect(focused()).toBe('node_2');
    await key(step('node_2'), 'ArrowRight');
    expect(focused()).toBe('node_3');
    // nothing further that way: the focus stays, and the canvas does not scroll instead
    expect(await key(step('node_3'), 'ArrowRight')).toBe(true);
    expect(focused()).toBe('node_3');
    await key(step('node_3'), 'ArrowDown');
    expect(focused()).toBe('node_4');
    await key(step('node_4'), 'ArrowUp');
    expect(focused()).toBe('node_1');
    await key(step('node_1'), 'End');
    expect(focused()).toBe('node_3');
    await key(step('node_3'), 'Home');
    expect(focused()).toBe('node_1');
    // in a box of a step the arrow keys move the caret, as everywhere
    const box = one<HTMLInputElement>('app-node[data-node="node_1"] input');
    box.focus();
    expect(await key(box, 'ArrowRight')).toBe(false);
    expect(document.activeElement).toBe(box);
    // going about is not selecting
    expect(selected()).toEqual([]);
  });

  it('renames the step the focus is on with F2, and gives the focus back to the step when the name is in', async () => {
    step('node_1').focus();
    expect(await key(step('node_1'), 'F2')).toBe(true);
    const name = one<HTMLInputElement>('app-node[data-node="node_1"] input.title');
    expect(document.activeElement).toBe(name);
    name.value = 'Lights';
    await key(name, 'Enter');
    expect(store.workflow().graph.nodes['node_1']?.label).toBe('Lights');
    expect(page.querySelector('input.title')).toBeNull();
    expect(document.activeElement).toBe(step('node_1'));
    expect(step('node_1').getAttribute('aria-label')).toBe('Lights, Files step, Not generated as it is now');
    // Escape leaves the name as it was
    await key(step('node_1'), 'F2');
    const again = one<HTMLInputElement>('input.title');
    again.value = 'Darks';
    await key(again, 'Escape');
    expect(store.workflow().graph.nodes['node_1']?.label).toBe('Lights');
    expect(document.activeElement).toBe(step('node_1'));
  });

  it('moves the selected steps a cell at a time with Alt and an arrow key, as a drop there would: pushing right what is in the way', async () => {
    // not selected: the step the focus is on is selected and moved alone, into the free cell under it
    step('node_3').focus();
    expect(await key(step('node_3'), 'ArrowDown', { altKey: true })).toBe(true);
    expect(placed()).toEqual([
      ['node_1', 'node_2', null],
      ['node_4', null, 'node_3'],
    ]);
    expect(selected()).toEqual(['node_3']);
    expect(store.undoLabel()).toBe('Move Select by header');
    // the focus goes with the step, which is drawn anew in its cell
    expect(document.activeElement).toBe(step('node_3'));

    // to the left, onto a free cell and then onto a step that stays, which makes way to the right
    await key(step('node_3'), 'ArrowLeft', { altKey: true });
    await key(step('node_3'), 'ArrowLeft', { altKey: true });
    expect(placed()).toEqual([
      ['node_1', 'node_2'],
      ['node_3', 'node_4'],
    ]);
    // to the right past a step that stays: into the cell after it, as a drop on the right half of its cell
    await key(step('node_3'), 'ArrowRight', { altKey: true });
    expect(placed()).toEqual([
      ['node_1', 'node_2', null],
      [null, 'node_4', 'node_3'],
    ]);
    // two together, each keeping its place to the other
    await key(step('node_4'), 'Enter', { shiftKey: true });
    await key(step('node_4'), 'ArrowLeft', { altKey: true });
    expect(placed()).toEqual([
      ['node_1', 'node_2'],
      ['node_4', 'node_3'],
    ]);
    expect(store.undoLabel()).toBe('Move 2 steps');
    // the grid ends at its top and left edge
    store.apply(addStep('tool_app_jpeg', { column: 5, row: 5 }));
    const before = store.undoLabel();
    await key(step('node_1'), 'ArrowUp', { altKey: true });
    await key(step('node_1'), 'ArrowLeft', { altKey: true });
    expect(store.undoLabel()).toBe(before);
  });

  it('connects an output from the keyboard: its dot is a button that lists the inputs a line may end on', async () => {
    const dot = (id: string) => one<HTMLButtonElement>(`app-node[data-node="${id}"] .outputs .dot`);
    expect(dot('node_1').getAttribute('aria-label')).toBe('Output Files of Files: connect');
    // an output that has a line: the list, at once
    dot('node_1').focus();
    dot('node_1').click();
    await settle();
    expect(page.querySelector('app-tool-picker')).toBeNull();
    const list = one('app-connect-picker [role=listbox]');
    expect(one('app-connect-picker [role=dialog]').getAttribute('aria-label')).toBe('Connect Files › Files to');
    // the line that is there cannot be drawn again; the other step can take one
    const options = () => all('app-connect-picker [role=option]').map((option) => option.textContent?.trim());
    expect(options()).toEqual(['Select by header › Files']);
    expect(document.activeElement).toBe(list);
    expect(list.getAttribute('aria-activedescendant')).toBe(one('app-connect-picker [role=option]').id);
    // Tab stays in it, and Escape gives the focus back to the dot
    expect(await key(list, 'Tab')).toBe(true);
    await key(list, 'Escape');
    expect(page.querySelector('app-connect-picker')).toBeNull();
    expect(document.activeElement).toBe(dot('node_1'));
    expect(Object.keys(store.workflow().graph.edges)).toEqual(['edge_1']);

    dot('node_1').click();
    await settle();
    await key(one('app-connect-picker [role=listbox]'), 'Enter');
    expect(page.querySelector('app-connect-picker')).toBeNull();
    expect(store.workflow().graph.edges['edge_2']).toEqual({ from: out(1), to: into(3) });
    expect(store.undoLabel()).toBe('Connect Files to Select by header');
    expect(document.activeElement).toBe(dot('node_1'));

    // an output with no line: the tool search, as on a click, which also leads to the list
    dot('node_4').click();
    await settle();
    expect(page.querySelector('app-connect-picker')).toBeNull();
    one<HTMLButtonElement>('app-tool-picker .existing').click();
    await settle();
    expect(page.querySelector('app-tool-picker')).toBeNull();
    expect(options()).toEqual(['Select by header › Files', 'Select by header › Files']);
    await key(one('app-connect-picker [role=listbox]'), 'ArrowDown');
    await key(one('app-connect-picker [role=listbox]'), ' ');
    expect(store.workflow().graph.edges['edge_3']).toEqual({ from: out(4), to: into(3) });
    // the + of a cell adds a step with no line: there is nothing to connect it to
    one<HTMLButtonElement>('.cell.empty .add').click();
    await settle();
    expect(page.querySelector('app-tool-picker .existing')).toBeNull();
  });

  it("does not take the pointer's click on an output for the keyboard's", async () => {
    const dot = one<HTMLButtonElement>('app-node[data-node="node_1"] .outputs .dot');
    // the click a browser sends after the pointer has gone down and come up on the dot
    dot.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    await settle();
    expect(page.querySelector('app-connect-picker')).toBeNull();
  });

  it('reaches the lines: each is a button that says what it joins, selected with Enter and removed with Delete', async () => {
    store.apply(connect(out(2), into(3)));
    await settle();
    const hits = () => all<SVGElement>('.lines path.hit');
    expect(page.querySelector('app-lines')?.hasAttribute('aria-hidden')).toBe(false);
    expect(hits().map((hit) => hit.getAttribute('role'))).toEqual(['button', 'button']);
    expect(hits().map((hit) => hit.getAttribute('aria-label'))).toEqual([
      'Line from Files › Files to Select by header › Files',
      'Line from Select by header › Files to Select by header › Files',
    ]);
    // one of them is a stop of the Tab key, and the arrow keys go between them
    expect(hits().map((hit) => hit.getAttribute('tabindex'))).toEqual(['0', '-1']);
    const [first, second] = hits();
    if (!first || !second) throw new Error('no lines');
    first.focus();
    expect(await key(first, 'ArrowDown')).toBe(true);
    expect(document.activeElement).toBe(second);
    await settle();
    expect(hits().map((hit) => hit.getAttribute('tabindex'))).toEqual(['-1', '0']);

    expect(await key(second, 'Enter')).toBe(true);
    expect([...selection.edges()]).toEqual(['edge_2']);
    expect(hits().map((hit) => hit.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
    // selecting does not move the buttons about: the focus is still on the line
    expect(hits()[1]).toBe(second);
    expect(document.activeElement).toBe(second);
    await key(first, ' ', { shiftKey: true });
    expect([...selection.edges()].sort()).toEqual(['edge_1', 'edge_2']);
    await key(first, ' ', { shiftKey: true });
    await key(second, 'Delete');
    expect(Object.keys(store.workflow().graph.edges)).toEqual(['edge_1']);
    expect(store.undoLabel()).toBe('Remove line');
  });

  describe('the search box', () => {
    const open = async () => {
      one<HTMLButtonElement>('.cell.empty .add').focus();
      one<HTMLButtonElement>('.cell.empty .add').click();
      await settle();
      return one<HTMLInputElement>('app-tool-picker input');
    };

    it('is a combobox: the box owns the list and says which entry is marked', async () => {
      const search = await open();
      const list = one('app-tool-picker [role=listbox]');
      expect(document.activeElement).toBe(search);
      expect(search.getAttribute('role')).toBe('combobox');
      expect(search.getAttribute('aria-expanded')).toBe('true');
      expect(search.getAttribute('aria-controls')).toBe(list.id);
      expect(list.id).not.toBe('');
      const options = all('app-tool-picker [role=option]');
      expect(new Set(options.map((option) => option.id)).size).toBe(options.length);
      const marked = () => options.findIndex((option) => option.id === search.getAttribute('aria-activedescendant'));
      expect(marked()).toBe(0);
      expect(options[0]?.getAttribute('aria-selected')).toBe('true');

      expect(await key(search, 'ArrowDown')).toBe(true);
      expect(marked()).toBe(1);
      expect(options[1]?.classList).toContain('active');
      await key(search, 'End');
      expect(marked()).toBe(options.length - 1);
      await key(search, 'ArrowDown'); // round the end
      expect(marked()).toBe(0);
      await key(search, 'PageDown');
      expect(marked()).toBe(10);
      await key(search, 'PageDown');
      await key(search, 'PageUp');
      await key(search, 'PageUp');
      await key(search, 'PageUp'); // stops at the first
      expect(marked()).toBe(0);
      await key(search, 'ArrowUp');
      expect(marked()).toBe(options.length - 1);
      await key(search, 'Home');
      expect(marked()).toBe(0);

      // nothing matches: nothing is marked
      search.value = 'zzz no such tool';
      search.dispatchEvent(new Event('input'));
      await settle();
      expect(search.hasAttribute('aria-activedescendant')).toBe(false);
      expect(await key(search, 'End')).toBe(false);
    });

    it('keeps Tab inside while it is open, and gives the focus back to the + that opened it', async () => {
      const add = one<HTMLButtonElement>('.cell.empty .add');
      const search = await open();
      expect(await key(search, 'Tab')).toBe(true);
      expect(await key(search, 'Tab', { shiftKey: true })).toBe(true);
      expect(document.activeElement).toBe(search);
      await key(search, 'Escape');
      expect(page.querySelector('app-tool-picker')).toBeNull();
      expect(document.activeElement).toBe(add);
      // Escape closed the search: it did not also clear the selection, or delete anything
      expect(Object.keys(store.workflow().graph.nodes)).toHaveLength(4);
    });

    it('gives the focus to the step that was added, when the + that opened the search is gone with its empty cell', async () => {
      const search = await open();
      search.value = 'jpeg';
      search.dispatchEvent(new Event('input'));
      await settle();
      await key(search, 'Enter');
      const added = all('app-node').find((node) => node.textContent?.includes('JPEG'));
      expect(added).toBeDefined();
      expect(document.activeElement).toBe(added);
    });

    it('goes round with Tab between the box and the way to the steps that are there, when it was opened from an output', async () => {
      one<HTMLButtonElement>('app-node[data-node="node_4"] .outputs .dot').click();
      await settle();
      const search = one<HTMLInputElement>('app-tool-picker input');
      const existing = one<HTMLButtonElement>('app-tool-picker .existing');
      await key(search, 'Tab');
      expect(document.activeElement).toBe(existing);
      await key(existing, 'Tab');
      expect(document.activeElement).toBe(search);
      await key(search, 'Tab', { shiftKey: true });
      expect(document.activeElement).toBe(existing);
    });
  });
});
