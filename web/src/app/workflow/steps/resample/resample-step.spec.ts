import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import { addStep as addStepOfSpan, connect, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import { Generations } from '../../../execution/generations';
import { fakeBackend } from '../../../files/fake-backend';
import { EditorPage } from '../../editor';
import { WorkflowStore } from '../../workflow-store';
import { generatedEvent } from '../sketch-testing';
import { resampledNote } from './resample-step';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('what a Resample step says of the size it gives', () => {
  it('says the size from the image arriving, or why it cannot', () => {
    const size = { width: 1001, height: 667 };
    expect(resampledNote({ mode: 'RelativeDimensions', xSize: 0.5 }, size)).toBe('Gives 501 × 334 px, from 1001 × 667 px.');
    expect(resampledNote({ mode: 'RelativeDimensions', xSize: 2.5 }, size)).toBe('Gives 2503 × 1668 px, from 1001 × 667 px.');
    expect(resampledNote({ mode: 'RelativeDimensions', xSize: 1 }, size)).toBe('Leaves the image at 1001 × 667 px.');
    expect(resampledNote({ mode: 'AbsolutePixels', absoluteMode: 'ForceLongestSide', xSize: 700 }, size)).toBe(
      'Gives 700 × 466 px, from 1001 × 667 px.',
    );
    expect(resampledNote({}, 'none')).toContain('once the step before this one has been generated');
    expect(resampledNote({}, 'unknown')).toContain('size of the image arriving is not known');
  });

  it('says what the step refuses: a size of fewer than 10 pixels, which Siril does not take', () => {
    const size = { width: 1001, height: 667 };
    expect(resampledNote({ mode: 'AbsolutePixels', absoluteMode: 'ForceWidth', xSize: 8 }, size)).toBe(
      'The step would fail: Siril resamples to 10 pixels or more.',
    );
    // a factor Siril does not take is asked for as the width it comes to
    expect(resampledNote({ xSize: 0.1 }, size)).toBe('Gives 100 × 67 px, from 1001 × 667 px.');
    expect(resampledNote({ xSize: 0.001 }, size)).toBe('The step would fail: Siril resamples to 10 pixels or more.');
  });
});

describe('the Resample step', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;
  let size: { width: number; height: number } | undefined;

  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    }
  };
  const note = () => page.querySelector('[data-node="node_2"] app-resample-step .field-note')?.textContent.trim();
  /** The setting the note is said under: the one before it. */
  const under = () =>
    page
      .querySelector('[data-node="node_2"] app-resample-step .field-note')
      ?.previousElementSibling?.querySelector('.name')
      ?.textContent.trim();
  /** Pick one frame (node_1) has been generated as it is now and gave an image. */
  const generated = async () => {
    const print = fingerprints(flatten(store.document())).get('node_1') ?? '';
    TestBed.inject(Generations).receive(JSON.stringify(generatedEvent([{ node: 'node_1', fingerprint: print, image: 'abc' }])));
    await settle();
  };

  beforeEach(async () => {
    size = { width: 6000, height: 4000 };
    fakeBackend((request) => (request.path === '/api/pictures/abc/size' && size ? { body: size } : undefined));
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    store.apply(addStep('tool_app_pick', { column: 0, row: 0 }));
    store.apply(addStep('tool_siril_resample', { column: 1, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_image' }));
    await settle();
  });

  it('says the size it gives under the factor, as the factor changes', async () => {
    expect(note()).toBe('The size this gives is said here once the step before this one has been generated.');
    expect(under()).toBe('Factor, or width or longest side (px)');
    await generated();
    expect(note()).toBe('Leaves the image at 6000 × 4000 px.');
    store.apply(setParam('node_2', 'xSize', 0.25));
    await settle();
    expect(note()).toBe('Gives 1500 × 1000 px, from 6000 × 4000 px.');
    // (a factor beyond what Siril takes is asked for as the width it comes to)
    store.apply(setParam('node_2', 'xSize', 6));
    await settle();
    expect(note()).toBe('Gives 36000 × 24000 px, from 6000 × 4000 px.');
  });

  it('says it under the size that decides it, where a size in pixels is given', async () => {
    await generated();
    store.apply(setParam('node_2', 'mode', 'AbsolutePixels'));
    store.apply(setParam('node_2', 'xSize', 1200));
    await settle();
    expect(under()).toBe('Factor, or width or longest side (px)');
    expect(note()).toBe('Gives 1200 × 800 px, from 6000 × 4000 px.');
    store.apply(setParam('node_2', 'absoluteMode', 'ForceHeight'));
    store.apply(setParam('node_2', 'ySize', 1000));
    await settle();
    expect(under()).toBe('Height (px)');
    expect(note()).toBe('Gives 1500 × 1000 px, from 6000 × 4000 px.');
    store.apply(setParam('node_2', 'absoluteMode', 'ForceLongestSide'));
    await settle();
    expect(under()).toBe('Factor, or width or longest side (px)');
    expect(note()).toBe('Gives 1200 × 800 px, from 6000 × 4000 px.');
  });

  it('says when the size of the image arriving is not known', async () => {
    size = undefined;
    await generated();
    expect(note()).toContain('size of the image arriving is not known');
  });
});
