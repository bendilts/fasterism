import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import { toRgba } from '@fasterism/shared/picture/stretch';
import { HISTOGRAM_BINS, type PictureHistogram, type PictureStatistics, type PictureValues } from '@fasterism/shared/picture/values';
import { addStep as addStepOfSpan, connect, groupSteps, promoteSetting, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import type { NodeId } from '@fasterism/shared/workflow/ids';
import { Generations } from '../../../execution/generations';
import { fakeBackend } from '../../../files/fake-backend';
import { EditorPage } from '../../editor';
import { Selection } from '../../selection';
import { WorkflowStore } from '../../workflow-store';
import { throughMask } from '../masked';
import { PictureData } from '../picture-values';
import { fakeCanvas, fakePictureData, generatedEvent, type FakeCanvas, type GeneratedStep } from '../sketch-testing';
import { arcsinhStretch, type ArcsinhSettings } from './arcsinh';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

/** A linear colour image of 2 by 2: a bright grey, a faint colour, a bright colour, a fainter grey. */
const IMAGE: PictureValues = {
  width: 2,
  height: 2,
  channels: [
    Float32Array.from([0.4, 0.002, 0.3, 0.0005]),
    Float32Array.from([0.4, 0.004, 0.01, 0.0005]),
    Float32Array.from([0.4, 0.001, 0.2, 0.0005]),
  ],
};
/** Of the whole image. */
const STATISTICS: PictureStatistics = {
  channels: [0, 1, 2].map(() => ({ median: 0.002, mad: 0.0005, minimum: 0, maximum: 0.5, mean: 0.003 })),
  stretch: { c0: 0.0002, m: 0.01, c1: 1 },
};
/** A histogram with these counts at these levels, and nothing elsewhere. */
const levels = (counts: Readonly<Record<number, number>>): Uint32Array => {
  const channel = new Uint32Array(HISTOGRAM_BINS);
  for (const [level, count] of Object.entries(counts)) channel[Number(level)] = count;
  return channel;
};
/** A hundred pixels: a black point of 0.002 (level 131) is above 40 of the red ones, none of the green and 50 of the blue. */
const HISTOGRAM: PictureHistogram = {
  bins: HISTOGRAM_BINS,
  channels: [levels({ 0: 10, 66: 30, 1000: 60 }), levels({ 200: 100 }), levels({ 100: 50, 300: 50 })],
};
/** A greyscale mask of the same size: black, white, and two greys. */
const MASK: PictureValues = { width: 2, height: 2, channels: [Float32Array.from([0, 1, 0.5, 0.25])] };
const MASK_STATISTICS: PictureStatistics = { channels: [{ median: 0.4, mad: 0.2, minimum: 0, maximum: 1, mean: 0.44 }], stretch: null };

/** A greyscale image with nothing above 0.1. */
const DIM: PictureValues = { width: 2, height: 2, channels: [Float32Array.from([0.1, 0.05, 0.02, 0.01])] };
const DIM_STATISTICS: PictureStatistics = {
  channels: [{ median: 0.03, mad: 0.01, minimum: 0.01, maximum: 0.1, mean: 0.04 }],
  stretch: null,
};

const DEFAULTS: ArcsinhSettings = { stretch: 1, blackPoint: 0, human: false };

/** What the picture should be for these settings: the stretched values as they are. */
const expected = (settings: ArcsinhSettings, mask?: PictureValues, inverted = false): number[] => {
  const target = new Uint8ClampedArray(16);
  const { channels } = arcsinhStretch(IMAGE.channels, settings);
  toRgba(mask ? throughMask(IMAGE.channels, channels, mask.channels, inverted) : channels, null, target);
  return [...target];
};

describe('the Arcsinh stretch step', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;
  let selection: Selection;
  let canvas: FakeCanvas;
  let asked: string[];

  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    }
  };
  const body = () => page.querySelector<HTMLElement>('[data-node="node_2"] app-arcsinh-step');
  const one = <E extends Element = HTMLElement>(selector: string): E => {
    const element = body()?.querySelector<E>(selector);
    if (!element) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  const slider = (label: 'Stretch' | 'Black point') =>
    one<HTMLInputElement>(`app-scaled-slider input[type="range"][aria-label^="${label},"]`);
  /** The box with the exact value of a setting, by the setting's place among the step's. */
  const box = (label: 'Stretch' | 'Black point') => {
    const fields = [...(body()?.querySelectorAll<HTMLElement>(':scope > app-field') ?? [])];
    const name = label === 'Black point' ? 'Black point offset' : label;
    const field = fields.find((candidate) => candidate.querySelector('.name')?.textContent.trim() === name);
    const input = field?.querySelector<HTMLInputElement>('input[type="number"]');
    if (!input) throw new Error(`no box for ${label}`);
    return input;
  };
  const check = (label: string) => {
    const fields = [...(body()?.querySelectorAll<HTMLElement>(':scope > app-field') ?? [])];
    const input = fields
      .find((candidate) => candidate.querySelector('.name')?.textContent.trim() === label)
      ?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (!input) throw new Error(`no checkbox for ${label}`);
    return input;
  };
  const params = (): Record<string, unknown> => ({ ...store.workflow().graph.nodes['node_2']?.params });
  const move = async (input: HTMLInputElement, value: string, ...events: string[]) => {
    input.value = value;
    for (const type of events) input.dispatchEvent(new Event(type, { bubbles: true }));
    await settle();
  };
  const preview = () => body()?.querySelector<HTMLElement>('.preview') ?? null;
  const warning = () => preview()?.querySelector('.warning')?.textContent.trim();
  /** The steps before have been generated as they are now: node_1 gave the image, and node_3 (if it is there) the mask. */
  const generate = async (image = 'abc') => {
    const prints = fingerprints(flatten(store.document()));
    const steps: GeneratedStep[] = [{ node: 'node_1', fingerprint: prints.get('node_1') ?? '', image }];
    if (store.document().graph.nodes['node_3']) steps.push({ node: 'node_3', fingerprint: prints.get('node_3') ?? '', image: 'mask' });
    TestBed.inject(Generations).receive(JSON.stringify(generatedEvent(steps)));
    await settle();
  };
  /** Uses the step, which opens its preview, and lets the picture be drawn. */
  const open = async () => {
    slider('Stretch').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
    canvas.frame();
    await settle();
  };
  const last = () => canvas.put.at(-1)?.data;

  beforeEach(async () => {
    fakeBackend(() => undefined);
    canvas = fakeCanvas();
    asked = [];
    const pictures = fakePictureData(
      {
        '/api/pictures/abc': { values: IMAGE, statistics: STATISTICS, histogram: HISTOGRAM },
        '/api/pictures/mask': { values: MASK, statistics: MASK_STATISTICS },
        '/api/pictures/dim': { values: DIM, statistics: DIM_STATISTICS },
      },
      asked,
    );
    await TestBed.configureTestingModule({
      imports: [EditorPage],
      providers: [{ provide: PictureData, useValue: pictures }],
    }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    selection = TestBed.inject(Selection);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    store.apply(addStep('tool_app_curves', { column: 0, row: 0 }));
    store.apply(addStep('tool_siril_asinh', { column: 1, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_image' }));
    await settle();
  });

  afterEach(() => canvas.restore());

  it("has the slider of each of the two settings on that setting's row, between its name and its box", async () => {
    await settle();
    for (const label of ['Stretch', 'Black point'] as const) {
      const row = slider(label).closest('app-field');
      expect(row?.querySelector('.name')?.textContent.trim()).toBe(label === 'Black point' ? 'Black point offset' : label);
      expect(slider(label).closest('.slider')?.querySelector(':scope > input[type="number"]')).toBe(box(label));
      expect(row?.querySelector('.row')?.classList.contains('wide')).toBe(true);
    }
    // nothing of a slider is left on a row of its own
    expect(body()?.querySelectorAll(':scope > app-scaled-slider')).toHaveLength(0);
  });

  it('shows every setting of the step, and a slider on the row of each of the two that decide the result', () => {
    const names = [...(body()?.querySelectorAll(':scope > app-field .name') ?? [])].map((name) => name.textContent.trim());
    expect(names).toEqual(['Stretch', 'Black point offset', 'Luminance weighted as the eye sees (-human)']);
    expect([box('Stretch').value, box('Black point').value]).toEqual(['1', '0']);
    expect([slider('Stretch').value, slider('Black point').value]).toEqual(['0', '0']);
    expect([slider('Stretch').min, slider('Stretch').max, slider('Stretch').step]).toEqual(['0', '1000', '1']);
    // what assistive technology is told is the value, not the place of the thumb
    expect(slider('Stretch').getAttribute('aria-valuetext')).toBe('1');
  });

  it('has the stretch on a logarithmic slider: followed while dragged, one edit when let go', async () => {
    const before = store.undoLabel();
    await move(slider('Stretch'), '500', 'input');
    // half way is the square root of the range; nothing is in the workflow while it is dragged
    expect(box('Stretch').value).toBe('31.62');
    expect(params()['stretch']).toBe(1);
    expect(store.undoLabel()).toBe(before);
    await move(slider('Stretch'), '750', 'input', 'change');
    expect(params()['stretch']).toBe(177.83);
    expect(store.undoLabel()).toBe('Change Stretch');
    expect(slider('Stretch').getAttribute('aria-valuetext')).toBe('177.83');

    // a number typed moves the thumb to its place
    await move(box('Stretch'), '100', 'change');
    expect(params()['stretch']).toBe(100);
    expect(slider('Stretch').value).toBe('667');
    // and so does an undo
    store.undo();
    await settle();
    expect([box('Stretch').value, slider('Stretch').value]).toEqual(['177.83', '750']);
  });

  it('lets the keys step through places that give the same value, and makes no edit of them', async () => {
    await move(slider('Stretch'), '1', 'input', 'change');
    expect(params()['stretch']).toBe(1.01);
    const document = store.document();
    // the next place is 1.01 as well: the thumb stays where the key put it, and nothing is changed
    await move(slider('Stretch'), '2', 'input', 'change');
    expect(slider('Stretch').value).toBe('2');
    expect(params()['stretch']).toBe(1.01);
    expect(store.document()).toBe(document);
    await move(slider('Stretch'), '3', 'input', 'change');
    expect(params()['stretch']).toBe(1.02);
  });

  it('has the black point on a slider that is finer towards black', async () => {
    await move(slider('Black point'), '250', 'input');
    expect(box('Black point').value).toBe('0.003125');
    expect(params()['blackPoint']).toBe(0);
    await move(slider('Black point'), '500', 'input', 'change');
    expect(params()['blackPoint']).toBe(0.025);
    expect(store.undoLabel()).toBe('Change Black point offset');
    await move(box('Black point'), '0.2', 'change');
    expect(slider('Black point').value).toBe('1000');
    await move(box('Black point'), '0.0002', 'change');
    expect(slider('Black point').value).toBe('100');
  });

  it('opens the preview once the step is used, and says what is missing while nothing arrives', async () => {
    selection.set(['node_2'], []);
    await settle();
    expect(preview()).toBeNull();
    expect(asked).toEqual([]);
    selection.clear();
    await open();
    expect([...selection.nodes()]).toEqual(['node_2']);
    expect(preview()?.textContent).toContain('no picture of the image arriving here yet');
    expect(body()?.querySelector('.clipped')).toBeNull();

    await generate();
    expect(preview()?.querySelector('app-arcsinh-preview')).not.toBeNull();
    selection.clear();
    await settle();
    expect(preview()).toBeNull();
  });

  it('draws the stretched image from the real values, as it is, and follows a slider while it is dragged', async () => {
    store.apply(setParam('node_2', 'stretch', 50));
    await generate();
    await open();
    expect(asked).toContain('whole of /api/pictures/abc');
    expect(canvas.put.at(-1)).toMatchObject({ width: 2, height: 2 });
    expect(last()).toEqual(expected({ ...DEFAULTS, stretch: 50 }));
    expect(last()).not.toEqual(expected({ ...DEFAULTS, stretch: 1 }));

    await move(slider('Stretch'), '1000', 'input');
    canvas.frame();
    expect(params()['stretch']).toBe(50);
    expect(last()).toEqual(expected({ ...DEFAULTS, stretch: 1000 }));
    await move(slider('Black point'), '200', 'input', 'change');
    canvas.frame();
    // (the stretch was never let go: its sketch went when the other slider was taken)
    expect(last()).toEqual(expected({ ...DEFAULTS, stretch: 50, blackPoint: 0.0016 }));

    // held, the image as it arrives: through its screen stretch
    one('.preview canvas').dispatchEvent(new Event('pointerdown'));
    await settle();
    canvas.frame();
    const arriving = new Uint8ClampedArray(16);
    toRgba(IMAGE.channels, STATISTICS.stretch, arriving);
    expect(last()).toEqual([...arriving]);
    expect(preview()?.textContent).toContain('As it arrives, with its screen stretch.');
  });

  it('warns when highlights are cut off at white, and weighs the channels as the eye does when told to', async () => {
    await generate();
    await open();
    await settle();
    // a stretch of 1 takes nothing of this image above white
    expect(warning()).toBeUndefined();

    store.apply(setParam('node_2', 'stretch', 300));
    await settle();
    canvas.frame();
    await settle();
    // the bright pixel that is not grey: its red goes above 1
    expect(warning()).toContain('Highlights are clipped: 25.0% of the picture has a channel cut off at white');
    expect(warning()).toContain('Lower the stretch');
    expect(last()).toEqual(expected({ ...DEFAULTS, stretch: 300 }));

    check('Luminance weighted as the eye sees (-human)').click();
    await settle();
    canvas.frame();
    await settle();
    expect(params()['human']).toBe(true);
    expect(last()).toEqual(expected({ ...DEFAULTS, stretch: 300, human: true }));
    expect(last()).not.toEqual(expected({ ...DEFAULTS, stretch: 300 }));
  });

  it('gives black where the black point is above every pixel of the image', async () => {
    store.apply(setParam('node_2', 'blackPoint', 0.15));
    await generate('dim');
    await open();
    await settle();
    expect(warning()).toBeUndefined();
    expect(last()).toEqual([0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255]);
  });

  it('says how much of the whole image the black point clips, from its histogram', async () => {
    await generate();
    expect(asked.some((what) => what.startsWith('histogram'))).toBe(false);
    await open();
    expect(asked).toContain('histogram of /api/pictures/abc');
    expect(one('.clipped').textContent.trim()).toBe('The black point cuts nothing off at black.');
    store.apply(setParam('node_2', 'blackPoint', 0.002));
    await settle();
    expect(one('.clipped').textContent.trim()).toBe('The black point cuts off at black: 40.0% of red, none of green, 50.0% of blue.');
    // while the slider is dragged, too
    await move(slider('Black point'), '0', 'input');
    expect(one('.clipped').textContent.trim()).toBe('The black point cuts nothing off at black.');
  });

  it('applies the mask that arrives, and says so when there is no picture of it yet', async () => {
    // (a step that is not worked out live in place of generating it, as a curves step would be: live-arriving.ts)
    store.apply(addStep('tool_siril_crop', { column: 0, row: 1 }));
    // (a step that is not node_1 over again: that one would count as generated with it)
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_3', port: 'in_image' }));
    store.apply(connect({ node: 'node_3', port: 'out_image' }, { node: 'node_2', port: 'in_mask' }));
    store.apply(setParam('node_2', 'stretch', 50));
    await settle();
    // only the image has been generated
    const prints = fingerprints(flatten(store.document()));
    TestBed.inject(Generations).receive(
      JSON.stringify(generatedEvent([{ node: 'node_1', fingerprint: prints.get('node_1') ?? '', image: 'abc' }])),
    );
    await settle();
    await open();
    await settle();
    expect(warning()).toContain('A mask is connected, but there is no picture of it yet');
    expect(last()).toEqual(expected({ ...DEFAULTS, stretch: 50 }));

    await generate();
    canvas.frame();
    await settle();
    expect(asked).toContain('whole of /api/pictures/mask');
    // (what is left of the warning is the highlights, which this stretch clips)
    expect(warning()).not.toContain('A mask is connected');
    expect(last()).toEqual(expected({ ...DEFAULTS, stretch: 50 }, MASK));
    expect(last()).not.toEqual(expected({ ...DEFAULTS, stretch: 50 }));
    expect(preview()?.textContent).toContain('With the mask that arrives applied.');

    // the step's Invert mask: the sketch applies the mask the other way round, as the step will
    store.apply(setParam('node_2', 'invertMask', true));
    await settle();
    canvas.frame();
    await settle();
    expect(last()).toEqual(expected({ ...DEFAULTS, stretch: 50 }, MASK, true));
    expect(last()).not.toEqual(expected({ ...DEFAULTS, stretch: 50 }, MASK));
    expect(preview()?.textContent).toContain('With the mask that arrives applied, inverted.');
  });

  it('brings its preview along to a composite that shows one of its settings', async () => {
    store.apply(addStep('tool_app_curves', { column: 2, row: 0 }));
    store.apply(connect({ node: 'node_2', port: 'out_image' }, { node: 'node_3', port: 'in_image' }));
    store.apply(setParam('node_2', 'stretch', 50));
    store.apply(groupSteps(['node_2', 'node_3']));
    const made = Object.entries(store.document().graph.nodes).find(([, step]) => step.tool === 'tool_app_composite');
    const composite = made?.[0] as NodeId;
    store.apply(promoteSetting(composite, { node: 'node_2', field: 'stretch' }, 'Stretch'));
    await generate();
    const host = () => page.querySelector<HTMLElement>('app-composite-step');
    expect(host()?.querySelector('.preview')).toBeNull();

    host()
      ?.querySelector('app-field')
      ?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
    canvas.frame();
    await settle();
    // the step's own preview, and nothing else of it: the setting is the composite's to show
    expect(host()?.querySelector('app-arcsinh-step')?.classList).toContain('preview-only');
    expect(host()?.querySelector('.preview app-arcsinh-preview')).not.toBeNull();
    expect(last()).toEqual(expected({ ...DEFAULTS, stretch: 50 }));
    // what the black point clips is said under the picture there, the slider it stands under being out of sight
    expect(host()?.querySelector('.preview')?.textContent).toContain('The black point cuts nothing off at black.');

    // a change made on the composite is followed
    const shown = host()?.querySelector<HTMLInputElement>(':scope > app-field input[type="number"]');
    if (!shown) throw new Error('the composite does not show the setting');
    await move(shown, '300', 'change');
    canvas.frame();
    expect(last()).toEqual(expected({ ...DEFAULTS, stretch: 300 }));
  });
});
