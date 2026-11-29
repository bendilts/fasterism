import { TestBed } from '@angular/core/testing';
import { CURVES, FILES, PICK } from '@fasterism/shared/tool/custom';
import { MTF } from '@fasterism/shared/tool/siril';
import { addStep as addStepOfSpan, connect, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import { StepStatuses } from '../execution/step-statuses';
import { fakeBackend } from '../files/fake-backend';
import { Linking } from './linking';
import { portKey } from './routing/route';
import { WorkflowStore } from './workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('linear and stretched images', () => {
  let store: WorkflowStore;
  let linking: Linking;
  let statuses: StepStatuses;

  /** What is in the way of a line from an output of a step to the image input of the curves step. */
  const toCurves = (node: 'node_2' | 'node_3') => {
    return linking.targets({ side: 'output', ref: { node, port: 'out_image' } }).get(portKey('node_4', 'in_image'))?.issue;
  };

  beforeEach(() => {
    fakeBackend(() => undefined);
    store = TestBed.inject(WorkflowStore);
    linking = TestBed.inject(Linking);
    statuses = TestBed.inject(StepStatuses);
    // Files → Pick one frame → Histogram transformation, and curves with nothing connected yet
    store.apply(addStep(FILES.id, { column: 0, row: 0 }));
    store.apply(addStep(PICK.id, { column: 1, row: 0 }));
    store.apply(addStep(MTF.id, { column: 2, row: 0 }));
    store.apply(setParam('node_3', 'mid', 0.25)); // (at its default midtones of 0.5 a histogram transformation stretches nothing)
    store.apply(addStep(CURVES.id, { column: 3, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_files' }, { node: 'node_2', port: 'in_files' }));
    store.apply(connect({ node: 'node_2', port: 'out_image' }, { node: 'node_3', port: 'in_image' }));
  });

  it('lets no line bring curves an image known to be linear, and lets through what is not known', () => {
    expect(toCurves('node_2')).toBeUndefined();
    expect(toCurves('node_3')).toBeUndefined();

    store.apply(setParam('node_1', 'linearity', 'linear'));
    expect(toCurves('node_2')).toEqual({
      kind: 'linearity',
      message: '“Image” of Curves takes a stretched image, and “Pick one frame” gives a linear image: it has not been stretched yet',
    });
    expect(toCurves('node_3')).toBeUndefined();
    // judging a line changes nothing
    expect(Object.keys(store.workflow().graph.edges)).toHaveLength(2);
  });

  it('takes the document apart with a line in it only for a line that could be a mistake', () => {
    const tried = vi.spyOn(store, 'afterLine');
    // nothing is known of what Pick one frame gives: a line from it is no mistake anywhere, and none is tried
    toCurves('node_2');
    expect(tried).not.toHaveBeenCalled();
    // what the Histogram transformation gives is known, and so is what the files are once their step says so
    toCurves('node_3');
    expect(tried).toHaveBeenCalled();
    tried.mockClear();
    store.apply(setParam('node_1', 'linearity', 'linear'));
    toCurves('node_2');
    expect(tried).toHaveBeenCalled();
  });

  it('says so on a step whose line has become a mistake, and on the line', () => {
    store.apply(connect({ node: 'node_2', port: 'out_image' }, { node: 'node_4', port: 'in_image' }));
    expect(statuses.of(['node_4']).status).toBe('stale');
    expect(statuses.mistakeOn(['node_4'], 'in_image')).toBeUndefined();
    expect(statuses.arrivingKind(['node_4'], 'in_image')).toBe('unknown');

    // the files turn out to be linear: nothing is taken away, but the step cannot be generated like this
    store.apply(setParam('node_1', 'linearity', 'linear'));
    expect(statuses.arrivingKind(['node_4'], 'in_image')).toBe('linear');
    expect(statuses.of(['node_4'])).toEqual({
      status: 'error',
      label: expect.stringContaining('Cannot be generated: “Image” of Curves takes a stretched image'),
    });
    expect(statuses.shown(['node_4']).lines).toEqual([
      expect.objectContaining({ failed: true, text: expect.stringContaining('takes a stretched image') }),
    ]);
    expect(statuses.mistakeOn(['node_4'], 'in_image')).toContain('it has not been stretched yet');
    expect(statuses.of(['node_3']).status).toBe('stale');

    store.undo();
    expect(statuses.of(['node_4']).status).toBe('stale');
    expect(statuses.shown(['node_4']).lines).toEqual([]);
  });
});
