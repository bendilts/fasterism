import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import { toRgba } from '@fasterism/shared/picture/stretch';
import { HISTOGRAM_BINS, type PictureHistogram, type PictureStatistics, type PictureValues } from '@fasterism/shared/picture/values';
import { autoStretchOf, ghsSettingsOf } from '@fasterism/shared/tool/ghs';
import { addStep as addStepOfSpan, connect, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import { Generations } from '../../../execution/generations';
import { fakeBackend } from '../../../files/fake-backend';
import { EditorPage } from '../../editor';
import { Selection } from '../../selection';
import { WorkflowStore } from '../../workflow-store';
import { PictureData } from '../picture-values';
import { fakeCanvas, fakePictureData, generatedEvent, type FakeCanvas } from '../sketch-testing';
import { ghsPixels } from './ghs-render';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

/** A linear colour image of 2 by 2: a bright grey, a faint colour, a bright colour, the sky. */
const IMAGE: PictureValues = {
  width: 2,
  height: 2,
  channels: [
    Float32Array.from([0.4, 0.004, 0.3, 0.001]),
    Float32Array.from([0.4, 0.006, 0.01, 0.001]),
    Float32Array.from([0.4, 0.002, 0.2, 0.001]),
  ],
};
const STATISTICS: PictureStatistics = {
  channels: [0, 1, 2].map(() => ({ median: 0.001, mad: 0.0001, minimum: 0, maximum: 0.5, mean: 0.003 })),
  stretch: { c0: 0.0002, m: 0.01, c1: 1 },
};
/** A sky at level 66 (0.001) and a little brighter, and a few stars: all of it in the first hundredth but the stars. */
const levels = (counts: Readonly<Record<number, number>>): Uint32Array => {
  const channel = new Uint32Array(HISTOGRAM_BINS);
  for (const [level, count] of Object.entries(counts)) channel[Number(level)] = count;
  return channel;
};
const HISTOGRAM: PictureHistogram = {
  bins: HISTOGRAM_BINS,
  channels: [0, 1, 2].map(() => levels({ 66: 900, 131: 90, 30000: 10 })),
};

const expected = (params: Readonly<Record<string, unknown>>): number[] => {
  const target = new Uint8ClampedArray(16);
  toRgba(ghsPixels(IMAGE.channels, ghsSettingsOf(params)).channels, null, target);
  return [...target];
};

/** A box that answers getBoundingClientRect as if it were laid out: jsdom lays nothing out. */
const laidOut = (element: Element, width: number, height: number): void => {
  Object.defineProperty(element, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ left: 0, top: 0, right: width, bottom: height, width, height, x: 0, y: 0, toJSON: () => ({}) }),
  });
};

/** What the switch of the automatic stretch is called. */
const AUTOMATIC = 'Automatic stretch (the sky to the target background)';

