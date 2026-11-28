import { TestBed } from '@angular/core/testing';
import { addStep as addStepOfSpan, connect, removeItems, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import { Selection } from './selection';
import { WorkflowStore } from './workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('Selection', () => {
  let store: WorkflowStore;
  let selection: Selection;
  const nodes = () => [...selection.nodes()].sort();
  const edges = () => [...selection.edges()].sort();

  beforeEach(() => {
    store = TestBed.inject(WorkflowStore);
    selection = TestBed.inject(Selection);
    // Files → Pick one frame, and a composite step beside them
    store.apply(addStep('tool_app_files', { column: 0, row: 0 }));
    store.apply(addStep('tool_app_pick', { column: 1, row: 0 }));
    store.apply(addStep('tool_app_composite', { column: 0, row: 1 }));
    store.apply(connect({ node: 'node_1', port: 'out_files' }, { node: 'node_2', port: 'in_files' }));
  });

  it('toggles a step or a line in and out, leaving the rest as it is', () => {
    expect(selection.empty()).toBe(true);
    selection.toggle({ node: 'node_1' });
    selection.toggle({ node: 'node_2' });
    selection.toggle({ edge: 'edge_1' });
    expect(nodes()).toEqual(['node_1', 'node_2']);
    expect(edges()).toEqual(['edge_1']);
    selection.toggle({ node: 'node_1' });
    expect(nodes()).toEqual(['node_2']);
    expect(edges()).toEqual(['edge_1']);
    selection.toggle({ edge: 'edge_1' });
    expect(edges()).toEqual([]);
    expect(selection.empty()).toBe(false);
    selection.clear();
    expect(selection.empty()).toBe(true);
  });

  it('does not hold what is no longer in the workflow, and has it again when undo brings it back', () => {
    selection.set(['node_1', 'node_2'], ['edge_1']);
    store.apply(removeItems({ nodes: ['node_2'], edges: [] }));
    // the step is gone, and the line to it with it
    expect(nodes()).toEqual(['node_1']);
    expect(edges()).toEqual([]);
    store.undo();
    expect(nodes()).toEqual(['node_1', 'node_2']);
    expect(edges()).toEqual(['edge_1']);
    // undo is not about the selection: it stays what it was through redo as well
    store.redo();
    expect(nodes()).toEqual(['node_1']);
  });

  it('is empty wherever it was not made: inside a composite step, and back outside for what was selected in there', () => {
    selection.set(['node_1'], ['edge_1']);
    store.enter('node_3');
    expect(selection.empty()).toBe(true);
    store.leaveTo(0);
    expect(nodes()).toEqual(['node_1']);
    expect(edges()).toEqual(['edge_1']);

    store.enter('node_3');
    store.apply(addStep('tool_app_files', { column: 0, row: 0 }));
    selection.set(['node_1'], []); // the step inside, which has the id of one outside
    expect(nodes()).toEqual(['node_1']);
    store.leaveTo(0);
    expect(selection.empty()).toBe(true);
  });

  it('is the same set for as long as it has the same members, whatever else is edited', () => {
    selection.set(['node_1'], ['edge_1']);
    const before = { nodes: selection.nodes(), edges: selection.edges() };
    store.apply(setParam('node_1', 'path', 'elsewhere'));
    expect(selection.nodes()).toBe(before.nodes);
    expect(selection.edges()).toBe(before.edges);
    selection.toggle({ node: 'node_2' });
    expect(selection.nodes()).not.toBe(before.nodes);
  });
});
