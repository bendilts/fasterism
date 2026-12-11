import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import type { GenerationEvent } from '@fasterism/shared/generation';
import { autoStretch, mtf } from '@fasterism/shared/picture/stretch';
import type { PictureHistogram, PictureStatistics } from '@fasterism/shared/picture/values';
import { cumulative, mtfTransfer, transformedHistogram, type MtfSettings } from '@fasterism/shared/tool/mtf';
import { addStep as addStepOfSpan, connect, groupSteps, promoteSetting, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import type { NodeId } from '@fasterism/shared/workflow/ids';
import { Generations } from '../../../execution/generations';
import { fakeBackend } from '../../../files/fake-backend';
import { EditorPage } from '../../editor';
import { Selection } from '../../selection';
import { WorkflowStore } from '../../workflow-store';
import { at } from '../../lookup';
import { CompositePicture } from '../composite-picture';
import { isLiveAddress } from '../live-arriving';
import { PictureData } from '../picture-values';
import { HistogramEditor } from './histogram-editor';
import { StretchPreview } from './stretch-preview';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

const LEVELS = 65536;
const levels = (low: number, mid: number, high: number) => ({ low, mid, high });
const settings = (low: number, mid: number, high: number, channels: MtfSettings['channels'] = 'all'): MtfSettings => ({
  low,
  mid,
  high,
  channels,
});

/** A histogram with these pixels at these levels. */
function bins(counts: Readonly<Record<number, number>>): Uint32Array {
  const out = new Uint32Array(LEVELS);
  for (const [level, count] of Object.entries(counts)) out[Number(level)] = count;
  return out;
}
const statistics = (median: number, mad: number) => ({ median, mad, minimum: 0, maximum: 1, mean: median });

/**
 * What is kept beside the pictures of the tests. `grey` is a linear greyscale image: a sky at 0.002 (level 131)
 * and a few stars; its screen stretch is what the engine would have given its picture. `rgb` is a colour image
 * whose channels differ; `spread` a greyscale one that is all over the range; `blank` one that is all black.
 */
const GREY_STATISTICS = [statistics(0.002, 0.0003)];
const PICTURES: Readonly<Record<string, { histogram: PictureHistogram; statistics: PictureStatistics }>> = {
  '/api/pictures/grey': {
    histogram: { bins: LEVELS, channels: [bins({ 100: 600, 131: 9000, 150: 390, 40000: 10 })] },
    statistics: { channels: GREY_STATISTICS, stretch: autoStretch(GREY_STATISTICS) },
  },
  '/api/pictures/rgb': {
    histogram: {
      bins: LEVELS,
      channels: [bins({ 100: 500, 300: 500 }), bins({ 200: 900, 5000: 100 }), bins({ 400: 1000 })],
    },
    statistics: { channels: [statistics(0.004, 0.001), statistics(0.003, 0.0005), statistics(0.006, 0.002)], stretch: null },
  },
  '/api/pictures/spread': {
    histogram: { bins: LEVELS, channels: [bins({ 0: 100, 16384: 300, 32768: 400, 49151: 150, 65535: 50 })] },
    statistics: { channels: [statistics(0.5, 0.25)], stretch: null },
  },
  '/api/pictures/blank': {
    histogram: { bins: LEVELS, channels: [bins({ 0: 1000 })] },
    statistics: { channels: [statistics(0, 0)], stretch: null },
  },
};

/** One step that was generated as it is now: the picture of the image it gave, and where its files are. */
interface Done {
  readonly id: NodeId;
  readonly image?: string;
  readonly outputs?: string;
}

/** What the server says when these steps have been generated as they are now, at the time `now`: a later time counts over an earlier one. */
function generated(store: WorkflowStore, steps: readonly Done[], now: number): GenerationEvent {
  const prints = fingerprints(flatten(store.document()));
  return {
    type: 'snapshot',
    now,
    generations: steps.map(({ id, image, outputs }, index) => {
      const images: Record<string, string> = image === undefined ? {} : { out_image: image };
      return {
        id: `generation_${now}_${index}`,
        path: [id],
        label: 'Step',
        workflow: 'Test',
        status: 'completed' as const,
        queuedAt: 1000,
        startedAt: 1000,
        finishedAt: now,
        error: null,
        steps: [
          {
            id,
            label: 'Step',
            tool: 'Step',
            fingerprint: prints.get(id) ?? '',
            status: 'completed' as const,
            startedAt: 1000,
            finishedAt: now,
            message: null,
            images,
            ...(outputs === undefined ? {} : { outputs }),
          },
        ],
      };
    }),
  };
}

/** What the step is tested with: the editor with a Pick step feeding the step under test (node_2). */
function setUp(tool: string, body: string) {
  let fixture!: ComponentFixture<EditorPage>;
  let page!: HTMLElement;
  let store!: WorkflowStore;
  let selection!: Selection;
  /** Where the step's body is looked for: its own frame, until a test puts it on a composite. */
  let within = '[data-node="node_2"]';
  let now = 2000;

  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    }
  };
  const all = <E extends Element = HTMLElement>(selector: string): E[] => [...page.querySelectorAll<E>(`${within} ${body} ${selector}`)];
  const one = <E extends Element = HTMLElement>(selector: string): E => {
    const [element] = all<E>(selector);
    if (!element) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  /** A pointer event on the track of the markers, at a place across it. Nothing is laid out where the tests run, so the track is given a size: 1000 pixels wide. */
  const track = async (type: string, across: number) => {
    const element = one('.track');
    element.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 10);
    element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: across * 1000 }));
    await settle();
  };
  const marker = (id: string) => one(`.marker.${id}`);
  const key = async (id: string, name: string, shiftKey = false) => {
    marker(id).dispatchEvent(new KeyboardEvent('keydown', { key: name, shiftKey, bubbles: true }));
    await settle();
  };
  const type = async (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('change'));
    await settle();
  };

  beforeEach(async () => {
    within = '[data-node="node_2"]';
    fakeBackend(() => undefined);
    const kept = (picture: string) => {
      // (an image worked out live through a step that is not generated: what is worked out is not these tests')
      if (isLiveAddress(picture)) return at(Object.values(PICTURES), 2);
      const found = Object.hasOwn(PICTURES, picture) ? PICTURES[picture] : undefined;
      if (!found) throw new Error(`nothing is kept beside ${picture}`);
      return found;
    };
    const pictureData: Pick<PictureData, keyof PictureData> = {
      histogram: async (picture) => kept(picture).histogram,
      statistics: async (picture) => kept(picture).statistics,
      values: async () => Promise.reject(new Error('no values in these tests')),
      size: async () => Promise.reject(new Error('no sizes in these tests')),
      crop: async () => Promise.reject(new Error('no crops in these tests')),
      whole: async () => Promise.reject(new Error('no whole images in these tests')),
    };
    await TestBed.configureTestingModule({
      imports: [EditorPage],
      providers: [{ provide: PictureData, useValue: pictureData }],
    }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    selection = TestBed.inject(Selection);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    store.apply(addStep('tool_app_pick', { column: 0, row: 0 }));
    store.apply(addStep(tool as 'tool_siril_mtf', { column: 1, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_image' }));
    await settle();
  });

  return {
    settle,
    all,
    one,
    track,
    marker,
    key,
    type,
    get store() {
      return store;
    },
    get selection() {
      return selection;
    },
    get page() {
      return page;
    },
    get fixture() {
      return fixture;
    },
    lookIn: (selector: string) => (within = selector),
    params: (): Record<string, unknown> => ({ ...store.workflow().graph.nodes['node_2']?.params }),
    button: (label: string) => {
      const found = all<HTMLButtonElement>('button').find(
        (button) => button.textContent.trim() === label || button.title.startsWith(label),
      );
      if (!found) throw new Error(`no button ${label}`);
      return found;
    },
    /** The box of one of the numbers, by the name of its row. */
    box: (label: string) => {
      const field = all('app-field').find((candidate) => candidate.textContent.trim().startsWith(label));
      const input = field?.querySelector('input');
      if (!input) throw new Error(`no number ${label}`);
      return input;
    },
    editor: () => {
      const found = fixture.debugElement.query(By.directive(HistogramEditor))?.componentInstance as HistogramEditor | undefined;
      if (!found) throw new Error('no histogram control');
      return found;
    },
    preview: () => fixture.debugElement.query(By.directive(StretchPreview))?.componentInstance as StretchPreview | undefined,
    /** The step before (and whatever else) has been generated as it is now. */
    arrive: async (image: string, ...more: Done[]) => {
      TestBed.inject(Generations).receive(JSON.stringify(generated(store, [{ id: 'node_1', image }, ...more], (now += 1000))));
      await settle();
    },
    said: (selector: string) => all(selector).map((element) => element.textContent.replace(/\s+/g, ' ').trim()),
    /** How many edits the workflow's history holds. */
    edits: (): number => {
      let steps = 0;
      while (store.undoLabel() !== undefined) {
        store.undo();
        steps++;
      }
      for (let i = 0; i < steps; i++) store.redo();
      return steps;
    },
  };
}

describe('the Histogram transformation step', () => {
  const t = setUp('tool_siril_mtf', 'app-histogram-step');
  const numbers = () => [t.params()['low'], t.params()['mid'], t.params()['high']];

  it('shows the histogram of what a stretch before it will give, not yet generated, once it alone is selected', async () => {
    t.store.apply(addStep('tool_siril_mtf', { column: 2, row: 0 }));
    t.store.apply(connect({ node: 'node_2', port: 'out_image' }, { node: 'node_3', port: 'in_image' }));
    await t.arrive('grey');
    t.lookIn('[data-node="node_3"]');
    expect(t.said('.waiting')).toEqual([
      'Select this step alone to see the histogram of the image arriving, worked out live from the steps before it.',
    ]);
    t.selection.set(['node_3'], []);
    await t.settle();
    // (the `spread` image stands for what is worked out)
    expect(t.said('.waiting')).toEqual([]);
    expect(t.all('.plot.arriving .trace').length).toBe(1);
    // with others selected too, it is not worked out for each of them
    t.selection.set(['node_2', 'node_3'], []);
    await t.settle();
    expect(t.all('.plot.arriving .trace').length).toBe(0);
  });

  it('starts with the stretch that changes nothing and no histogram, and says what is needed for one', () => {
    expect(numbers()).toEqual([0, 0.5, 1]);
    expect(t.said('.waiting')).toEqual(['Generate the step before this one to see the histogram of the image arriving.']);
    expect(t.all('.plot.arriving .trace').length).toBe(0);
    expect(t.all('.clipped').length).toBe(0);
    // the three markers are sliders at shadows, midtones and highlights, on an axis from black to white
    expect(t.all('.marker').map((m) => [m.getAttribute('aria-label'), m.getAttribute('aria-valuenow'), m.style.left])).toEqual([
      ['Shadows', '0', '0%'],
      ['Midtones', '0.5', '50%'],
      ['Highlights', '1', '100%'],
    ]);
    expect(t.one('.track').style.backgroundImage).toBe('linear-gradient(to right, rgb(0, 0, 0), rgb(255, 255, 255))');
    // the transfer curve of that stretch is the diagonal
    expect(t.one('.transfer').getAttribute('points')?.startsWith('0,100 ')).toBe(true);
    expect(t.one('.transfer').getAttribute('points')?.endsWith(' 100,0')).toBe(true);
    // what cannot be done yet is there, and disabled: nothing to zoom out of, to reset, or to work a stretch out from
    for (const label of ['Zoom out', 'Left', 'Right', 'Dark end', 'Show the whole histogram', 'Reset'])
      expect(t.button(label).disabled).toBe(true);
    expect(t.button('Zoom in').disabled).toBe(false);
    expect(t.button('Auto stretch').disabled).toBe(true);
    expect(t.button('Auto stretch').title).toContain('Generate the step before this one first');
    // the channels, then the three numbers of Siril's mtf
    expect(t.all('app-field').map((field) => field.textContent.trim().split(/\s+/)[0])).toEqual([
      'Channels',
      'Shadows',
      'Midtones',
      'Highlights',
    ]);
  });

  it('draws the histogram of the image arriving and that of the result, and counts what is clipped', async () => {
    await t.arrive('grey');
    expect(t.said('.waiting')).toEqual([]);
    expect(t.all('.plot.arriving .trace').length).toBe(1);
    expect(t.all('.plot.result .trace').length).toBe(1);
    // untouched, the result is the image as it arrives
    expect(t.one('.plot.result .trace').getAttribute('d')).toBe(t.one('.plot.arriving .trace').getAttribute('d'));
    expect(t.said('.clipped')).toEqual(['Clipped to black: 0 (0 %), to white: 0 (0 %) of the pixels.']);
    const { histogram } = PICTURES['/api/pictures/grey'] ?? {};
    expect([...(t.editor().arriving()[0]?.sums ?? [])]).toEqual([...cumulative(histogram?.channels[0] ?? [])]);

    // a black point above the sky clips nearly everything, and the result piles up at black
    await t.type(t.box('Shadows'), '0.25');
    expect(numbers()).toEqual([0.25, 0.5, 1]);
    expect(t.said('.clipped')).toEqual(['Clipped to black: 9,990 (99.9 %), to white: 0 (0 %) of the pixels.']);
    const result = t.editor().result()[0]?.sums ?? new Float64Array();
    expect(result[1]).toBe(9990);
    expect(result[LEVELS]).toBe(10000);
    expect([...result]).toEqual([...cumulative(transformedHistogram(histogram?.channels[0] ?? [], mtfTransfer(levels(0.25, 0.5, 1))))]);
    // a white point under the stars clips those
    await t.type(t.box('Highlights'), '0.5');
    expect(t.said('.clipped')).toEqual(['Clipped to black: 9,990 (99.9 %), to white: 10 (0.1 %) of the pixels.']);
    expect(t.one('.clipped .caution').textContent).toBe('10 (0.1 %)');
  });

  it('moves a marker with a drag, as one edit made when the pointer comes up', async () => {
    await t.arrive('grey');
    // a press on the handle of the shadows marker holds it where it is pressed: nothing moves
    await t.track('pointerdown', 0.004);
    expect(t.editor().row()).toEqual(levels(0, 0.5, 1));
    expect([...t.selection.nodes()]).toEqual(['node_2']);
    await t.track('pointermove', 0.254);
    // nothing is in the workflow until the pointer comes up, but everything shows where the drag is
    expect(numbers()).toEqual([0, 0.5, 1]);
    expect(t.box('Shadows').value).toBe('0.25');
    expect(t.marker('shadows').style.left).toBe('25%');
    expect(t.marker('midtones').style.left).toBe('62.5%'); // the balance stays, so its marker moves along
    expect(t.said('.clipped')[0]).toContain('Clipped to black: 9,990 (99.9 %)');
    const before = t.store.undoLabel();
    await t.track('pointerup', 0.254);
    expect(numbers()).toEqual([0.25, 0.5, 1]);
    expect(t.store.undoLabel()).toBe('Change histogram');
    expect(before).not.toBe('Change histogram');
    t.store.undo();
    await t.settle();
    expect(numbers()).toEqual([0, 0.5, 1]);
    expect(t.marker('shadows').style.left).toBe('0%');
  });

  it('brings the nearest marker to a press away from the handles, and keeps the markers in order', async () => {
    await t.type(t.box('Shadows'), '0.25');
    // nearest to 0.8 is the midtones marker (at 0.625): it comes there, as a balance between the clipping points
    await t.track('pointerdown', 0.8);
    expect(t.marker('midtones').getAttribute('class')).toContain('current');
    await t.track('pointerup', 0.8);
    expect(numbers()).toEqual([0.25, 0.73333333, 1]);
    // dragged past a clipping point, it stops there
    await t.track('pointerdown', 0.8);
    await t.track('pointermove', 0.1);
    await t.track('pointerup', 0.1);
    expect(numbers()).toEqual([0.25, 0.00001, 1]);
    // the highlights never pass the shadows
    await t.track('pointerdown', 0.997);
    await t.track('pointermove', 0.05);
    await t.track('pointerup', 0.05);
    expect(numbers()).toEqual([0.25, 0.00001, 0.25]);
    // a click on a handle is no edit, and a drag that is called off neither
    await t.type(t.box('Highlights'), '1');
    await t.type(t.box('Midtones'), '0.5');
    const edits = t.edits();
    await t.track('pointerdown', 0.25);
    await t.track('pointerup', 0.25);
    await t.track('pointerdown', 0.25);
    await t.track('pointermove', 0.1);
    await t.track('pointercancel', 0.1);
    expect(numbers()).toEqual([0.25, 0.5, 1]);
    expect(t.edits()).toBe(edits);
    expect(t.marker('shadows').style.left).toBe('25%');
  });

  it('moves a marker with the keys, a two-hundredth of what is seen at a time', async () => {
    await t.key('highlights', 'ArrowLeft');
    expect(numbers()).toEqual([0, 0.5, 0.995]);
    expect(t.store.undoLabel()).toBe('Change histogram');
    await t.key('highlights', 'ArrowLeft', true);
    expect(numbers()).toEqual([0, 0.5, 0.945]);
    await t.key('highlights', 'PageUp');
    expect(numbers()).toEqual([0, 0.5, 0.995]);
    await t.key('highlights', 'End');
    expect(numbers()).toEqual([0, 0.5, 1]);
    await t.key('shadows', 'ArrowRight');
    await t.key('shadows', 'ArrowUp');
    expect(numbers()).toEqual([0.01, 0.5, 1]);
    // the midtones marker moves on the axis, and its slider says the balance
    // (Siril takes a balance above 0 and below 1 only)
    await t.key('midtones', 'Home');
    expect(numbers()).toEqual([0.01, 0.00001, 1]);
    await t.key('midtones', 'End');
    expect(numbers()).toEqual([0.01, 0.99999, 1]);
    expect(t.marker('midtones').getAttribute('aria-valuenow')).toBe('0.99999');
    expect(t.marker('midtones').getAttribute('aria-valuetext')).toBe('Midtones 0.99999');
    // a key that would move nothing is no edit, and other keys are not the marker's
    const edits = t.edits();
    await t.key('highlights', 'End');
    await t.key('shadows', 'Home');
    await t.key('shadows', 'Home');
    await t.key('shadows', 'a');
    expect(t.edits()).toBe(edits + 1);
    expect(numbers()).toEqual([0, 0.99999, 1]);
    // zoomed in, a step is as much finer
    t.button('Zoom in').click();
    t.button('Zoom in').click();
    await t.settle();
    await t.key('shadows', 'ArrowRight');
    expect(numbers()).toEqual([0.00125, 0.99999, 1]);
  });

  it('takes the numbers typed, kept to what the stretch allows', async () => {
    await t.type(t.box('Midtones'), '0.123456789');
    expect(numbers()).toEqual([0, 0.12345679, 1]);
    await t.type(t.box('Highlights'), '0.6');
    await t.type(t.box('Shadows'), '0.9');
    expect(numbers()).toEqual([0.6, 0.12345679, 0.6]);
    expect(t.box('Shadows').value).toBe('0.6');
    await t.type(t.box('Shadows'), 'nothing');
    expect(numbers()).toEqual([0.6, 0.12345679, 0.6]);
    // and Reset puts back the stretch that changes nothing
    expect(t.button('Reset').disabled).toBe(false);
    t.button('Reset').click();
    await t.settle();
    expect(numbers()).toEqual([0, 0.5, 1]);
    expect(t.store.undoLabel()).toBe('Reset histogram');
    expect(t.button('Reset').disabled).toBe(true);
  });

  it('zooms on the dark end, where a linear image is, so that its markers can be placed', async () => {
    await t.arrive('grey');
    const zoom = () => t.button('Show the whole histogram').textContent.trim();
    expect(zoom()).toBe('1×');
    // at full width the whole sky is one column at the left edge
    const whole = t.one('.plot.arriving .trace').getAttribute('d');
    t.button('Dark end').click();
    await t.settle();
    expect(zoom()).toBe('128×');
    expect(t.one('.plot.arriving .trace').getAttribute('d')).not.toBe(whole);
    expect(t.one('.track').style.backgroundImage).toBe('linear-gradient(to right, rgb(0, 0, 0), rgb(2, 2, 2))');
    // the result is enlarged with it: with no stretch set, the same levels
    expect(t.one('.plot.result .trace').getAttribute('d')).toBe(t.one('.plot.arriving .trace').getAttribute('d'));
    expect(t.one('.plot.result').getAttribute('aria-label')).toBe('Histogram of the result, from 0 to 0.007813');
    // the markers that are out of sight wait at the edge, and say so
    expect(t.marker('midtones').style.left).toBe('100%');
    expect(t.marker('midtones').getAttribute('class')).toContain('off');
    expect(t.marker('midtones').title).toBe('Midtones 0.5 (out of sight to the right)');
    expect(t.all('.plot.arriving .mark').length).toBe(1);

    // here the black point can be put just under the sky: a quarter of the way across is 1/512
    await t.track('pointerdown', 0.004);
    await t.track('pointermove', 0.254);
    await t.track('pointerup', 0.254);
    expect(numbers()).toEqual([0.00195313, 0.5, 1]);
    expect(t.said('.clipped')[0]).toContain('Clipped to black: 600 (6 %)');
    // a marker out of sight comes to the pointer when its end of the track is pressed
    await t.track('pointerdown', 0.9);
    await t.track('pointerup', 0.9);
    expect(numbers()[0]).toBe(0.00195313);
    expect(numbers()[1]).toBeCloseTo((0.9 / 128 - 0.00195313) / (1 - 0.00195313), 7);
    expect(t.marker('midtones').getAttribute('class')).not.toContain('off');

    // in, out, along and back
    t.button('Zoom in').click();
    await t.settle();
    expect(zoom()).toBe('256×');
    t.button('Zoom out').click();
    t.button('Zoom out').click();
    await t.settle();
    expect(zoom()).toBe('64×');
    expect(t.button('Left').disabled).toBe(true);
    t.button('Right').click();
    await t.settle();
    expect(t.button('Left').disabled).toBe(false);
    expect(t.marker('shadows').getAttribute('class')).toContain('off');
    t.button('Show the whole histogram').click();
    await t.settle();
    expect(zoom()).toBe('1×');
    expect(t.button('Zoom out').disabled).toBe(true);
    // a marker moved with the keys stays in sight
    t.button('Dark end').click();
    await t.settle();
    await t.key('highlights', 'ArrowLeft');
    expect(t.marker('highlights').getAttribute('class')).not.toContain('off');
    expect(t.marker('shadows').getAttribute('class')).toContain('off');
  });

  it('draws the heights by logarithm on request, which shows the few beside the many', async () => {
    await t.arrive('spread');
    const linear = t.one('.plot.arriving .trace').getAttribute('d');
    const log = t.one<HTMLInputElement>('label[title^="Logarithmic"] input');
    log.checked = true;
    log.dispatchEvent(new Event('change'));
    await t.settle();
    expect(t.one('.plot.arriving .trace').getAttribute('d')).not.toBe(linear);
    // what was clipped before the step (the two ends of the axis) does not set the scale: the middle level is the tallest
    expect(linear).toContain('V0H');
  });

  it('fills in the automatic stretch: what Siril’s autostretch (linked) works out for the image', async () => {
    await t.arrive('grey');
    const auto = t.button('Auto stretch');
    expect(auto.disabled).toBe(false);
    auto.click();
    await t.settle();
    // the screen stretch from the median and the MAD of the image at full size, by hand
    const c0 = 0.002 - 2.8 * 1.4826 * 0.0003;
    expect(numbers()[0]).toBeCloseTo(c0, 8);
    expect(numbers()[1]).toBeCloseTo(mtf(0.25, 0.002 - c0), 8);
    expect(numbers()[2]).toBe(1);
    // which is what the engine's worker gave the picture of the image, with the same formula (to the eight decimals kept)
    const { stretch } = PICTURES['/api/pictures/grey']?.statistics ?? {};
    expect(numbers().map((value) => Number(value).toFixed(8))).toEqual(
      [stretch?.c0, stretch?.m, stretch?.c1].map((value) => Number(value).toFixed(8)),
    );
    expect(t.store.undoLabel()).toBe('Auto stretch');
    // (2.8 sigma under the median is under everything in this image)
    expect(t.said('.clipped')[0]).toContain('Clipped to black: 0 (0 %)');

    // with another target and clipping, as autostretch's two arguments
    await t.type(t.one<HTMLInputElement>('label[title^="Target background"] input'), '0.1');
    await t.type(t.one<HTMLInputElement>('label[title^="Shadows clipping"] input'), '-1');
    auto.click();
    await t.settle();
    const expected = autoStretch(GREY_STATISTICS, { shadowsClip: -1, targetBackground: 0.1 });
    expect(numbers()).toEqual([Number(expected?.c0.toFixed(8)), Number(expected?.m.toFixed(8)), 1]);
    // what is typed there is kept to what makes a stretch
    const target = t.one<HTMLInputElement>('label[title^="Target background"] input');
    await t.type(target, '7');
    expect(target.value).toBe('0.99');
    await t.type(target, '');
    expect(target.value).toBe('0.99');
    const clip = t.one<HTMLInputElement>('label[title^="Shadows clipping"] input');
    await t.type(clip, '3');
    expect(clip.value).toBe('0');

    // an image with nothing to stretch has no automatic stretch, and the button says why
    await t.arrive('blank');
    expect(auto.disabled).toBe(true);
    expect(auto.title).toContain('nothing to stretch');
  });

  it('shows the picture of the result once the control is used, following a drag, and says what a mask would change', async () => {
    const aside = () => t.page.querySelector('[data-node="node_2"] app-histogram-step .preview');
    t.selection.set(['node_2'], []);
    await t.settle();
    expect(aside()).toBeNull();
    t.selection.clear();
    t.button('Zoom in').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await t.settle();
    expect([...t.selection.nodes()]).toEqual(['node_2']);
    expect(aside()?.textContent).toContain('no picture of the image arriving here yet');

    await t.arrive('grey');
    expect(t.preview()?.url()).toBe('/api/pictures/grey');
    expect(t.preview()?.masked()).toBe(false);
    expect(t.preview()?.settings()).toEqual(settings(0, 0.5, 1));
    // the picture follows a marker as it is dragged
    await t.track('pointerdown', 0.004);
    await t.track('pointermove', 0.104);
    expect(t.preview()?.settings()).toEqual(settings(0.1, 0.5, 1));
    expect(numbers()).toEqual([0, 0.5, 1]);
    await t.track('pointerup', 0.104);
    expect(t.preview()?.settings()).toEqual(settings(0.1, 0.5, 1));
    // the control itself stays in the step: the preview has the picture alone
    expect(aside()?.querySelector('app-histogram-editor')).toBeNull();

    // a mask on the step is not in the picture, which says so
    t.store.apply(addStep('tool_app_pick', { column: 0, row: 1 }));
    t.store.apply(connect({ node: 'node_3', port: 'out_image' }, { node: 'node_2', port: 'in_mask' }));
    await t.settle();
    expect(t.preview()?.masked()).toBe(true);
    t.selection.clear();
    await t.settle();
    expect(aside()).toBeNull();
  });

  it('offers the steps after it for the live picture, and draws the one chosen through every step between, following a drag', async () => {
    // two more stretches after the step: both can be worked out live
    for (const column of [2, 3]) t.store.apply(addStep('tool_siril_mtf', { column, row: 0 }));
    t.store.apply(connect({ node: 'node_2', port: 'out_image' }, { node: 'node_3', port: 'in_image' }));
    t.store.apply(connect({ node: 'node_3', port: 'out_image' }, { node: 'node_4', port: 'in_image' }));
    t.store.apply(setParam('node_4', 'mid', 0.25));
    await t.arrive('grey');
    const list = () => t.page.querySelector<HTMLSelectElement>('[data-node="node_2"] app-histogram-step .preview app-live-follow select');
    const chain = () =>
      (t.fixture.debugElement.query(By.directive(CompositePicture))?.componentInstance as CompositePicture | undefined)?.chain();
    t.button('Zoom in').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await t.settle();
    // the step's own picture until another is chosen
    expect([...(list()?.options ?? [])].map((option) => option.textContent.trim())).toEqual([
      'This step',
      'Histogram transformation (1 step on)',
      'Histogram transformation (2 steps on)',
    ]);
    expect(t.preview()).toBeDefined();
    expect(chain()).toBeUndefined();

    const select = list();
    if (!select) throw new Error('no list');
    select.value = select.options[2]?.value ?? '';
    select.dispatchEvent(new Event('change'));
    await t.settle();
    // the picture is of the last stretch, drawn from the image arriving here through all three
    expect(t.preview()).toBeUndefined();
    expect(chain()?.image).toBe('/api/pictures/grey');
    expect(chain()?.steps.map((step) => [step.params['low'], step.params['mid']])).toEqual([
      [0, 0.5],
      [0, 0.5],
      [0, 0.25],
    ]);
    // and it follows a marker of this step as it is dragged, before anything is changed in the workflow
    await t.track('pointerdown', 0.004);
    await t.track('pointermove', 0.104);
    expect(numbers()).toEqual([0, 0.5, 1]);
    expect(chain()?.steps.map((step) => step.params['low'])).toEqual([0.1, 0, 0]);
    await t.track('pointerup', 0.104);
    expect(chain()?.steps.map((step) => step.params['low'])).toEqual([0.1, 0, 0]);

    // back to the step's own picture
    select.value = '';
    select.dispatchEvent(new Event('change'));
    await t.settle();
    expect(chain()).toBeUndefined();
    expect(t.preview()).toBeDefined();
  });

  it('offers no other picture where no step after it can be worked out live', async () => {
    await t.arrive('grey');
    t.button('Zoom in').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await t.settle();
    expect(t.page.querySelector('[data-node="node_2"] app-histogram-step .preview')).not.toBeNull();
    expect(t.page.querySelector('[data-node="node_2"] app-histogram-step .preview select')).toBeNull();
  });

  it('brings the control along with its picture to a composite that shows one of its numbers', async () => {
    t.store.apply(addStep('tool_siril_mtf', { column: 2, row: 0 }));
    t.store.apply(connect({ node: 'node_2', port: 'out_image' }, { node: 'node_3', port: 'in_image' }));
    t.store.apply(groupSteps(['node_2', 'node_3']));
    const composite = Object.entries(t.store.document().graph.nodes).find(([, step]) => step.tool === 'tool_app_composite')?.[0] as NodeId;
    t.store.apply(promoteSetting(composite, { node: 'node_2', field: 'low' }, 'Black point'));
    await t.arrive('grey');
    t.lookIn('app-composite-step');
    const inner = (): unknown[] => {
      const step = t.store.document().graph.nodes[composite];
      if (step?.tool !== 'tool_app_composite') throw new Error('no composite');
      const { low, mid, high } = { ...step.params.graph.nodes['node_2']?.params } as Record<string, unknown>;
      return [low, mid, high];
    };
    const shown = () => t.page.querySelector<HTMLInputElement>('app-composite-step app-field input[type="number"]');
    // the composite has the number; the step's control is not there until the number is used
    expect(shown()?.value).toBe('0');
    expect(t.all('app-histogram-editor').length).toBe(0);
    shown()?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await t.settle();
    expect([...t.selection.nodes()]).toEqual([composite]);
    // now the step's preview stands beside the composite, with the control in it, and the numbers stay the composite's
    expect(t.all('.preview app-histogram-editor').length).toBe(1);
    expect(t.all('.preview .trace').length).toBe(2);
    expect(t.all('app-field').length).toBe(0);
    expect(t.preview()?.url()).toBe('/api/pictures/grey');

    // a drag there is followed by the number on the composite, and is one edit to the step inside
    await t.track('pointerdown', 0.004);
    await t.track('pointermove', 0.254);
    expect(shown()?.value).toBe('0.25');
    expect(inner()).toEqual([0, 0.5, 1]);
    await t.track('pointerup', 0.254);
    expect(inner()).toEqual([0.25, 0.5, 1]);
    expect(shown()?.value).toBe('0.25');
    // and the other markers, which the composite does not show, are the step's all the same
    await t.key('highlights', 'ArrowLeft');
    expect(inner()).toEqual([0.25, 0.5, 0.995]);
  });

  it('stretches the channels chosen: their histograms, what they clip together, and the automatic stretch of them', async () => {
    await t.arrive('rgb');
    const { histogram, statistics } = PICTURES['/api/pictures/rgb'] ?? {};
    const channels = histogram?.channels ?? [];
    expect(
      t
        .editor()
        .arriving()
        .map((trace) => trace.id),
    ).toEqual(['red', 'green', 'blue']);
    expect(t.all('.plot.arriving .trace').map((trace) => trace.style.getPropertyValue('--trace'))).toEqual([
      'var(--channel-red)',
      'var(--channel-green)',
      'var(--channel-blue)',
    ]);
    // what the black point clips is counted in all three channels together
    await t.type(t.box('Shadows'), String(250 / 65535));
    expect(t.said('.clipped')).toEqual(['Clipped to black: 1,400 (46.7 %), to white: 0 (0 %) of the values of the three channels.']);
    expect(t.said('.caution')).toEqual([]);

    // red and blue alone: theirs, and a warning that the colour balance changes
    t.store.apply(setParam('node_2', 'channels', 'RB'));
    await t.settle();
    expect(
      t
        .editor()
        .arriving()
        .map((trace) => trace.id),
    ).toEqual(['red', 'blue']);
    expect(t.said('.clipped')[0]).toContain('Clipped to black: 500 (25 %)');
    expect(t.said('.caution')[0]).toContain('Only some of the channels are stretched');
    expect([...(t.editor().result()[0]?.sums ?? [])]).toEqual([
      ...cumulative(transformedHistogram(channels[0] ?? [], mtfTransfer(levels(250 / 65535, 0.5, 1)))),
    ]);
    // the automatic stretch is of those two, linked
    t.button('Auto stretch').click();
    await t.settle();
    const linked = autoStretch([statistics?.channels[0], statistics?.channels[2]].flatMap((channel) => (channel ? [channel] : [])));
    expect(linked).not.toBeNull();
    expect(numbers()[0]).toBeCloseTo(linked?.c0 ?? NaN, 8);
    expect(numbers()[1]).toBeCloseTo(linked?.m ?? NaN, 8);
    expect(t.params()['channels']).toBe('RB');
    expect(t.store.undoLabel()).toBe('Auto stretch');
  });

  it('says of a greyscale image that Siril stretches it only with red among the channels', async () => {
    await t.arrive('grey');
    expect(
      t
        .editor()
        .arriving()
        .map((trace) => trace.id),
    ).toEqual(['grey']);
    t.store.apply(setParam('node_2', 'channels', 'GB'));
    await t.settle();
    expect(t.said('.waiting')).toEqual([
      'The image arriving is greyscale, and Siril stretches its one channel only with red among the channels.',
    ]);
    expect(t.all('.plot .trace').length).toBe(0);
    expect(t.button('Auto stretch').disabled).toBe(true);
    expect(t.said('.caution')[0]).toContain('The step changes nothing');
    t.store.apply(setParam('node_2', 'channels', 'RG'));
    await t.settle();
    expect(t.all('.plot.arriving .trace').length).toBe(1);
  });

  it('says what Siril would refuse', async () => {
    t.store.apply(setParam('node_2', 'mid', 1));
    await t.settle();
    expect(t.said('.caution')[0]).toContain("The step would fail: Siril's midtones balance is above 0 and below 1");
  });
});
