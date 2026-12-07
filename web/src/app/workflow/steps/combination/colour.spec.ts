import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import { addStep as addStepOfSpan, connect, type NewStep } from '@fasterism/shared/workflow/edit';
import type { NodeId } from '@fasterism/shared/workflow/ids';
import { Generations } from '../../../execution/generations';
import { fakeBackend } from '../../../files/fake-backend';
import { EditorPage } from '../../editor';
import { Selection } from '../../selection';
import { WorkflowStore } from '../../workflow-store';
import { generatedEvent } from '../sketch-testing';
import { KERNELS, type CombinationKey } from '../sketch/kernels';
import type { Combination } from './render';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

// An LRGB combination onto a colour image (its "Colour image" port): the colour image is the colour, as it is,
// and the luminance image takes the place of its lightness.

/** An image of one pixel: of the colour (r, g, b), or grey. */
const image = (...values: number[]): Float32Array[] => values.map((value) => Float32Array.of(value));
const IDLE = {
  measuring: false,
  measured: undefined,
  prepared: <T>(make: () => T): T => make(),
  kept: <T>(_: string, make: () => T): T => make(),
};
const EVEN: Combination['weights'] = { r: 1, g: 1, b: 1, l: 1 };

/** The combination kernel (../sketch/kernels.ts) run on one-pixel images: the pixel it makes. */
function combined(images: Float32Array[][], keys: readonly CombinationKey[], weights: Combination['weights'] = EVEN): number[] {
  const out = image(0, 0, 0);
  const band = { images, statistics: images.map(() => []), width: 1, rows: 1, top: 0, height: 1 };
  KERNELS.combination.run({ keys, combination: { weights } }, band, out, IDLE);
  return out.map((channel) => Number((channel[0] ?? Number.NaN).toFixed(6)));
}

describe('the images of a combination', () => {
  it('are R, G and B, each weighted', () => {
    expect(combined([image(0.6), image(0.3), image(0.2)], ['r', 'g', 'b'])).toEqual([0.6, 0.3, 0.2]);
    expect(combined([image(0.6), image(0.3), image(0.2)], ['r', 'g', 'b'], { r: 0.5, g: 2, b: 10, l: 1 })).toEqual([0.3, 0.6, 1]);
  });

  it('or a colour image, taken as it is whatever the weights of R, G and B', () => {
    expect(combined([image(0.6, 0.3, 0.2)], ['rgb'])).toEqual([0.6, 0.3, 0.2]);
    expect(combined([image(0.6, 0.3, 0.2)], ['rgb'], { r: 0.5, g: 2, b: 10, l: 1 })).toEqual([0.6, 0.3, 0.2]);
  });

  it('with a luminance image in place of the lightness of the colour (HSL), weighted', () => {
    // (0.6, 0.3, 0.3): hue 0, saturation 1/3, lightness 0.45; with a lightness of 0.8, (0.8667, 0.7333, 0.7333)
    expect(combined([image(0.6, 0.3, 0.3), image(0.8)], ['rgb', 'l'])).toEqual([0.866667, 0.733333, 0.733333]);
    expect(combined([image(0.6), image(0.3), image(0.3), image(0.8)], ['r', 'g', 'b', 'l'])).toEqual([0.866667, 0.733333, 0.733333]);
    expect(combined([image(0.6, 0.3, 0.3), image(0.4)], ['rgb', 'l'], { ...EVEN, l: 2 })).toEqual([0.866667, 0.733333, 0.733333]);
  });

  it('of an image of several channels on a port for one, the first is read', () => {
    expect(combined([image(0.6, 0.1, 0.9), image(0.3), image(0.2)], ['r', 'g', 'b'])).toEqual([0.6, 0.3, 0.2]);
  });

  it('takes a channel that has no image as black', () => {
    expect(combined([image(0.6), image(0.3)], ['r', 'g'])).toEqual([0.6, 0.3, 0]);
    expect(combined([image(0.4)], ['b'])).toEqual([0, 0, 0.4]);
  });

  it('cannot be put together without a colour', () => {
    expect(() => combined([image(0.6)], ['l'])).toThrow(/R, G and B/);
  });
});

describe('the combination step with a colour image', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;

  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const preview = () => page.querySelector('[data-node="node_2"] app-combination-step .preview');
  const generate = async (nodes: readonly NodeId[]) => {
    const prints = fingerprints(flatten(store.document()));
    TestBed.inject(Generations).receive(
      JSON.stringify(generatedEvent(nodes.map((node) => ({ node, fingerprint: prints.get(node) ?? '', image: `picture_${node}` })))),
    );
    await settle();
  };
  const open = async () => {
    TestBed.inject(Selection).set(['node_2'], []);
    page
      .querySelector('[data-node="node_2"] app-combination-step input[type="range"]')
      ?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
  };

  beforeEach(async () => {
    fakeBackend(() => undefined);
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    store.apply(addStep('tool_app_curves', { column: 0, row: 0 }));
    store.apply(addStep('tool_siril_lrgb', { column: 1, row: 0 }));
    // node_3 makes the L: another tool, so that it is not node_1 over again (generated with it)
    store.apply(addStep('tool_siril_mtf', { column: 0, row: 1 }));
    await settle();
  });

  it('previews the colour image with an L, without R, G and B, once both have pictures', async () => {
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_rgb' }));
    store.apply(connect({ node: 'node_3', port: 'out_image' }, { node: 'node_2', port: 'in_l' }));
    await settle();
    await open();
    expect(preview()?.textContent).toContain('no picture of every image arriving here yet');
    await generate(['node_1']);
    // the L connected is waited for
    expect(preview()?.querySelector('app-combination-preview')).toBeNull();
    await generate(['node_1', 'node_3']);
    expect(preview()?.querySelector('app-combination-preview')).not.toBeNull();
  });

  it('has the weight of L alone: a colour image is taken as it is', async () => {
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_rgb' }));
    await settle();
    const labels = [...page.querySelectorAll('[data-node="node_2"] app-combination-step input[type="range"]')].map((slider) =>
      slider.getAttribute('aria-label'),
    );
    expect(labels).toEqual(['Weight L']);
  });

  it('says in place of the picture why the step could not run: no luminance, no colour, or two colours', async () => {
    await open();
    expect(preview()?.textContent).toContain('Nothing arrives on L');
    store.apply(connect({ node: 'node_3', port: 'out_image' }, { node: 'node_2', port: 'in_l' }));
    await settle();
    expect(preview()?.textContent).toContain('needs its colour');
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_rgb' }));
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_r' }));
    await settle();
    expect(preview()?.textContent).toContain('not from both');
  });
});
