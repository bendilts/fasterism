import { TestBed } from '@angular/core/testing';
import { compositeFile } from '@fasterism/shared/workflow/composites';
import { addStep as addStepOfSpan, renameStep, type NewStep } from '@fasterism/shared/workflow/edit';
import { fakeBackend, type FakeRequest, type FakeResponse } from '../files/fake-backend';
import { Selection } from '../workflow/selection';
import { WorkflowStore } from '../workflow/workflow-store';
import { CompositeSaver } from './composite-saver';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('CompositeSaver', () => {
  let store: WorkflowStore;
  let selection: Selection;
  let saver: CompositeSaver;
  let requests: FakeRequest[];
  let answer: FakeResponse;
  /** The names of the composites the server lists as saved. */
  let listed: string[];
  /** What each of them says of when to use it, by name. */
  let guidance: Record<string, string>;
  const library = {
    directory: '/home/me/astro/Composites',
    root: { name: '', path: '', folders: [], composites: [] },
    trash: { name: 'Trash', path: 'Trash', folders: [], composites: [] },
  };
  const saves = () => requests.filter((r) => r.path === '/api/composites/save').map((r) => r.body);
  const step = () => store.workflow().graph.nodes['node_1'];

  beforeEach(() => {
    answer = { body: library };
    listed = [];
    guidance = {};
    requests = fakeBackend(({ path }) =>
      path === '/api/composites/save'
        ? answer
        : path === '/api/composites'
          ? {
              body: {
                ...library,
                root: {
                  ...library.root,
                  composites: listed.map((name) => ({
                    name,
                    path: name,
                    modified: 0,
                    ...(guidance[name] ? { guidance: guidance[name] } : {}),
                  })),
                },
              },
            }
          : undefined,
    );
    store = TestBed.inject(WorkflowStore);
    selection = TestBed.inject(Selection);
    saver = TestBed.inject(CompositeSaver);
    store.apply(addStep('tool_app_composite', { column: 0, row: 0 }));
    store.apply(addStep('tool_app_jpeg', { column: 1, row: 0 }));
  });

  it('is for one selected composite step, and nothing else', () => {
    expect(saver.candidate()).toBeUndefined();
    selection.set(['node_2'], []);
    expect(saver.candidate()).toBeUndefined();
    selection.set(['node_1', 'node_2'], []);
    expect(saver.candidate()).toBeUndefined();
    selection.set(['node_1'], []);
    expect(saver.candidate()?.id).toBe('node_1');
  });

  it('asks what to call a composite, starting with its name, and when to use it, and saves both', async () => {
    store.apply(renameStep('node_1', 'Finish'));
    selection.set(['node_1'], []);
    await saver.save();
    expect(saves()).toEqual([]);
    expect(saver.asking()).toMatchObject({ name: 'Finish', guidance: '' });
    expect(saver.asking()?.problem).toBeUndefined();

    await saver.confirm('Finish', ' After the stretch, on a colour image. ');
    const saved = step();
    expect(saved?.tool).toBe('tool_app_composite');
    if (saved?.tool !== 'tool_app_composite') return;
    expect(saves()).toEqual([
      { path: 'Finish', composite: compositeFile(saved, 'Finish', 'After the stretch, on a colour image.'), replace: false },
    ]);
    expect(saves()[0]).toMatchObject({ composite: { guidance: 'After the stretch, on a colour image.' } });
    expect(saver.asking()).toBeUndefined();
    expect(saver.done()).toBe('Finish');
  });

  it('says nothing in the file of when to use a composite where nothing was typed', async () => {
    store.apply(renameStep('node_1', 'Finish'));
    selection.set(['node_1'], []);
    await saver.save();
    await saver.confirm('Finish', '  ');
    expect(saves()[0]).not.toHaveProperty('composite.guidance');
  });

  it('asks for a name when the composite has none, and gives the step that name', async () => {
    selection.set(['node_1'], []);
    await saver.save();
    expect(saves()).toEqual([]);
    expect(saver.asking()?.name).toBe('');

    // a name no file can have is said, and asked for again
    await saver.confirm('a/b');
    expect(saves()).toEqual([]);
    expect(saver.asking()?.problem).toMatch(/cannot contain/);

    await saver.confirm('  Shrink stars ');
    expect(saves()).toMatchObject([{ path: 'Shrink stars', replace: false }]);
    expect(saver.asking()).toBeUndefined();
    expect(saver.done()).toBe('Shrink stars');
    expect(step()?.label).toBe('Shrink stars');
    expect(store.undoLabel()).toBe('Rename step');
  });

  it('asks before replacing a saved composite of the same name, and keeps the step as it is called under another name', async () => {
    store.apply(renameStep('node_1', 'Finish'));
    selection.set(['node_1'], []);
    answer = { status: 409, body: { error: 'There already is the composite “Finish”.' } };
    await saver.save();
    await saver.confirm('Finish');
    expect(saver.done()).toBeUndefined();
    expect(saver.asking()).toMatchObject({ name: 'Finish', taken: 'Finish' });

    // the same name again is to replace it
    answer = { body: library };
    await saver.confirm('Finish');
    expect(saves()).toMatchObject([
      { path: 'Finish', replace: false },
      { path: 'Finish', replace: true },
    ]);
    expect(saver.done()).toBe('Finish');

    // another name is not: and the step, which has a name, keeps it
    answer = { status: 409, body: { error: 'taken' } };
    await saver.save();
    await saver.confirm('Finish');
    answer = { body: library };
    await saver.confirm('Finish 2');
    expect(saves().at(-1)).toMatchObject({ path: 'Finish 2', replace: false });
    expect(step()?.label).toBe('Finish');
  });

  it('asks before anything is sent when the list already has a composite of that name', async () => {
    store.apply(renameStep('node_1', 'Finish'));
    selection.set(['node_1'], []);
    listed = ['Finish'];
    guidance = { Finish: 'What the one there says.' };
    await saver.save();
    expect(saves()).toEqual([]);
    // (what the composite it would replace says of when to use it is what the box starts with)
    expect(saver.asking()).toMatchObject({ name: 'Finish', taken: 'Finish', guidance: 'What the one there says.' });
    // another name that is taken too is asked about in turn; a free one is saved
    listed = ['Finish', 'Other'];
    await saver.confirm('Other');
    expect(saves()).toEqual([]);
    expect(saver.asking()).toMatchObject({ name: 'Other', taken: 'Other' });
    await saver.confirm('Other');
    expect(saves()).toMatchObject([{ path: 'Other', replace: true }]);
    expect(saver.done()).toBe('Other');
  });

  it('says why a save failed, and saves nothing more when the dialog is left', async () => {
    store.apply(renameStep('node_1', 'Finish'));
    selection.set(['node_1'], []);
    answer = { status: 503, body: { error: 'No home directory is set yet.' } };
    await saver.save();
    await saver.confirm('Finish');
    expect(saver.asking()).toMatchObject({ name: 'Finish', problem: 'No home directory is set yet.', taken: undefined });
    saver.cancel();
    expect(saver.asking()).toBeUndefined();
    expect(saver.done()).toBeUndefined();
  });
});
