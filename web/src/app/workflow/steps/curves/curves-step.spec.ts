import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import type { GenerationEvent } from '@fasterism/shared/generation';
import { addStep as addStepOfSpan, connect, type NewStep } from '@fasterism/shared/workflow/edit';
import { Generations } from '../../../execution/generations';
import { fakeBackend } from '../../../files/fake-backend';
import { EditorPage } from '../../editor';
import { Selection } from '../../selection';
import { WorkflowStore } from '../../workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('the curves step', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;
  let selection: Selection;

  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const one = <E extends Element = HTMLElement>(selector: string): E => {
    const element = page.querySelector<E>(`[data-node="node_2"] app-curves-step ${selector}`);
    if (!element) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  const button = (title: string) => one<HTMLButtonElement>(`button[title^="${title}"]`);
  const params = (): Record<string, unknown> => ({ ...store.workflow().graph.nodes['node_2']?.params });
  /** A pointer event on the graph, at curve coordinates. Nothing is laid out where the tests run, so the graph is given a size: 200 pixels square. */
  const pointer = async (type: string, x: number, y: number) => {
    const graph = one<SVGElement>('.graph');
    graph.getBoundingClientRect = () => new DOMRect(0, 0, 200, 200);
    graph.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: x * 200, clientY: (1 - y) * 200 }));
    await settle();
  };
  const click = async (x: number, y: number) => {
    await pointer('pointerdown', x, y);
    await pointer('pointerup', x, y);
  };

  beforeEach(async () => {
    fakeBackend(() => undefined);
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    selection = TestBed.inject(Selection);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    store.apply(addStep('tool_app_curves', { column: 0, row: 0 }));
    store.apply(addStep('tool_app_curves', { column: 1, row: 0 }));
    await settle();
  });

  it('adds a point where the graph is pressed and moves it with a drag, as one edit', async () => {
    await pointer('pointerdown', 0.5, 0.5);
    await pointer('pointermove', 0.25, 0.75);
    // nothing is in the workflow until the pointer comes up
    expect(params()['points']).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ]);
    expect(one('.count').textContent).toBe('2/3');
    await pointer('pointerup', 0.25, 0.75);
    expect(params()['points']).toEqual([
      { x: 0, y: 0 },
      { x: 0.25, y: 0.75 },
      { x: 1, y: 1 },
    ]);
    expect(store.undoLabel()).toBe('Edit curve');

    // a press near a point takes hold of that one; an end point moves too, but not past its neighbour
    await pointer('pointerdown', 0.999, 0.999);
    await pointer('pointermove', 0.1, 0.9);
    await pointer('pointerup', 0.1, 0.9);
    expect(params()['points']).toEqual([
      { x: 0, y: 0 },
      { x: 0.25, y: 0.75 },
      { x: 0.251, y: 0.9 },
    ]);

    store.undo();
    store.undo();
    expect(params()['points']).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ]);
  });

  it("has the controls of Siril's dialog, every button that shows only a sign named", async () => {
    const group = (label: string) => [...one(`[role=group][aria-label="${label}"]`).querySelectorAll('button')];
    expect(group('Point').map((point) => point.getAttribute('aria-label'))).toEqual(['Previous point', 'Next point']);
    expect(group('Channels').map((channel) => channel.textContent.trim())).toEqual(['R', 'G', 'B']);
    expect(group('Channels').map((channel) => channel.getAttribute('aria-pressed'))).toEqual(['true', 'true', 'true']);
    for (const name of ['Zoom back to 1', 'Grid', 'Remove point']) expect(one(`button[aria-label="${name}"]`)).toBeTruthy();
    const options = [...one<HTMLSelectElement>('select').options].map((option) => option.textContent.trim());
    expect(options).toEqual(['Cubic spline', 'Linear']);
    expect(page.querySelector('[data-node="node_2"] app-curves-step')?.textContent).toContain('Logarithmic scale');
    expect(page.querySelector('[data-node="node_2"] app-curves-step')?.textContent).toContain('Clip (%)');
    // what cannot be used now is there, and disabled
    expect(one<HTMLButtonElement>('button[aria-label="Remove point"]').disabled).toBe(true);
    expect(one<HTMLButtonElement>('button[aria-label="Zoom back to 1"]').disabled).toBe(true);
    expect(one<HTMLButtonElement>('button[title^="Reset"]').disabled).toBe(true);
    expect(one<HTMLInputElement>('.position input').disabled).toBe(true);
  });

  it('switches the channels, the interpolation and the point chosen, and sets the point by number', async () => {
    await click(0.5, 0.6);
    const toggle = one<HTMLButtonElement>('[role=group][aria-label="Channels"] button[title="Green"]');
    toggle.click();
    await settle();
    expect(params()['green']).toBe(false);
    expect(store.undoLabel()).toBe('Leave green');
    const kind = one<HTMLSelectElement>('select');
    kind.value = 'linear';
    kind.dispatchEvent(new Event('change'));
    await settle();
    expect(params()['interpolation']).toBe('linear');

    const [x, y] = [...page.querySelectorAll<HTMLInputElement>('[data-node="node_2"] app-curves-step .row input[type="number"]')].slice(1);
    expect([x?.value, y?.value]).toEqual(['0.5', '0.6']);
    if (!x || !y) throw new Error('no number boxes');
    y.value = '0.8';
    y.dispatchEvent(new Event('change'));
    x.value = '7';
    x.dispatchEvent(new Event('change'));
    await settle();
    expect(params()['points']).toEqual([
      { x: 0, y: 0 },
      { x: 0.999, y: 0.8 },
      { x: 1, y: 1 },
    ]);
    expect(x.value).toBe('0.999');

    button('Previous point').click();
    await settle();
    expect(one('.count').textContent).toBe('1/3');
    button('Next point').click();
    button('Remove point').click();
    await settle();
    expect(params()['points']).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ]);
    button('Reset').click();
    await settle();
    expect(params()).toMatchObject({ interpolation: 'spline', green: true });
    expect(store.undoLabel()).toBe('Reset curves');
  });

  it('keeps Delete and the arrows on the graph to itself, and a right click takes a point out', async () => {
    await click(0.5, 0.5);
    const key = async (name: string) => {
      one<SVGElement>('.graph').dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
      await settle();
    };
    await key('ArrowUp');
    expect(params()['points']).toEqual([
      { x: 0, y: 0 },
      { x: 0.5, y: 0.501 },
      { x: 1, y: 1 },
    ]);
    await key('Delete');
    expect(params()['points']).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ]);
    expect(Object.keys(store.workflow().graph.nodes)).toEqual(['node_1', 'node_2']);
    await click(0.3, 0.6);
    await pointer('contextmenu', 0.3, 0.6);
    expect(params()['points']).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ]);
  });

  it('zooms the graph from 1 to 100, and moves along it while zoomed', async () => {
    const zoom = one<HTMLInputElement>('label.zoom input');
    zoom.value = '400';
    zoom.dispatchEvent(new Event('change'));
    await settle();
    expect(zoom.value).toBe('100');
    expect(one<HTMLInputElement>('.position input').disabled).toBe(false);
    button('Zoom back to 1').click();
    await settle();
    expect(zoom.value).toBe('1');
  });

  it('shows the preview once the control is used, until its step is no longer selected', async () => {
    const preview = () => page.querySelector('[data-node="node_2"] app-curves-step .preview');
    selection.set(['node_2'], []);
    await settle();
    expect(preview()).toBeNull();

    // using the control selects its step, too
    selection.clear();
    button('Grid').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
    expect([...selection.nodes()]).toEqual(['node_2']);
    expect(preview()?.textContent).toContain('no picture of the image arriving here yet');

    // the step before has been generated as it is now, and gave an image
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_image' }));
    const print = fingerprints(flatten(store.document())).get('node_1') ?? '';
    const event: GenerationEvent = {
      type: 'snapshot',
      now: 2000,
      generations: [
        {
          id: 'a',
          path: ['node_1'],
          label: 'Curves',
          workflow: 'Test',
          status: 'completed',
          queuedAt: 1000,
          startedAt: 1000,
          finishedAt: 2000,
          error: null,
          steps: [
            {
              id: 'node_1',
              label: 'Curves',
              tool: 'Curves',
              fingerprint: print,
              status: 'completed',
              startedAt: 1000,
              finishedAt: 2000,
              message: null,
              images: { out_image: 'abc' },
            },
          ],
        },
      ],
    };
    TestBed.inject(Generations).receive(JSON.stringify(event));
    await settle();
    expect(preview()?.querySelector('app-curves-preview')).not.toBeNull();

    // generating the step closes it: first waiting in a generation, then done
    const own = fingerprints(flatten(store.document())).get('node_2') ?? '';
    const generating = (status: 'pending' | 'completed'): GenerationEvent => ({
      type: 'snapshot',
      now: 3000,
      generations: [
        {
          id: 'b',
          path: ['node_2'],
          label: 'Curves',
          workflow: 'Test',
          status: status === 'pending' ? 'running' : 'completed',
          queuedAt: 2500,
          startedAt: 2500,
          finishedAt: status === 'pending' ? null : 3000,
          error: null,
          steps: [
            {
              id: 'node_2',
              label: 'Curves',
              tool: 'Curves',
              fingerprint: own,
              status,
              startedAt: 2500,
              finishedAt: status === 'pending' ? null : 3000,
              message: null,
              images: status === 'pending' ? undefined : { out_image: 'def' },
            },
          ],
        },
        ...event.generations,
      ],
    });
    TestBed.inject(Generations).receive(JSON.stringify(generating('pending')));
    await settle();
    expect(preview()).not.toBeNull();
    TestBed.inject(Generations).receive(JSON.stringify(generating('completed')));
    await settle();
    expect(preview()).toBeNull();
    // and using the control again opens it again
    button('Grid').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
    expect(preview()).not.toBeNull();

    selection.clear();
    await settle();
    expect(preview()).toBeNull();
    selection.set(['node_2'], []);
    await settle();
    expect(preview()).toBeNull();
  });
});
