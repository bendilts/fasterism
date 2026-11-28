import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { FILES, JPEG, PICK } from '@fasterism/shared/tool/custom';
import { STARNET, UNSHARP } from '@fasterism/shared/tool/siril';
import { addStep as addStepOfSpan, connect, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import { StepStatuses } from '../execution/step-statuses';
import { fakeBackend } from '../files/fake-backend';
import { EditorPage } from './editor';
import { WorkflowStore } from './workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

// A line that brings a step the kind of image its tool is meant for only by convention (a linear image to an
// unsharp mask) may be drawn: it is said while dragging, on the line, on the step and in the keyboard's list of
// inputs, and nothing is in its way. And a setting that says the other kind arrives (the star removal's "Linear
// image") is said under it, with a button that sets it, and is not changed by itself.
describe('warnings about linear and stretched images', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;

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
  const pointer = async (type: string, target: EventTarget, at: { x: number; y: number } = { x: 0, y: 0 }) => {
    const buttons = type === 'pointerup' ? 0 : 1;
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, buttons, clientX: at.x, clientY: at.y }));
    await settle();
  };
  const WARNING =
    '“Image” of Unsharp mask is usually given a stretched image, and “Pick one frame” gives a linear image: it has not been stretched yet';

  beforeEach(async () => {
    fakeBackend(() => undefined);
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    // Files (linear) → Pick one frame, and an unsharp mask with nothing connected yet
    store.apply(addStep(FILES.id, { column: 0, row: 0 }));
    store.apply(addStep(PICK.id, { column: 1, row: 0 }));
    store.apply(addStep(UNSHARP.id, { column: 2, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_files' }, { node: 'node_2', port: 'in_files' }));
    store.apply(setParam('node_1', 'linearity', 'linear'));
    await settle();
  });

  it('lets the line be drawn, and says why it is not advised while it is dragged, on the line and on the step', async () => {
    let under: Element | null = null;
    document.elementFromPoint = () => under;
    await pointer('pointerdown', one('app-node[data-node="node_2"] .outputs .dot'), { x: 10, y: 10 });
    const input = one('app-node[data-node="node_3"] .inputs li[data-port="in_image"]');
    under = input;
    await pointer('pointermove', document, { x: 90, y: 10 });
    expect(input.classList).toContain('eligible');
    expect(input.classList).toContain('target');
    expect(input.classList).toContain('warned');
    expect(input.classList).not.toContain('blocked');
    expect(page.querySelector('.link-error:not(.link-warning)')).toBeNull();
    const note = one('.link-warning');
    expect(note.getAttribute('role')).toBe('status');
    expect(note.textContent?.trim()).toBe(`Can connect, but: ${WARNING}`);
    expect(one('.lines path.preview').classList).toContain('warned');
    expect(one('.lines path.preview').classList).not.toContain('blocked');
    // the mask input is no target of a warning: an image is not looked at there
    expect(one('app-node[data-node="node_3"] .inputs li[data-port="in_mask"]').classList).not.toContain('warned');

    await pointer('pointerup', document);
    expect(page.querySelector('.link-warning')).toBeNull();
    expect(Object.values(store.workflow().graph.edges)).toContainEqual({
      from: { node: 'node_2', port: 'out_image' },
      to: { node: 'node_3', port: 'in_image' },
    });
    await settle();

    // the line, drawn in the warning colour, says it when pointed at and to assistive technology
    const line = all('.lines path[data-edge]').find((path) => path.classList.contains('warned'));
    expect(line).toBeDefined();
    expect(line?.classList).not.toContain('mistake');
    const hit = one(`.lines path[data-hit="${line?.dataset['edge'] ?? ''}"]`);
    expect(hit.getAttribute('aria-label')).toContain(`. Warning: ${WARNING}`);
    expect(hit.querySelector('title')?.textContent).toBe(`Warning: ${WARNING}`);

    // the step says it, and can be generated all the same
    const said = one('app-node[data-node="node_3"] .status li.warning');
    expect(said.textContent?.replace(/\s+/g, ' ').trim()).toBe(`Warning: ${WARNING}`);
    expect(said.querySelector('[data-icon="warning"]')?.getAttribute('aria-hidden')).toBe('true');
    const statuses = TestBed.inject(StepStatuses);
    expect(statuses.of(['node_3']).status).toBe('stale');
    expect(statuses.mistakeOn(['node_3'], 'in_image')).toBeUndefined();
    expect(statuses.warningOn(['node_3'], 'in_image')).toBe(WARNING);

    // the files turn out to be stretched: nothing to say any more
    store.apply(setParam('node_1', 'linearity', 'stretched'));
    await settle();
    expect(page.querySelector('.lines path.warned')).toBeNull();
    expect(page.querySelector('app-node[data-node="node_3"] .status li.warning')).toBeNull();
  });

  it('says it in the list the keyboard connects from, and connects all the same', async () => {
    // (an output that has a line already opens the list at once)
    store.apply(addStep(JPEG.id, { column: 2, row: 1 }));
    store.apply(connect({ node: 'node_2', port: 'out_image' }, { node: 'node_4', port: 'in_image' }));
    await settle();
    const dot = one<HTMLButtonElement>('app-node[data-node="node_2"] .outputs .dot');
    dot.focus();
    dot.click();
    await settle();
    const options = all('app-connect-picker [role=option]');
    const image = options.find((option) => option.textContent?.includes('Unsharp mask › Image'));
    expect(image?.querySelector('.warning')?.textContent?.trim()).toBe(`Warning: ${WARNING}`);
    image?.click();
    await settle();
    expect(Object.values(store.workflow().graph.edges)).toContainEqual({
      from: { node: 'node_2', port: 'out_image' },
      to: { node: 'node_3', port: 'in_image' },
    });
  });

  it('says under a setting that it says the other kind arrives, and sets it only when asked', async () => {
    // Files (now stretched) → Pick one frame → star removal, whose "Linear image" is on by default
    store.apply(setParam('node_1', 'linearity', 'stretched'));
    store.apply(addStep(STARNET.id, { column: 2, row: 1 }));
    store.apply(connect({ node: 'node_2', port: 'out_image' }, { node: 'node_4', port: 'in_image' }));
    await settle();
    const params = () => store.workflow().graph.nodes['node_4']?.params;
    const note = () => page.querySelector<HTMLElement>('app-node[data-node="node_4"] .field-note');
    const label = STARNET.fields.stretch.label;
    expect(note()?.textContent).toContain(
      `A stretched image arrives on “Image”, and ${label} is on: StarNet would stretch it once more before looking for the stars.`,
    );
    expect(note()?.getAttribute('role')).toBe('note');
    // nothing was changed by itself
    expect(params()).toEqual(expect.objectContaining({ stretch: true }));
    const button = note()?.querySelector('button');
    expect(button?.textContent?.trim()).toBe('Turn off');
    expect(button?.getAttribute('title')).toBe(`Turn ${label} off`);
    button?.click();
    await settle();
    expect(params()).toEqual(expect.objectContaining({ stretch: false }));
    expect(store.undoLabel()).toBe(`Change ${label}`);
    expect(note()).toBeNull();
    // the image is linear after all: the other way round
    store.apply(setParam('node_1', 'linearity', 'linear'));
    await settle();
    expect(note()?.textContent).toContain(`A linear image arrives on “Image”, and ${label} is off`);
    expect(note()?.querySelector('button')?.textContent?.trim()).toBe('Turn on');
  });
});
