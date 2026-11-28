import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import type { GenerationEvent } from '@fasterism/shared/generation';
import { addStep as addStepOfSpan, connect, type NewStep } from '@fasterism/shared/workflow/edit';
import { Generations } from '../execution/generations';
import { StepStatuses } from '../execution/step-statuses';
import { fakeBackend } from '../files/fake-backend';
import { EditorPage } from './editor';
import { WorkflowStore } from './workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

// A step that gave an image on more than one output (NodeFrame, StepDisplay.pictures): the starless image and
// the stars of a star remover, an image and its model. With "Separate stars", which gives three.
describe('the pictures of a step with several outputs', () => {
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
  const choices = (id: string) => [...step(id).querySelectorAll<HTMLButtonElement>('.pictures button')];
  const picture = (id: string) => step(id).querySelector<HTMLImageElement>('a.image img');
  /** The steps named have been generated as they are now, with pictures of these outputs. */
  const generated = async (
    images: Readonly<Record<string, Readonly<Record<string, string>>>>,
    at = 2000,
    stretched: Readonly<Record<string, readonly string[]>> = {},
  ) => {
    const prints = fingerprints(flatten(store.document()));
    const event: GenerationEvent = {
      type: 'snapshot',
      now: at,
      generations: [
        {
          id: `g${at}`,
          path: ['node_3'],
          label: 'Separate stars',
          workflow: 'Test',
          status: 'completed',
          queuedAt: 1000,
          startedAt: 1000,
          finishedAt: at,
          error: null,
          steps: Object.entries(images).map(([id, pictures]) => ({
            id,
            label: id,
            tool: id,
            fingerprint: prints.get(id) ?? '',
            status: 'completed' as const,
            startedAt: 1000,
            finishedAt: at,
            message: null,
            images: pictures,
            ...(Object.hasOwn(stretched, id) ? { stretched: [...(stretched[id] ?? [])] } : {}),
          })),
        },
      ],
    };
    TestBed.inject(Generations).receive(JSON.stringify(event));
    await settle();
  };

  beforeEach(async () => {
    fakeBackend(() => undefined);
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    // files, one of them picked (node_2), its stars made smaller (node_3)
    store.apply(addStep('tool_app_files', { column: 0, row: 0 }));
    store.apply(addStep('tool_app_pick', { column: 1, row: 0 }));
    store.apply(addStep('tool_app_reducestars', { column: 2, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_files' }, { node: 'node_2', port: 'in_files' }));
    store.apply(connect({ node: 'node_2', port: 'out_image' }, { node: 'node_3', port: 'in_image' }));
    await settle();
  });

  it('shows the first, and the others one at a time on request', async () => {
    await generated({ node_2: { out_image: 'pick' }, node_3: { out_image: 'result', out_starless: 'starless', out_stars: 'stars' } });
    // a step with one picture has nothing to choose
    expect(choices('node_2')).toEqual([]);
    expect(picture('node_2')?.getAttribute('src')).toBe('/api/pictures/pick');

    const buttons = choices('node_3');
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(['Image', 'Starless', 'Stars']);
    expect(buttons.map((button) => button.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
    expect(buttons.every((button) => button.getAttribute('role') === 'radio' && button.type === 'button')).toBe(true);
    expect(step('node_3').querySelector('.pictures')?.getAttribute('role')).toBe('radiogroup');
    expect(picture('node_3')?.getAttribute('src')).toBe('/api/pictures/result');

    // the stars: their picture, and what a click on it opens; no edit is made
    const before = store.workflow();
    buttons[2]?.click();
    await settle();
    expect(picture('node_3')?.getAttribute('src')).toBe('/api/pictures/stars');
    expect(picture('node_3')?.getAttribute('alt')).toBe('Separate stars: Stars');
    expect(step('node_3').querySelector<HTMLAnchorElement>('a.image')?.getAttribute('href')).toBe('/api/pictures/stars/large');
    expect(choices('node_3').map((button) => button.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true']);
    expect(store.workflow()).toBe(before);

    // a run that no longer gave the stars: back to the first
    await generated({ node_2: { out_image: 'pick' }, node_3: { out_image: 'result2', out_starless: 'starless2' } }, 3000);
    expect(picture('node_3')?.getAttribute('src')).toBe('/api/pictures/result2');
    expect(choices('node_3').map((button) => button.textContent?.trim())).toEqual(['Image', 'Starless']);
  });

  it('goes on from one large picture to the step before or after with the arrow keys', async () => {
    await generated({ node_2: { out_image: 'pick' }, node_3: { out_image: 'result' } });
    // the dialog moves itself to the end of the page (Modal)
    const dialog = () => document.querySelector<HTMLElement>('dialog:has(.picture)');
    const shownLarge = () => dialog()?.querySelector('.picture img')?.getAttribute('src');
    const press = async (key: string) => {
      dialog()
        ?.querySelector('.view')
        ?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      await settle();
    };
    const buttons = () => [...(dialog()?.querySelectorAll<HTMLButtonElement>('header button.step') ?? [])];

    step('node_2').querySelector<HTMLAnchorElement>('a.image')?.click();
    await settle();
    expect(shownLarge()).toBe('/api/pictures/pick/large');
    // the files before it have no picture: nothing to go back to
    expect(buttons().map((button) => button.disabled)).toEqual([true, false]);
    await press('ArrowLeft');
    expect(shownLarge()).toBe('/api/pictures/pick/large');

    await press('ArrowRight');
    expect(document.querySelectorAll('dialog').length).toBe(1);
    expect(shownLarge()).toBe('/api/pictures/result/large');
    expect(buttons().map((button) => button.disabled)).toEqual([false, true]);
    await press('ArrowLeft');
    expect(shownLarge()).toBe('/api/pictures/pick/large');

    dialog()?.querySelector<HTMLButtonElement>('button.close')?.click();
    await settle();
    expect(dialog()).toBeNull();
  });

  it('says "Linear" on the picture of a linear image, which was stretched for the screen', async () => {
    const tag = (id: string) => step(id).querySelector<HTMLElement>('.linear span');
    await generated(
      { node_2: { out_image: 'pick' }, node_3: { out_image: 'result', out_starless: 'starless', out_stars: 'stars' } },
      2000,
      {
        node_2: ['out_image'],
        node_3: ['out_starless'],
      },
    );
    expect(tag('node_2')?.textContent).toBe('Linear');
    expect(tag('node_2')?.title).toContain('stretched for the screen');
    // of the picture shown: the image is not linear, the starless one is
    expect(tag('node_3')).toBeNull();
    choices('node_3')[1]?.click();
    await settle();
    expect(tag('node_3')?.textContent).toBe('Linear');
    // and shown large, beside its heading
    step('node_3').querySelector<HTMLAnchorElement>('a.image')?.click();
    await settle();
    expect(document.querySelector('dialog header .linear')?.textContent).toBe('Linear');
  });

  it('lists every output that gave a picture, in the order of the ports', async () => {
    await generated({ node_3: { out_stars: 'stars', out_image: 'result' } });
    const shown = TestBed.inject(StepStatuses).shown(['node_3']);
    expect(shown.image?.url).toBe('/api/pictures/result');
    expect(shown.pictures?.map((p) => [p.port, p.label, p.url])).toEqual([
      ['out_image', 'Image', '/api/pictures/result'],
      ['out_stars', 'Stars', '/api/pictures/stars'],
    ]);
  });
});
