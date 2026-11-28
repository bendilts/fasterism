import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import type { GenerationEvent } from '@fasterism/shared/generation';
import { addStep as addStepOfSpan, connect, groupSteps, removeItems, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import type { EdgeId, NodeId } from '@fasterism/shared/workflow/ids';
import { Generations } from '../../execution/generations';
import { fakeBackend } from '../../files/fake-backend';
import { EditorPage } from '../editor';
import { Selection } from '../selection';
import { WorkflowStore } from '../workflow-store';
import { MaskOverlay } from './mask-overlay';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

// The switch on the picture of a step with a mask (NodeFrame).
describe('the mask of a step, laid over the image arriving', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;

  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    }
  };
  const step = (id: string) => {
    const element = page.querySelector<HTMLElement>(`[data-node="${id}"]`);
    if (!element) throw new Error(`no step ${id}`);
    return element;
  };
  const toggle = (id: string) => step(id).querySelector<HTMLButtonElement>('.mask-switch button');
  const sure = (id: string) => {
    const button = toggle(id);
    if (!button) throw new Error(`no switch on ${id}`);
    return button;
  };
  /** The overlays on the page: what each is of. */
  const overlays = () =>
    fixture.debugElement.queryAll(By.directive(MaskOverlay)).map((found) => {
      const overlay = found.componentInstance as MaskOverlay;
      return { image: overlay.image(), mask: overlay.mask(), inverted: overlay.inverted(), label: overlay.label() };
    });
  /** The steps named have been generated as they are now, and each gave the image whose picture is named. */
  const generated = async (images: Readonly<Record<string, string>>) => {
    const prints = fingerprints(flatten(store.document()));
    const event: GenerationEvent = {
      type: 'snapshot',
      now: 2000,
      generations: [
        {
          id: 'a',
          path: ['node_3'],
          label: 'Lightness mask',
          workflow: 'Test',
          status: 'completed',
          queuedAt: 1000,
          startedAt: 1000,
          finishedAt: 2000,
          error: null,
          steps: Object.entries(images).map(([id, image]) => ({
            id,
            label: id,
            tool: id,
            fingerprint: prints.get(id) ?? '',
            status: 'completed' as const,
            startedAt: 1000,
            finishedAt: 2000,
            message: null,
            images: { out_image: image },
          })),
        },
      ],
    };
    TestBed.inject(Generations).receive(JSON.stringify(event));
    await settle();
  };
  const maskLine = (): EdgeId => {
    const found = Object.entries(store.workflow().graph.edges).find(([, edge]) => edge.to.port === 'in_mask');
    return found?.[0] as EdgeId;
  };

  beforeEach(async () => {
    fakeBackend(() => undefined);
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    // files, one of them picked (node_2: the image), a lightness mask of it (node_3), and two stretches of the
    // image: one under the mask (node_4), one without (node_5)
    store.apply(addStep('tool_app_files', { column: 0, row: 0 }));
    store.apply(addStep('tool_app_pick', { column: 1, row: 0 }));
    store.apply(addStep('tool_app_lightnessmask', { column: 2, row: 1 }));
    store.apply(addStep('tool_siril_mtf', { column: 3, row: 0 }));
    store.apply(addStep('tool_siril_mtf', { column: 3, row: 2 }));
    store.apply(connect({ node: 'node_1', port: 'out_files' }, { node: 'node_2', port: 'in_files' }));
    store.apply(connect({ node: 'node_2', port: 'out_image' }, { node: 'node_3', port: 'in_image' }));
    store.apply(connect({ node: 'node_2', port: 'out_image' }, { node: 'node_4', port: 'in_image' }));
    store.apply(connect({ node: 'node_2', port: 'out_image' }, { node: 'node_5', port: 'in_image' }));
    store.apply(connect({ node: 'node_3', port: 'out_image' }, { node: 'node_4', port: 'in_mask' }));
    await settle();
  });

  it('is offered only on a step with a line to its mask port, and cannot be used until both pictures are known', async () => {
    // no mask connected, no mask port at all: no switch
    for (const id of ['node_1', 'node_2', 'node_3', 'node_5']) expect(toggle(id)).toBeNull();
    // connected, but nothing before the step is generated: there, and says why it cannot be used
    const button = sure('node_4');
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('role')).toBe('switch');
    expect(button.getAttribute('aria-checked')).toBe('false');
    expect(button.getAttribute('aria-label')).toBe('Mask over the image');
    expect(button.title).toBe(
      'The mask can be shown over the image once the steps that give this step its image and its mask are generated',
    );
    expect(button.querySelector('[data-icon]')?.getAttribute('data-icon')).toBe('layers');

    // the image alone is not enough
    await generated({ node_2: 'img' });
    expect(sure('node_4').disabled).toBe(true);
    // both: it can be used, on the step that has not been generated itself
    await generated({ node_2: 'img', node_3: 'msk' });
    expect(sure('node_4').disabled).toBe(false);
    expect(sure('node_4').title).toBe(
      'Show the mask over the image arriving at this step: red where the mask keeps the step off the image',
    );
    expect(step('node_4').querySelector('.image.none')?.textContent.trim()).toBe('Not generated');
    expect(toggle('node_5')).toBeNull();
    expect(overlays()).toEqual([]);
  });

  it('puts the image arriving with the mask over it where the step’s picture is, and takes it away again', async () => {
    await generated({ node_2: 'img', node_3: 'msk' });
    sure('node_4').click();
    await settle();
    expect(sure('node_4').getAttribute('aria-checked')).toBe('true');
    expect(overlays()).toEqual([
      {
        image: '/api/pictures/img',
        mask: '/api/pictures/msk',
        inverted: false,
        label: 'Histogram transformation: the image arriving, red where the mask keeps the step off it.',
      },
    ]);
    // in the room of the picture, in its place
    const overlay = step('node_4').querySelector('app-mask-overlay');
    expect(overlay?.classList).toContain('image');
    expect(step('node_4').querySelectorAll('.image').length).toBe(1);
    expect(overlay?.nextElementSibling?.classList).toContain('mask-switch');

    sure('node_4').click();
    await settle();
    expect(sure('node_4').getAttribute('aria-checked')).toBe('false');
    expect(overlays()).toEqual([]);
    expect(step('node_4').querySelector('.image.none')).not.toBeNull();
  });

  it('stands in for the picture of what the step gave while it is on, and gives it back', async () => {
    await generated({ node_2: 'img', node_3: 'msk', node_4: 'out' });
    const picture = () => step('node_4').querySelector<HTMLImageElement>('a.image img')?.getAttribute('src');
    expect(picture()).toBe('/api/pictures/out');
    sure('node_4').click();
    await settle();
    expect(picture()).toBeUndefined();
    expect(overlays().map((overlay) => overlay.image)).toEqual(['/api/pictures/img']);
    sure('node_4').click();
    await settle();
    expect(picture()).toBe('/api/pictures/out');
  });

  it('is how the step is looked at and no edit: nothing to undo, nothing changed, nothing selected', async () => {
    await generated({ node_2: 'img', node_3: 'msk' });
    const before = store.document();
    const label = store.undoLabel();
    sure('node_4').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    sure('node_4').click();
    await settle();
    expect(overlays().length).toBe(1);
    expect(store.document()).toBe(before);
    expect(store.undoLabel()).toBe(label);
    expect([...TestBed.inject(Selection).nodes()]).toEqual([]);
    // an undo of something else leaves it on
    store.apply(setParam('node_5', 'mid', 0.25));
    await settle();
    store.undo();
    await settle();
    expect(sure('node_4').getAttribute('aria-checked')).toBe('true');
    expect(overlays().length).toBe(1);
  });

  it('is a button of its own for the keyboard: the keys on it are not the canvas’s', async () => {
    await generated({ node_2: 'img', node_3: 'msk' });
    const button = sure('node_4');
    // a real button, so Tab reaches it and Enter and Space press it (the browser's doing, which jsdom leaves out)
    expect(button.tagName).toBe('BUTTON');
    expect(button.type).toBe('button');
    expect(button.tabIndex).toBe(0);
    button.focus();
    expect(document.activeElement).toBe(button);
    for (const key of ['Enter', ' ']) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      button.dispatchEvent(event);
      await settle();
      // the canvas neither takes the key from the button nor selects the step with it
      expect(event.defaultPrevented).toBe(false);
      expect([...TestBed.inject(Selection).nodes()]).toEqual([]);
    }
  });

  it('goes when the pictures are no longer those of the workflow as it is, and with the line', async () => {
    await generated({ node_2: 'img', node_3: 'msk' });
    sure('node_4').click();
    await settle();
    expect(overlays().length).toBe(1);

    // an edit upstream: nothing is known of what arrives now
    store.apply(setParam('node_1', 'glob', '*.fit'));
    await settle();
    expect(overlays()).toEqual([]);
    expect(sure('node_4').disabled).toBe(true);
    expect(sure('node_4').getAttribute('aria-checked')).toBe('false');
    // undone: it is as it was left
    store.undo();
    await settle();
    expect(overlays().length).toBe(1);
    expect(sure('node_4').getAttribute('aria-checked')).toBe('true');

    // the line to the mask port removed: no mask, no switch
    store.apply(removeItems({ nodes: [], edges: [maskLine()] }));
    await settle();
    expect(toggle('node_4')).toBeNull();
    expect(overlays()).toEqual([]);
  });

  it('has the step’s Invert mask under it, while a mask is connected, and lays the mask the way the step applies it', async () => {
    const setting = (id: string) => step(id).querySelector<HTMLInputElement>('.mask-setting input[type="checkbox"]');
    // no line to the mask port, or no mask port: no setting
    for (const id of ['node_1', 'node_2', 'node_3', 'node_5']) expect(setting(id)).toBeNull();
    const box = setting('node_4');
    if (!box) throw new Error('no Invert mask on the masked step');
    expect(box.checked).toBe(false);
    expect(step('node_4').querySelector('.mask-setting')?.textContent).toContain('Invert mask');
    // the frame's, not the body's: once on the step
    expect(step('node_4').querySelector('.body')?.textContent).not.toContain('Invert mask');

    // turned on: one edit, undone like any
    box.click();
    await settle();
    expect(store.workflow().graph.nodes['node_4']?.params).toEqual(expect.objectContaining({ invertMask: true }));
    expect(store.undoLabel()).toBe('Change Invert mask');
    expect(setting('node_4')?.checked).toBe(true);

    // the overlay is of the mask as the step applies it
    await generated({ node_2: 'img', node_3: 'msk' });
    sure('node_4').click();
    await settle();
    expect(overlays().map((overlay) => overlay.inverted)).toEqual([true]);
    store.undo();
    await settle();
    expect(setting('node_4')?.checked).toBe(false);

    // the line removed: the setting goes with it, and keeps its value
    store.apply(setParam('node_4', 'invertMask', true));
    store.apply(removeItems({ nodes: [], edges: [maskLine()] }));
    await settle();
    expect(setting('node_4')).toBeNull();
    expect(store.workflow().graph.nodes['node_4']?.params).toEqual(expect.objectContaining({ invertMask: true }));
  });

  it('says nothing of a mask a mask maker made from a linear image: a mask is shown as it is', async () => {
    store.apply(setParam('node_1', 'linearity', 'linear'));
    await generated({ node_2: 'img', node_3: 'msk' });
    expect(sure('node_4').title).not.toContain('brighter');
  });

  it('says that the picture of a mask that is a linear image may be brighter than the mask', async () => {
    store.apply(setParam('node_1', 'linearity', 'linear'));
    // the mask is the linear image itself, and not the lightness mask's
    const line = Object.entries(store.workflow().graph.edges).find(([, edge]) => edge.to.node === 'node_4' && edge.to.port === 'in_mask');
    store.apply(removeItems({ nodes: [], edges: [line?.[0] as EdgeId] }));
    store.apply(connect({ node: 'node_2', port: 'out_image' }, { node: 'node_4', port: 'in_mask' }));
    await generated({ node_2: 'img', node_3: 'msk' });
    const note = 'The mask comes from a linear image, so its picture may be brighter than the mask is.';
    expect(sure('node_4').title).toBe(
      `Show the mask over the image arriving at this step: red where the mask keeps the step off the image. ${note}`,
    );
    sure('node_4').click();
    await settle();
    expect(overlays().map((overlay) => overlay.label)).toEqual([
      `Histogram transformation: the image arriving, red where the mask keeps the step off it. ${note}`,
    ]);
  });

  it('works on a step inside a composite, whose image and mask come in through the composite’s ports', async () => {
    store.apply(addStep('tool_app_jpeg', { column: 4, row: 0 }));
    store.apply(connect({ node: 'node_4', port: 'out_image' }, { node: 'node_6', port: 'in_image' }));
    store.apply(groupSteps(['node_4', 'node_6']));
    const made = Object.entries(store.document().graph.nodes).find(([, node]) => node.tool === 'tool_app_composite');
    const composite = made?.[0] as NodeId;
    await generated({ node_2: 'img', node_3: 'msk' });
    // the composite itself has no mask of its own to show
    expect(toggle(composite)).toBeNull();

    store.enter(composite);
    await settle();
    expect(sure('node_4').disabled).toBe(false);
    sure('node_4').click();
    await settle();
    expect(overlays().map(({ image, mask }) => ({ image, mask }))).toEqual([{ image: '/api/pictures/img', mask: '/api/pictures/msk' }]);
    // the JPEG step inside has no mask port
    expect(toggle('node_6')).toBeNull();
  });
});
