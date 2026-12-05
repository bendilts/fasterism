import { TestBed } from '@angular/core/testing';
import { addStep as addStepOfSpan, EditError, removeStep, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import { emptyWorkflow, type Workflow } from '@fasterism/shared/workflow/workflow';
import { WorkflowStore } from './workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('WorkflowStore', () => {
  let store: WorkflowStore;
  const nodeIds = () => Object.keys(store.workflow().graph.nodes);

  beforeEach(() => {
    store = TestBed.inject(WorkflowStore);
  });

  it('undoes and redoes edits in order, and a new edit forgets what was undone', () => {
    expect(store.undoLabel()).toBeUndefined();
    store.apply(addStep('tool_app_files', { column: 0, row: 0 }));
    store.apply(addStep('tool_app_jpeg', { column: 1, row: 0 }));
    store.apply(setParam('node_2', 'quality', 50));
    const full = store.workflow();
    expect(store.undoLabel()).toBe('Change Quality');

    store.undo();
    store.undo();
    expect(nodeIds()).toEqual(['node_1']);
    expect(store.undoLabel()).toBe('Add Files');
    expect(store.redoLabel()).toBe('Add JPEG');

    store.redo();
    store.redo();
    expect(store.workflow()).toBe(full);
    expect(store.redoLabel()).toBeUndefined();
    store.redo(); // nothing left: no effect
    expect(store.workflow()).toBe(full);

    store.undo();
    store.apply(removeStep('node_1'));
    expect(store.redoLabel()).toBeUndefined();
    expect(store.undoLabel()).toBe('Remove Files');
    store.undo();
    store.undo();
    store.undo();
    store.undo(); // one more than there is
    expect(store.workflow()).toEqual(emptyWorkflow());
  });

  it('records nothing for an edit that changes nothing or cannot be applied', () => {
    store.apply(addStep('tool_app_jpeg', { column: 0, row: 0 }));
    const before = store.workflow();
    store.apply(setParam('node_1', 'quality', 90));
    expect(() => store.apply(setParam('node_1', 'quality', 1000))).toThrow(EditError);
    // an edit that would leave an inconsistent document: a step in no cell
    expect(() =>
      store.apply((workflow) => ({
        label: 'Break it',
        workflow: { ...workflow, layout: { columns: [], rows: [], cells: {} } },
      })),
    ).toThrow(/not placed in any layout cell/);
    expect(store.workflow()).toBe(before);
    expect(store.undoLabel()).toBe('Add JPEG');
  });

  it('holds a document that cannot be written to', () => {
    store.apply(addStep('tool_app_files', { column: 0, row: 0 }));
    // what the types forbid is tried here through a cast
    const workflow = store.workflow() as Workflow;
    expect(() => {
      workflow.layout.columns.push('col_9');
    }).toThrow(TypeError);
    expect(() => {
      delete workflow.graph.nodes['node_1'];
    }).toThrow(TypeError);
    const step = workflow.graph.nodes['node_1'];
    expect(() => {
      if (step?.tool === 'tool_app_files') step.params.path = '/elsewhere';
    }).toThrow(TypeError);
  });

  it('load replaces the document and starts history over', () => {
    store.apply(addStep('tool_app_files', { column: 0, row: 0 }));
    const saved = store.workflow();
    store.apply(removeStep('node_1'));
    store.load(saved);
    expect(store.workflow()).toBe(saved);
    expect(store.undoLabel()).toBeUndefined();
  });

  it('confined to a composite, shows its inside and leaves no further out than that', () => {
    store.apply(addStep('tool_app_composite', { column: 0, row: 0 }));
    store.enter('node_1');
    store.apply(addStep('tool_app_composite', { column: 0, row: 0 }));
    store.leaveTo(0);

    // (it may be said before the document is there: the place holds once it is)
    store.confine(['node_1']);
    expect(store.floor()).toBe(1);
    expect(store.level()).toBe('node_1');
    store.enter('node_1');
    expect(store.level()).toBe('node_1/node_1');
    store.leaveTo(0);
    expect(store.level()).toBe('node_1');

    // a document that arrives afterwards is shown from there too
    const whole = store.document();
    store.load(emptyWorkflow());
    expect(store.level()).toBe('');
    store.load(whole);
    expect(store.level()).toBe('node_1');
  });
});
