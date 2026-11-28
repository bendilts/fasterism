import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import { toRgba } from '@fasterism/shared/picture/stretch';
import type { PictureStatistics, PictureValues, Stretch } from '@fasterism/shared/picture/values';
import { addStep as addStepOfSpan, connect, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import { Generations } from '../../../execution/generations';
import { fakeBackend } from '../../../files/fake-backend';
import { EditorPage } from '../../editor';
import { Selection } from '../../selection';
import { WorkflowStore } from '../../workflow-store';
import { throughMask } from '../masked';
import { PictureData } from '../picture-values';
import { fakeCanvas, fakePictureData, generatedEvent, type FakeCanvas, type GeneratedStep } from '../sketch-testing';
import { renderRemoveGreen, type RemoveGreenSettings } from './rmgreen';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

const statistics = (channels: number, stretch: Stretch | null): PictureStatistics => ({
  channels: Array.from({ length: channels }, () => ({ median: 0.3, mad: 0.1, minimum: 0, maximum: 1, mean: 0.35 })),
  stretch,
});

/** A stretched colour image of 2 by 2: two pixels with too much green, a grey, and one with little. */
const IMAGE: PictureValues = {
  width: 2,
  height: 2,
  channels: [Float32Array.from([0.2, 0.5, 0.1, 0.8]), Float32Array.from([0.9, 0.5, 0.6, 0.2]), Float32Array.from([0.3, 0.5, 0.2, 0.1])],
};
/** One that is still linear: the same colours, a hundredth as bright, shown through a screen stretch. */
const LINEAR: PictureValues = { width: 2, height: 2, channels: IMAGE.channels.map((channel) => channel.map((value) => value / 100)) };
const SCREEN: Stretch = { c0: 0.0005, m: 0.01, c1: 1 };
const GREY: PictureValues = { width: 2, height: 2, channels: [Float32Array.from([0.1, 0.2, 0.3, 0.4])] };
/** A greyscale mask of the same size: black, white, and two greys. */
const MASK: PictureValues = { width: 2, height: 2, channels: [Float32Array.from([0, 1, 0.5, 0.25])] };

/** The step's settings as each test starts: a mask type, which takes an amount. */
const DEFAULTS: RemoveGreenSettings = { type: 'maximumMask', amount: 1, preserveLightness: true };

/** The picture of an image as it arrives. */
const arriving = (image: PictureValues, stretch: Stretch | null = null): number[] => {
  const target = new Uint8ClampedArray(16);
  toRgba(image.channels, stretch, target);
  return [...target];
};
/** What the picture should be for these settings. */
const expected = (
  settings: RemoveGreenSettings,
  image = IMAGE,
  stretch: Stretch | null = null,
  mask?: PictureValues,
  inverted = false,
): number[] => {
  const after = image.channels.map((channel) => new Float32Array(channel.length));
  renderRemoveGreen(image.channels, settings, after);
  const target = new Uint8ClampedArray(16);
  toRgba(mask ? throughMask(image.channels, after, mask.channels, inverted) : after, stretch, target);
  return [...target];
};

describe('the Remove green noise step', () => {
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
  const body = () => page.querySelector<HTMLElement>('[data-node="node_2"] app-remove-green-step');
  const one = <E extends Element = HTMLElement>(selector: string): E => {
    const element = body()?.querySelector<E>(selector);
    if (!element) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  /** A control of a setting, by the setting's name. */
  const control = <E extends Element>(label: string, selector: string): E => {
    const fields = [...(body()?.querySelectorAll<HTMLElement>(':scope > app-field') ?? [])];
    const found = fields.find((candidate) => candidate.querySelector('.name')?.textContent.trim() === label)?.querySelector<E>(selector);
    if (!found) throw new Error(`no ${selector} for ${label}`);
    return found;
  };
  const slider = () => control<HTMLInputElement>('Amount', 'input[type="range"]');
  const params = (): Record<string, unknown> => ({ ...store.workflow().graph.nodes['node_2']?.params });
  const move = async (input: HTMLInputElement | HTMLSelectElement, value: string, ...events: string[]) => {
    input.value = value;
    for (const type of events) input.dispatchEvent(new Event(type, { bubbles: true }));
    await settle();
  };
  const preview = () => body()?.querySelector<HTMLElement>('.preview') ?? null;
  const warning = () => preview()?.querySelector('.warning')?.textContent.trim();
  const flip = (which: 'before' | 'after') => one<HTMLButtonElement>(`.preview .flip button.${which}`);
  /** The steps before have been generated as they are now: node_1 gave this image, and node_3 (if it is there) the mask. */
  const generate = async (image = 'abc', now = 2000) => {
    const prints = fingerprints(flatten(store.document()));
    const steps: GeneratedStep[] = [{ node: 'node_1', fingerprint: prints.get('node_1') ?? '', image }];
    if (store.document().graph.nodes['node_3']) steps.push({ node: 'node_3', fingerprint: prints.get('node_3') ?? '', image: 'mask' });
    TestBed.inject(Generations).receive(JSON.stringify(generatedEvent(steps, now)));
    await settle();
  };
  /** Lets the picture be drawn. */
  const draw = async () => {
    await settle();
    canvas.frame();
    await settle();
  };
  /** Uses the step, which opens its preview. */
  const open = async () => {
    slider().dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await draw();
  };
  const last = () => canvas.put.at(-1)?.data;

  beforeEach(async () => {
    fakeBackend(() => undefined);
    canvas = fakeCanvas();
    asked = [];
    const pictures = fakePictureData(
      {
        '/api/pictures/abc': { values: IMAGE, statistics: statistics(3, null) },
        '/api/pictures/linear': { values: LINEAR, statistics: statistics(3, SCREEN) },
        '/api/pictures/grey': { values: GREY, statistics: statistics(1, null) },
        '/api/pictures/mask': { values: MASK, statistics: statistics(1, null) },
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
    store.apply(addStep('tool_siril_rmgreen', { column: 1, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_image' }));
    store.apply(setParam('node_2', 'type', 'maximumMask'));
    await settle();
  });

  afterEach(() => canvas.restore());

  it('shows the three settings of the step, the amount as a slider with its exact value, for every type', async () => {
    const names = () => [...(body()?.querySelectorAll(':scope > app-field .name') ?? [])].map((name) => name.textContent.trim());
    expect(names()).toEqual(['Protection type', 'Amount', 'Preserve lightness']);
    expect([slider().min, slider().max, slider().value]).toEqual(['0', '1', '1']);
    expect(control<HTMLInputElement>('Amount', 'input[type="number"]').value).toBe('1');
    expect(control<HTMLSelectElement>('Protection type', 'select').value).toBe('maximumMask');
    expect(control<HTMLInputElement>('Preserve lightness', 'input[type="checkbox"]').checked).toBe(true);
    // (Siril applies a neutral type in full: the step blends by the amount)
    store.apply(setParam('node_2', 'type', 'averageNeutral'));
    await settle();
    expect(names()).toEqual(['Protection type', 'Amount', 'Preserve lightness']);
  });

  it('changes the amount when the slider is let go, as one edit', async () => {
    const before = store.undoLabel();
    await move(slider(), '0.5', 'input');
    expect(params()['amount']).toBe(1);
    expect(control<HTMLInputElement>('Amount', 'input[type="number"]').value).toBe('0.5');
    expect(store.undoLabel()).toBe(before);
    await move(slider(), '0.4', 'input', 'change');
    expect(params()['amount']).toBe(0.4);
    expect(store.undoLabel()).toBe('Change Amount');
  });

  it('opens the preview once the step is used, and says what is missing while nothing arrives', async () => {
    selection.set(['node_2'], []);
    await settle();
    expect(preview()).toBeNull();
    selection.clear();
    await open();
    expect([...selection.nodes()]).toEqual(['node_2']);
    expect(preview()?.textContent).toContain('no picture of the image arriving here yet');
    await generate();
    expect(preview()?.querySelector('app-remove-green-preview')).not.toBeNull();
    selection.clear();
    await settle();
    expect(preview()).toBeNull();
  });

  it('draws the image with the green taken out, following the amount as it is dragged and every other setting', async () => {
    await generate();
    await open();
    expect(asked).toContain('whole of /api/pictures/abc');
    expect(canvas.put.at(-1)).toMatchObject({ width: 2, height: 2 });
    expect(last()).toEqual(expected(DEFAULTS));
    expect(last()).not.toEqual(arriving(IMAGE));

    await move(slider(), '0.5', 'input');
    await draw();
    expect(params()['amount']).toBe(1);
    expect(last()).toEqual(expected({ ...DEFAULTS, amount: 0.5 }));
    await move(slider(), '0.5', 'change');
    await draw();

    await move(control<HTMLSelectElement>('Protection type', 'select'), 'additiveMask', 'change');
    await draw();
    expect(params()['type']).toBe('additiveMask');
    expect(last()).toEqual(expected({ ...DEFAULTS, amount: 0.5, type: 'additiveMask' }));

    control<HTMLInputElement>('Preserve lightness', 'input[type="checkbox"]').click();
    await draw();
    expect(params()['preserveLightness']).toBe(false);
    expect(last()).toEqual(expected({ amount: 0.5, type: 'additiveMask', preserveLightness: false }));

    // a neutral type follows the amount too: Siril's result blended with the image arriving
    await move(control<HTMLSelectElement>('Protection type', 'select'), 'averageNeutral', 'change');
    await move(slider(), '0.3', 'input');
    await draw();
    expect(last()).toEqual(expected({ amount: 0.3, type: 'averageNeutral', preserveLightness: false }));
    expect(last()).not.toEqual(expected({ amount: 1, type: 'averageNeutral', preserveLightness: false }));
  });

  it('flips between before and after with the buttons, which stay where they are put, and while the picture is held', async () => {
    await generate();
    await open();
    expect([flip('after').getAttribute('aria-pressed'), flip('before').getAttribute('aria-pressed')]).toEqual(['true', 'false']);

    flip('before').click();
    await draw();
    expect([flip('after').getAttribute('aria-pressed'), flip('before').getAttribute('aria-pressed')]).toEqual(['false', 'true']);
    expect(last()).toEqual(arriving(IMAGE));
    expect(preview()?.textContent).toContain('Showing the image as it arrives.');
    // a setting changed meanwhile does not bring the result back by itself
    store.apply(setParam('node_2', 'amount', 0.3));
    await draw();
    expect(last()).toEqual(arriving(IMAGE));

    flip('after').click();
    await draw();
    expect(last()).toEqual(expected({ ...DEFAULTS, amount: 0.3 }));
    expect(preview()?.textContent).not.toContain('Showing the image as it arrives.');

    one('.preview canvas').dispatchEvent(new Event('pointerdown'));
    await draw();
    expect(last()).toEqual(arriving(IMAGE));
    expect(preview()?.textContent).toContain('As it arrives.');
    one('.preview canvas').dispatchEvent(new Event('pointerup'));
    await draw();
    expect(last()).toEqual(expected({ ...DEFAULTS, amount: 0.3 }));
  });

  it('works on the real values of a linear image, and puts the screen stretch on last, before and after alike', async () => {
    await generate('linear');
    await open();
    expect(last()).toEqual(expected(DEFAULTS, LINEAR, SCREEN));
    // not what taking the green out of the stretched picture would give
    expect(last()).not.toEqual(expected(DEFAULTS, IMAGE));
    flip('before').click();
    await draw();
    expect(last()).toEqual(arriving(LINEAR, SCREEN));
  });

  it('applies the mask that arrives, and says so when there is no picture of it yet', async () => {
    // (a step that is not worked out live in place of generating it, as a curves step would be: live-arriving.ts)
    store.apply(addStep('tool_siril_crop', { column: 0, row: 1 }));
    // (a step that is not node_1 over again: that one would count as generated with it)
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_3', port: 'in_image' }));
    store.apply(connect({ node: 'node_3', port: 'out_image' }, { node: 'node_2', port: 'in_mask' }));
    await settle();
    // only the image has been generated
    const prints = fingerprints(flatten(store.document()));
    TestBed.inject(Generations).receive(
      JSON.stringify(generatedEvent([{ node: 'node_1', fingerprint: prints.get('node_1') ?? '', image: 'abc' }])),
    );
    await settle();
    await open();
    expect(warning()).toContain('A mask is connected, but there is no picture of it yet');
    expect(last()).toEqual(expected(DEFAULTS));

    await generate();
    await draw();
    expect(asked).toContain('whole of /api/pictures/mask');
    expect(warning()).toBeUndefined();
    expect(last()).toEqual(expected(DEFAULTS, IMAGE, null, MASK));
    expect(last()).not.toEqual(expected(DEFAULTS));
    expect(preview()?.textContent).toContain('With the mask that arrives applied.');

    // the step's Invert mask: the sketch applies the mask the other way round, as the step will
    store.apply(setParam('node_2', 'invertMask', true));
    await settle();
    await draw();
    expect(last()).toEqual(expected(DEFAULTS, IMAGE, null, MASK, true));
    expect(last()).not.toEqual(expected(DEFAULTS, IMAGE, null, MASK));
    expect(preview()?.textContent).toContain('With the mask that arrives applied, inverted.');
  });

  it('says that the step does not take a greyscale image, and shows it as it is', async () => {
    await generate('grey');
    await open();
    expect(warning()).toContain('This image is greyscale (one channel): there is no green to remove from it');
    expect(last()).toEqual(arriving(GREY));
  });
});