describe('the generalised hyperbolic stretch step', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;
  let selection: Selection;
  let canvas: FakeCanvas;

  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    }
  };
  const body = () => page.querySelector<HTMLElement>('[data-node="node_2"] app-ghs-step');
  const one = <E extends Element = HTMLElement>(selector: string): E => {
    const element = body()?.querySelector<E>(selector);
    if (!element) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  const names = () => [...(body()?.querySelectorAll(':scope > app-field .name') ?? [])].map((name) => name.textContent.trim());
  const slider = (label: string) => one<HTMLInputElement>(`app-scaled-slider input[type="range"][aria-label^="${label}"]`);
  const box = (label: string) => {
    const fields = [...(body()?.querySelectorAll<HTMLElement>(':scope > app-field') ?? [])];
    const input = fields
      .find((candidate) => candidate.querySelector('.name')?.textContent.trim() === label)
      ?.querySelector<HTMLInputElement>('input[type="number"]');
    if (!input) throw new Error(`no box for ${label}`);
    return input;
  };
  const params = (): Record<string, unknown> => ({ ...store.workflow().graph.nodes['node_2']?.params });
  const move = async (input: HTMLInputElement, value: string, ...events: string[]) => {
    input.value = value;
    for (const type of events) input.dispatchEvent(new Event(type, { bubbles: true }));
    await settle();
  };
  const marker = (id: string) => one(`.marker[data-marker="${id}"]`);
  const preview = () => body()?.querySelector<HTMLElement>('.preview') ?? null;
  const generate = async () => {
    const prints = fingerprints(flatten(store.document()));
    TestBed.inject(Generations).receive(
      JSON.stringify(generatedEvent([{ node: 'node_1', fingerprint: prints.get('node_1') ?? '', image: 'abc' }])),
    );
    await settle();
  };
  const open = async () => {
    slider('Stretch strength').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
    canvas.frame();
    await settle();
  };

  beforeEach(async () => {
    fakeBackend(() => undefined);
    canvas = fakeCanvas();
    const pictures = fakePictureData({ '/api/pictures/abc': { values: IMAGE, statistics: STATISTICS, histogram: HISTOGRAM } }, []);
    await TestBed.configureTestingModule({
      imports: [EditorPage],
      providers: [{ provide: PictureData, useValue: pictures }],
    }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    selection = TestBed.inject(Selection);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    store.apply(addStep('tool_app_curves', { column: 0, row: 0 }));
    store.apply(addStep('tool_siril_ght', { column: 1, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_image' }));
    await settle();
  });

  afterEach(() => canvas.restore());

  it("has the slider of a setting on that setting's row, between its name and its box", async () => {
    await settle();
    for (const [label, slid] of [
      ['Strength (D)', 'Stretch strength'],
      ['Symmetry point (SP)', 'Symmetry point'],
    ] as const) {
      expect(slider(slid).closest('app-field')?.querySelector('.name')?.textContent.trim()).toBe(label);
      expect(slider(slid).closest('.slider')?.querySelector(':scope > input[type="number"]')).toBe(box(label));
    }
    // a level is written with six decimals: its box is the wider one
    expect(box('Symmetry point (SP)').classList.contains('long')).toBe(true);
    expect(box('Strength (D)').classList.contains('long')).toBe(false);
    expect(body()?.querySelectorAll(':scope > app-scaled-slider')).toHaveLength(0);
  });

  it('shows the settings of the stretch and colour model chosen, the level settings with sliders', async () => {
    expect(names()).toEqual([
      'Stretch',
      'Automatic stretch (the sky to the target background)',
      'Strength (D)',
      'Intensity (B)',
      'Symmetry point (SP)',
      'Linear below (LP)',
      'Linear above (HP)',
      'Colour model',
      'Channels',
    ]);
    expect(slider('Symmetry point').getAttribute('aria-valuetext')).toBe('0');
    expect([...body()!.querySelectorAll('.marker')].map((m) => m.getAttribute('data-marker'))).toEqual([
      'symmetryPoint',
      'shadowsLinearTo',
      'highlightsLinearFrom',
    ]);

    store.apply(setParam('node_2', 'colourModel', 'even'));
    await settle();
    // what is done above white is a question of a stretch of the luminance
    expect(names()).toContain('Above white (clip mode)');
    // the saturation takes every channel
    store.apply(setParam('node_2', 'colourModel', 'sat'));
    await settle();
    expect(names()).not.toContain('Channels');
    expect(names()).not.toContain('Above white (clip mode)');

    store.apply(setParam('node_2', 'stretch', 'linstretch'));
    store.apply(setParam('node_2', 'colourModel', 'independent'));
    await settle();
    expect(names()).toEqual(['Stretch', 'Automatic black point', 'Black point (BP)', 'Colour model', 'Channels']);
    expect([...body()!.querySelectorAll('.marker')].map((m) => m.getAttribute('data-marker'))).toEqual(['blackPoint']);
    expect(one<HTMLButtonElement>('button[aria-pressed]').disabled).toBe(true);
  });

  it('follows a slider while it is dragged and makes one edit when it is let go', async () => {
    const before = store.undoLabel();
    await move(slider('Symmetry point'), '100', 'input');
    expect(box('Symmetry point (SP)').value).toBe('0.001');
    expect(params()['symmetryPoint']).toBe(0);
    expect(store.undoLabel()).toBe(before);
    await move(slider('Symmetry point'), '200', 'input', 'change');
    expect(params()['symmetryPoint']).toBe(0.008);
    expect(store.undoLabel()).toBe('Change Symmetry point (SP)');
    // (half way along is a quarter of what Siril takes, 10)
    await move(slider('Stretch strength'), '500', 'input', 'change');
    expect(params()['strength']).toBe(2.5);
  });

  it('keeps the place a marker on the axis was dragged to, as one edit when it is let go', async () => {
    store.apply(setParam('node_2', 'stretch', 'linstretch'));
    store.apply(setParam('node_2', 'blackPoint', 0.000455));
    await settle();
    const track = one('.track');
    laidOut(track, 1000, 20);
    const before = store.undoLabel();
    // away from every handle: the nearest marker, the black point, comes to the pointer
    track.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 50 }));
    track.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 80 }));
    await settle();
    expect(box('Black point (BP)').value).toBe('0.08');
    expect(params()['blackPoint']).toBe(0.000455);
    expect(store.undoLabel()).toBe(before);
    track.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 80 }));
    await settle();
    expect(params()['blackPoint']).toBeCloseTo(0.08, 9);
    expect(box('Black point (BP)').value).toBe('0.08');
    expect(store.undoLabel()).toBe('Change Black point (BP)');

    // the symmetry point of the curves likewise
    store.apply(setParam('node_2', 'stretch', 'ght'));
    await settle();
    track.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 300 }));
    track.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 200 }));
    track.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 200 }));
    await settle();
    expect(params()['symmetryPoint']).toBeCloseTo(0.2, 9);
  });

  it('finds the black point from the image when it is automatic, and shows what it will be for the image arriving', async () => {
    store.apply(setParam('node_2', 'stretch', 'linstretch'));
    store.apply(setParam('node_2', 'blackPoint', 0.0002));
    await settle();
    const check = (label: string) => {
      const fields = [...(body()?.querySelectorAll<HTMLElement>(':scope > app-field') ?? [])];
      const input = fields
        .find((candidate) => candidate.querySelector('.name')?.textContent.trim() === label)
        ?.querySelector<HTMLInputElement>('input[type="checkbox"]');
      if (!input) throw new Error(`no checkbox for ${label}`);
      return input;
    };
    check('Automatic black point').click();
    await settle();
    expect(params()['autoBlackPoint']).toBe(true);
    // either the black point by hand or its distance from the sky: not both
    expect(names()).toContain('Black point σ');
    expect(names()).not.toContain('Black point (BP)');
    expect(one('.automatic').textContent).toContain('Generate the step before this one');

    await generate();
    // 2.8 standard deviations (1.4826 × the MAD of 0.0001) below the median of 0.001; the step's own black point is left as it was
    expect(one('.automatic').textContent).toContain('For the image arriving: black point 0.000585, 2.8 σ below the sky.');
    expect(params()['blackPoint']).toBe(0.0002);
    expect(one('.marker[data-marker="blackPoint"]').getAttribute('aria-valuenow')).toBe('0.000585');
    expect(one('.clipped').textContent.trim()).toBe('The black point cuts nothing off at black.');

    // one standard deviation: closer to the sky
    await move(box('Black point σ'), '-1', 'change');
    expect(params()['blackPointSigma']).toBe(-1);
    expect(one('.automatic').textContent).toContain('For the image arriving: black point 0.000852, 1 σ below the sky.');

    // dragging the marker sets the black point by hand again, in one edit
    const track = one('.track');
    laidOut(track, 1000, 20);
    // (the axis is enlarged 128 × to the dark end: a quarter of the way across is 0.002)
    track.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 256 }));
    track.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 256 }));
    await settle();
    expect(params()['autoBlackPoint']).toBe(false);
    expect(params()['blackPoint']).toBeCloseTo(0.002, 9);
    expect(names()).toContain('Black point (BP)');
    // (above the sky's two levels, 0.001 and 0.002: all but the stars)
    expect(one('.clipped').textContent.trim()).toBe('The black point cuts off at black: 99.0% of red, 99.0% of green, 99.0% of blue.');
    store.undo();
    await settle();
    expect([params()['autoBlackPoint'], params()['blackPoint']]).toEqual([true, 0.0002]);

    // turned off, the black point by hand starts from the one found
    check('Automatic black point').click();
    await settle();
    expect([params()['autoBlackPoint'], params()['blackPoint']]).toEqual([false, 0.000852]);
  });

  it('finds the symmetry point and strength from the image when the stretch is automatic', async () => {
    store.apply(setParam('node_2', 'intensity', 8));
    store.apply(setParam('node_2', 'strength', 2));
    store.apply(setParam('node_2', 'symmetryPoint', 0.01));
    await settle();
    const check = (label: string) => {
      const fields = [...(body()?.querySelectorAll<HTMLElement>(':scope > app-field') ?? [])];
      const input = fields
        .find((candidate) => candidate.querySelector('.name')?.textContent.trim() === label)
        ?.querySelector<HTMLInputElement>('input[type="checkbox"]');
      if (!input) throw new Error(`no checkbox for ${label}`);
      return input;
    };
    check(AUTOMATIC).click();
    await settle();
    expect(params()['autoStretch']).toBe(true);
    // the target in place of the two numbers it finds
    expect(names()).toContain('Target background');
    expect(names()).not.toContain('Strength (D)');
    expect(names()).not.toContain('Symmetry point (SP)');
    expect(names()).toContain('Intensity (B)');

    await generate();
    const found = autoStretchOf(ghsSettingsOf(params()), STATISTICS.channels);
    expect(found?.symmetryPoint).toBe(0.001);
    expect(one('.automatic').textContent).toContain(
      `For the image arriving: symmetry point 0.001 (the sky), strength ${found?.strength}: the sky to 0.25.`,
    );
    expect(one('.marker[data-marker="symmetryPoint"]').getAttribute('aria-valuenow')).toBe('0.001');
    // the step's own numbers are kept, for when it is set by hand again
    expect([params()['strength'], params()['symmetryPoint']]).toEqual([2, 0.01]);

    // a brighter target: a larger strength
    await move(box('Target background'), '0.4', 'change');
    const brighter = autoStretchOf(ghsSettingsOf(params()), STATISTICS.channels);
    expect(brighter?.strength).toBeGreaterThan(found?.strength ?? Infinity);

    // turned off, the stretch by hand starts from the numbers found
    check(AUTOMATIC).click();
    await settle();
    expect([params()['autoStretch'], params()['symmetryPoint'], params()['strength']]).toEqual([false, 0.001, brighter?.strength]);
    store.undo();
    await settle();

    // a click on the histogram sets the symmetry point by hand again
    const plot = one<SVGSVGElement>('svg.arriving');
    laidOut(plot, 640, 100);
    plot.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 64 }));
    plot.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 64 }));
    await settle();
    expect(params()['autoStretch']).toBe(false);
    // (the strength found kept with it)
    expect(params()['strength']).toBe(brighter?.strength);
    expect(names()).toContain('Strength (D)');

    // the saturation cannot have it: said, not hidden
    store.apply(setParam('node_2', 'autoStretch', true));
    store.apply(setParam('node_2', 'colourModel', 'sat'));
    await settle();
    expect(one('.automatic').textContent).toContain('The step would fail');
  });

  it('slides its preview down beside the step as the canvas scrolls (as every previewed step does)', async () => {
    await generate();
    selection.clear();
    await open();
    const aside = preview();
    const scroller = page.querySelector<HTMLElement>('.scroller');
    if (!aside || !scroller) throw new Error('no preview or no canvas');
    // (jsdom places nothing: the step's frame is the preview's parent here, as no ancestor is positioned)
    const frame = aside.parentElement;
    if (!frame) throw new Error('no frame');
    let scrolled = 0;
    const place = (element: HTMLElement, box: () => { top: number; height: number }) =>
      Object.defineProperty(element, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({ ...box(), bottom: box().top + box().height, left: 0, right: 100, width: 100, x: 0, y: 0, toJSON: () => ({}) }),
      });
    place(scroller, () => ({ top: 0, height: 800 }));
    place(frame, () => ({ top: 100 - scrolled, height: 3000 }));
    place(aside, () => ({ top: 0, height: 600 }));
    scrolled = 1100;
    scroller.dispatchEvent(new Event('scroll'));
    canvas.frame();
    expect(aside.style.top).toBe('1008px');
  });

  it('says before it is generated what Siril cannot do with the settings, in the words the step would fail with', async () => {
    const problem = () => body()?.querySelector('.problem')?.textContent.trim();
    store.apply(setParam('node_2', 'strength', 2));
    await settle();
    expect(problem()).toBeUndefined();
    // a black point that leaves nothing of the image
    store.apply(setParam('node_2', 'stretch', 'linstretch'));
    store.apply(setParam('node_2', 'blackPoint', 1));
    await settle();
    expect(problem()).toContain('The step would fail: A black point of 1 leaves nothing of the image');
    store.apply(setParam('node_2', 'blackPoint', 0.01));
    await settle();
    expect(problem()).toBeUndefined();
    // what Siril does with the colour model that is not the one chosen is said beside it
    store.apply(setParam('node_2', 'colourModel', 'human'));
    await settle();
    expect(body()?.querySelector('.model')?.textContent).toContain('linstretch has no luminance model');
    store.apply(setParam('node_2', 'stretch', 'ght'));
    store.apply(setParam('node_2', 'channels', 'RG'));
    await settle();
    expect(body()?.querySelector('.model')?.textContent).toContain('weighs a luminance of only some of the channels evenly');
  });

  it('keeps the ends of the linear parts on their side of the symmetry point, in the same edit', async () => {
    store.apply(setParam('node_2', 'highlightsLinearFrom', 0.3));
    store.apply(setParam('node_2', 'shadowsLinearTo', 0.1));
    store.apply(setParam('node_2', 'symmetryPoint', 0.2));
    await settle();
    await move(box('Symmetry point (SP)'), '0.5', 'change');
    expect([params()['symmetryPoint'], params()['shadowsLinearTo'], params()['highlightsLinearFrom']]).toEqual([0.5, 0.1, 0.5]);
    await move(box('Symmetry point (SP)'), '0.05', 'change');
    expect([params()['symmetryPoint'], params()['shadowsLinearTo'], params()['highlightsLinearFrom']]).toEqual([0.05, 0.05, 0.5]);
    store.undo();
    await settle();
    expect([params()['symmetryPoint'], params()['shadowsLinearTo']]).toEqual([0.5, 0.1]);
  });

  it('draws the arriving histogram enlarged to its dark end, and a click on it sets the symmetry point', async () => {
    await generate();
    expect(body()!.querySelectorAll('.arriving .trace').length).toBe(3);
    // the sky is in the first hundredth: the histogram is enlarged to it by itself (95% of it in the first half)
    expect(one('button[aria-label^="Zoom of the arriving histogram"]').textContent.trim()).toBe('128×');
    const plot = one<SVGSVGElement>('svg.arriving');
    laidOut(plot, 640, 100);
    plot.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 64 }));
    plot.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 64 }));
    await settle();
    // a tenth of the way across 1/128 of the axis
    expect(params()['symmetryPoint']).toBeCloseTo(1 / 1280, 6);
    expect(store.undoLabel()).toBe('Change Symmetry point (SP)');
    // with a stretch, the result has a histogram of its own
    store.apply(setParam('node_2', 'strength', 3));
    await settle();
    expect(body()!.querySelectorAll('.result .trace').length).toBe(3);
  });

  it('stretching one channel, shows the other two faintly behind it, before and after, to compare with', async () => {
    await generate();
    store.apply(setParam('node_2', 'strength', 3));
    store.apply(setParam('node_2', 'channels', 'G'));
    await settle();
    for (const plot of ['.arriving', '.result']) {
      const traces = [...body()!.querySelectorAll<SVGPathElement>(`${plot} .trace`)];
      expect(traces.length).toBe(3);
      // the faint ones first, behind the one stretched
      expect(traces.map((trace) => trace.classList.contains('faint'))).toEqual([true, true, false]);
      expect(traces[2]?.style.getPropertyValue('--trace')).toBe('var(--channel-green)');
    }
    store.apply(setParam('node_2', 'channels', 'all'));
    await settle();
    expect(body()!.querySelectorAll('.arriving .trace.faint').length).toBe(0);
  });

  it('moves a marker with the keys, one edit a press', async () => {
    await generate();
    store.apply(setParam('node_2', 'highlightsLinearFrom', 1));
    await settle();
    marker('symmetryPoint').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await settle();
    // a two-hundredth of what is seen, 1/128 of the axis
    expect(params()['symmetryPoint']).toBeCloseTo(1 / 128 / 200, 9);
    marker('highlightsLinearFrom').dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    await settle();
    expect(params()['highlightsLinearFrom']).toBe(params()['symmetryPoint']);
  });

  it('shows the stretch on the picture beside the step, and picks the symmetry point from it', async () => {
    await generate();
    store.apply(setParam('node_2', 'strength', 4));
    store.apply(setParam('node_2', 'intensity', 8));
    store.apply(setParam('node_2', 'symmetryPoint', 0.002));
    await settle();
    selection.clear();
    await open();
    expect(preview()).not.toBeNull();
    expect([...(canvas.put.at(-1)?.data ?? [])]).toEqual(expected(params()));

    // a luminance colour model changes the picture at once
    store.apply(setParam('node_2', 'colourModel', 'even'));
    await settle();
    canvas.frame();
    await settle();
    expect([...(canvas.put.at(-1)?.data ?? [])]).toEqual(expected(params()));

    // Pick, then a click on the faint colour (the upper right pixel): its mean is the symmetry point
    one<HTMLButtonElement>('button[aria-pressed]').click();
    await settle();
    const picture = preview()!.querySelector('canvas');
    if (!picture) throw new Error('no picture');
    laidOut(picture, 200, 200);
    picture.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 150, clientY: 50 }));
    picture.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 150, clientY: 50 }));
    await settle();
    // (the picture is 2 × 2, so the square read around it is all four pixels: their mean in the luminance)
    const all = [0, 1, 2, 3].map((i) => IMAGE.channels.reduce((sum, channel) => sum + (channel[i] ?? 0), 0) / 3);
    expect(params()['symmetryPoint']).toBeCloseTo(all.reduce((a, b) => a + b, 0) / 4, 6);
    expect(one<HTMLButtonElement>('button[aria-pressed]').getAttribute('aria-pressed')).toBe('false');
  });
});
