import { TestBed } from '@angular/core/testing';
import { addStep as addStepOfSpan, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import type { LiveEvent, LiveRequest, SaveInfo } from '@fasterism/shared/workflow/library';
import { emptyWorkflow, type Workflow } from '@fasterism/shared/workflow/workflow';
import { Generations } from '../execution/generations';
import { WorkflowStore } from '../workflow/workflow-store';
import { fakeBackend, type FakeRequest } from './fake-backend';
import { LIVE_CONNECTION, LiveSocket, RECONNECT_FIRST_MS, type LiveConnection } from './live-socket';
import { RETRY_FIRST_MS, RETRY_MAX_MS, WorkflowFile } from './workflow-file';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('WorkflowFile', () => {
  let file: WorkflowFile;
  let store: WorkflowStore;
  let requests: FakeRequest[];
  /** What the fake server has: the workflow by path, its saves, and whether the next save is to be refused as out of date. */
  let files: Map<string, Workflow>;
  let saves: { info: SaveInfo; workflow: Workflow }[];
  let conflict: boolean;
  /** The connections of the live socket that were opened, and what was said on them. */
  let connections: LiveConnection[];
  let said: LiveRequest[];
  /** The server says something on the live socket. */
  const tell = (event: LiveEvent) => {
    const hear = connections.at(-1)?.onmessage as ((message: MessageEvent) => void) | null | undefined;
    hear?.(new MessageEvent('message', { data: JSON.stringify(event) }));
  };
  /** Somebody else saves the workflow: the server has it, and (with `told`) says so on the live socket. */
  const elsewhere = (workflow: Workflow, told = true, path = 'Nebulae/Wizard') => {
    saves.push({ info: { version: saves.length, time: 1000 + saves.length * 1000, label: 'Elsewhere' }, workflow });
    files.set(path, workflow);
    if (told) tell({ type: 'changed', current: { path, workflow, revision: saves.length } });
  };
  /** The workflow as the server has it, with one more step (of a tool) in a row of its own at the bottom. */
  const withStep = (tool: 'tool_app_jpeg' | 'tool_app_files' | 'tool_app_pick'): Workflow => {
    const has = files.get('Nebulae/Wizard') ?? emptyWorkflow();
    // sound: an edit of a valid workflow gives a valid workflow
    return addStep(tool, { column: 0, row: has.layout.rows.length })(has).workflow as Workflow;
  };
  const tools = () => Object.values(store.document().graph.nodes).map((node) => node.tool);

  /** Lets the effects run and everything asked of the server so far be answered. */
  const settle = async () => {
    TestBed.tick();
    await file.settled();
    TestBed.tick();
    await file.settled();
  };
  const sent = (method: string, path: string) => requests.filter((r) => r.method === method && r.path === path).map((r) => r.body);
  const edit = () => store.apply(addStep('tool_app_jpeg', { column: 0, row: 0 }));
  /** The backend as it answers when all is well, and how many requests did not reach it while it was `offline`. */
  let backend: typeof fetch;
  let unanswered: number;
  const offline = () => {
    unanswered = 0;
    globalThis.fetch = (() => {
      unanswered++;
      return Promise.reject(new Error('offline'));
    }) as typeof fetch;
  };
  const online = () => {
    globalThis.fetch = backend;
  };
  /** Whether a promise has been settled by now, and with what. */
  const outcome = async <T>(promise: Promise<T>): Promise<T | 'pending'> => {
    for (let turn = 0; turn < 20; turn++) await Promise.resolve();
    return Promise.race([promise, Promise.resolve<'pending'>('pending')]);
  };

  beforeEach(async () => {
    files = new Map([['Nebulae/Wizard', { ...emptyWorkflow(), title: 'Wizard' }]]);
    saves = [{ info: { version: 0, time: 1000, label: 'Create' }, workflow: { ...emptyWorkflow(), title: 'Wizard' } }];
    conflict = false;
    requests = fakeBackend(({ method, path, query, body }) => {
      const asked = query.get('path') ?? '';
      if (method === 'GET' && path === '/api/workflows/file') {
        const workflow = files.get(asked);
        return workflow
          ? { body: { path: asked, workflow, revision: saves.length } }
          : { status: 404, body: { error: 'no such workflow' } };
      }
      if (method === 'PUT' && path === '/api/workflows/file') {
        const request = body as { path: string; workflow: Workflow; label: string; base: number };
        if (!files.has(request.path)) return { status: 404, body: { error: 'There is no workflow (any more)' } };
        if (conflict) return { status: 409, body: { error: 'changed somewhere else' } };
        if (request.base !== saves.length) {
          const current = { path: request.path, workflow: files.get(request.path), revision: saves.length };
          return { status: 409, body: { error: 'changed somewhere else', current } };
        }
        const info = { version: saves.length, time: 1000 + saves.length * 1000, label: request.label };
        saves.push({ info, workflow: request.workflow });
        files.set(request.path, request.workflow);
        return { body: { saves: [info], revision: saves.length } };
      }
      if (method === 'POST' && path === '/api/workflows/move') {
        const { from, to } = body as { from: string; to: string };
        if (files.has(to)) return { status: 409, body: { error: `There already is the workflow “${to}”.` } };
        const workflow = files.get(from);
        if (workflow) files.set(to, workflow);
        files.delete(from);
        return {
          body: {
            directory: '/home/me/Workflows',
            root: { name: '', path: '', folders: [], workflows: [] },
            trash: { name: 'Trash', path: 'Trash', folders: [], workflows: [] },
          },
        };
      }
      if (method === 'GET' && path === '/api/workflows/history') return { body: { saves: saves.map((save) => save.info) } };
      if (method === 'GET' && path === '/api/workflows/version') {
        const save = saves[Number(query.get('version'))];
        return save && { body: { path: asked, workflow: save.workflow } };
      }
      return undefined;
    });
    backend = globalThis.fetch;
    connections = [];
    said = [];
    const open = (): LiveConnection => {
      const connection: LiveConnection = {
        send: (text) => void said.push(JSON.parse(String(text)) as LiveRequest),
        close: () => undefined,
        onopen: null,
        onmessage: null,
        onclose: null,
      };
      connections.push(connection);
      return connection;
    };
    TestBed.configureTestingModule({ providers: [{ provide: LIVE_CONNECTION, useValue: open }] });
    file = TestBed.inject(WorkflowFile);
    store = TestBed.inject(WorkflowStore);
    await file.open('Nebulae/Wizard');
    await settle();
  });
  afterEach(() => vi.useRealTimers());

  it('opens a workflow without saving it, then saves every change, each to the revision the one before left', async () => {
    expect(file.path()).toBe('Nebulae/Wizard');
    expect(store.document().title).toBe('Wizard');
    expect(file.unsaved()).toBe(false);
    expect(sent('PUT', '/api/workflows/file')).toEqual([]);

    store.apply(addStep('tool_app_jpeg', { column: 0, row: 0 }));
    expect(file.unsaved()).toBe(true);
    await settle();
    expect(file.unsaved()).toBe(false);
    store.apply(setParam('node_1', 'quality', 50));
    await settle();
    store.undo();
    await settle();
    expect(sent('PUT', '/api/workflows/file')).toMatchObject([
      { path: 'Nebulae/Wizard', label: 'Add JPEG', base: 1 },
      { path: 'Nebulae/Wizard', label: 'Change Quality', base: 2 },
      { path: 'Nebulae/Wizard', label: 'Undo Change Quality', base: 3 },
    ]);
    expect(files.get('Nebulae/Wizard')).toEqual(store.document());

    // the workflow that is open is not read again, so undo is still there
    await file.open('Nebulae/Wizard');
    expect(store.undoLabel()).toBe('Add JPEG');
  });

  it('stops saving, for good, once a save is refused and nothing says what the workflow is now', async () => {
    conflict = true;
    store.apply(addStep('tool_app_jpeg', { column: 0, row: 0 }));
    await settle();
    expect(file.conflict()).toBe('changed');
    expect(file.unsaved()).toBe(true);

    conflict = false;
    store.apply(setParam('node_1', 'quality', 50));
    await settle();
    await file.retry();
    expect(sent('PUT', '/api/workflows/file').length).toBe(1);
    expect(await file.rename('Other')).toContain('somewhere else');
    expect(files.get('Nebulae/Wizard')?.graph.nodes).toEqual({});
  });

  it('stops saving when the workflow is no longer where it was: moved, renamed or deleted elsewhere', async () => {
    // another window renames it
    files.set('Nebulae/Renamed', files.get('Nebulae/Wizard') ?? emptyWorkflow());
    files.delete('Nebulae/Wizard');
    store.apply(addStep('tool_app_jpeg', { column: 0, row: 0 }));
    await settle();
    expect(file.conflict()).toBe('gone');
    store.apply(setParam('node_1', 'quality', 50));
    await settle();
    expect(sent('PUT', '/api/workflows/file').length).toBe(1);
    // nothing was written anywhere
    expect(files.get('Nebulae/Renamed')?.graph.nodes).toEqual({});
    expect(files.has('Nebulae/Wizard')).toBe(false);

    await file.leave();
    expect(file.path()).toBeUndefined();
    expect(file.conflict()).toBeUndefined();
  });

  it('says so when a save fails for another reason, and saves on the next try', async () => {
    files.set('Nebulae/Wizard', emptyWorkflow());
    const real = globalThis.fetch;
    globalThis.fetch = (() => Promise.reject(new Error('offline'))) as typeof fetch;
    store.apply(addStep('tool_app_jpeg', { column: 0, row: 0 }));
    await settle();
    expect(file.saveError()).toBe('The backend is not answering.');
    expect(file.conflict()).toBeUndefined();
    globalThis.fetch = real;
    await file.retry();
    expect(file.saveError()).toBeUndefined();
    expect(file.unsaved()).toBe(false);
  });

  it('renames the file with the title, in the same folder, which is not an edit', async () => {
    store.apply(addStep('tool_app_jpeg', { column: 0, row: 0 }));
    expect(await file.rename('  Wizard SHO ')).toBeUndefined();
    expect(sent('POST', '/api/workflows/move')).toEqual([{ kind: 'workflow', from: 'Nebulae/Wizard', to: 'Nebulae/Wizard SHO' }]);
    expect(file.path()).toBe('Nebulae/Wizard SHO');
    expect(store.document().title).toBe('Wizard SHO');
    expect(store.undoLabel()).toBe('Add JPEG');
    // undo brings back the step's absence, not the old name
    store.undo();
    expect(store.document().title).toBe('Wizard SHO');
    await settle();
    expect(files.get('Nebulae/Wizard SHO')?.title).toBe('Wizard SHO');

    // a name that cannot be a file name, or is taken, changes nothing
    expect(await file.rename('a/b')).toContain('cannot contain');
    files.set('Nebulae/Taken', emptyWorkflow());
    expect(await file.rename('Taken')).toContain('There already is');
    expect(file.path()).toBe('Nebulae/Wizard SHO');
    expect(store.document().title).toBe('Wizard SHO');
  });

  it('shows a save from the history to be looked at only, and reverts to it as one more change', async () => {
    store.apply(addStep('tool_app_jpeg', { column: 0, row: 0 }));
    await settle();
    store.apply(setParam('node_1', 'quality', 50));
    await settle();
    file.openHistory();
    await settle();
    expect(file.saves()?.map((save) => save.label)).toEqual(['Create', 'Add JPEG', 'Change Quality']);

    const current = store.document();
    const first = file.saves()?.[1];
    if (!first) throw new Error('no save');
    await file.view(first);
    expect(file.viewing()).toEqual(first);
    expect(store.readOnly()).toBe(true);
    expect(store.workflow().graph.nodes['node_1']?.params).toMatchObject({ quality: 90 });
    // nothing changes what is looked at, nor the document behind it
    store.apply(setParam('node_1', 'quality', 10));
    store.undo();
    expect(store.document()).toBe(current);
    await settle();
    expect(sent('PUT', '/api/workflows/file').length).toBe(2);

    file.revert();
    expect(store.readOnly()).toBe(false);
    expect(file.viewing()).toBeUndefined();
    expect(store.document().graph.nodes['node_1']?.params).toMatchObject({ quality: 90 });
    expect(store.undoLabel()).toMatch(/^Revert to the version of /);
    await settle();
    // saved as a fourth save, and shown in the list without asking for it again
    expect(file.saves()?.length).toBe(4);
    store.undo();
    expect(store.document()).toBe(current);
  });

  describe('a save that fails', () => {
    it('is tried again by itself: after a second, then twice as long each time, up to half a minute', async () => {
      vi.useFakeTimers();
      offline();
      edit();
      await settle();
      expect(unanswered).toBe(1);
      expect(file.saveError()).toBe('The backend is not answering.');

      const waits: number[] = [];
      for (let tries = 2; tries <= 8; tries++) {
        let waited = 0;
        while (unanswered < tries && waited < 2 * RETRY_MAX_MS) {
          await vi.advanceTimersByTimeAsync(RETRY_FIRST_MS / 2);
          waited += RETRY_FIRST_MS / 2;
        }
        waits.push(waited);
      }
      expect(waits).toEqual([1000, 2000, 4000, 8000, 16_000, 30_000, 30_000]);

      // the backend is back: the next try saves, and nothing is tried after that
      online();
      await vi.advanceTimersByTimeAsync(RETRY_MAX_MS);
      expect(file.saveError()).toBeUndefined();
      expect(file.unsaved()).toBe(false);
      expect(sent('PUT', '/api/workflows/file')).toMatchObject([{ label: 'Add JPEG', base: 1 }]);
      await vi.advanceTimersByTimeAsync(10 * RETRY_MAX_MS);
      expect(sent('PUT', '/api/workflows/file').length).toBe(1);

      // and a failure after that waits a second again, not half a minute
      offline();
      store.apply(setParam('node_1', 'quality', 50));
      await settle();
      expect(unanswered).toBe(1);
      await vi.advanceTimersByTimeAsync(RETRY_FIRST_MS);
      expect(unanswered).toBe(2);
    });

    it('is tried again at once when the server is heard from again, and when the document changes', async () => {
      vi.useFakeTimers();
      offline();
      edit();
      await settle();
      await vi.advanceTimersByTimeAsync(RETRY_FIRST_MS + 2 * RETRY_FIRST_MS); // two more tries: the next is 4 s away
      expect(unanswered).toBe(3);

      store.apply(setParam('node_1', 'quality', 50));
      await settle();
      expect(unanswered).toBe(4);

      online();
      TestBed.inject(Generations).connected.set(true);
      await settle();
      expect(file.saveError()).toBeUndefined();
      expect(files.get('Nebulae/Wizard')).toEqual(store.document());
    });

    it('is tried again when the server says it failed (5xx), but not when it refuses the save as wrong', async () => {
      vi.useFakeTimers();
      let status = 503;
      let tries = 0;
      globalThis.fetch = (() => {
        tries++;
        return Promise.resolve(new Response(JSON.stringify({ error: 'No home directory' }), { status }));
      }) as typeof fetch;
      edit();
      await settle();
      expect(file.saveError()).toBe('No home directory');
      await vi.advanceTimersByTimeAsync(RETRY_FIRST_MS);
      expect(tries).toBe(2);

      status = 400;
      await vi.advanceTimersByTimeAsync(10 * RETRY_MAX_MS);
      expect(tries).toBe(3);
      expect(file.conflict()).toBeUndefined();
      // (the toolbar's "Try again" still does)
      await file.retry();
      expect(tries).toBe(4);
    });

    it('is never tried again after a conflict, nor once the workflow is gone', async () => {
      vi.useFakeTimers();
      conflict = true;
      edit();
      await settle();
      expect(file.conflict()).toBe('changed');
      conflict = false;
      TestBed.inject(Generations).connected.set(true);
      await settle();
      await vi.advanceTimersByTimeAsync(10 * RETRY_MAX_MS);
      expect(sent('PUT', '/api/workflows/file').length).toBe(1);

      await file.leave();
      files.set('Nebulae/Other', { ...emptyWorkflow(), title: 'Other' });
      await file.open('Nebulae/Other');
      files.delete('Nebulae/Other');
      edit();
      await settle();
      expect(file.conflict()).toBe('gone');
      await vi.advanceTimersByTimeAsync(10 * RETRY_MAX_MS);
      expect(sent('PUT', '/api/workflows/file').length).toBe(2);
    });

    it('went through after all if only its answer was lost: the next try finds that out, and is no conflict', async () => {
      // the server writes the save, and the answer does not arrive
      let lose = true;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const response = await backend(input, init);
        if (init?.method !== 'PUT' || !lose) return response;
        lose = false;
        throw new Error('connection lost');
      }) as typeof fetch;
      edit();
      await settle();
      expect(file.saveError()).toBe('The backend is not answering.');
      expect(files.get('Nebulae/Wizard')).toEqual(store.document());

      await file.retry();
      expect(file.conflict()).toBeUndefined();
      expect(file.saveError()).toBeUndefined();
      expect(file.unsaved()).toBe(false);
      // and what is changed after that is a change to the revision that save left
      store.apply(setParam('node_1', 'quality', 50));
      await settle();
      expect(sent('PUT', '/api/workflows/file')).toMatchObject([{ base: 1 }, { base: 1 }, { base: 2 }]);
      expect(files.get('Nebulae/Wizard')).toEqual(store.document());
    });

    it('is made to what somebody else saved meanwhile, if that is what the server has by the next try', async () => {
      offline();
      edit();
      await settle();
      online();
      elsewhere(withStep('tool_app_files'), false);
      await file.retry();
      expect(file.conflict()).toBeUndefined();
      expect(file.unsaved()).toBe(false);
      expect(tools().sort()).toEqual(['tool_app_files', 'tool_app_jpeg']);
      expect(files.get('Nebulae/Wizard')).toEqual(store.document());
    });
  });

  describe('with somebody else editing the same workflow', () => {
    const open = () => (connections.at(-1)?.onopen as (() => void) | null | undefined)?.();
    const close = () => (connections.at(-1)?.onclose as (() => void) | null | undefined)?.();

    it('says on the live socket which workflow it has open, at which revision, and again to a new connection', async () => {
      expect(connections.length).toBe(1);
      expect(said).toEqual([]);
      open();
      const client = TestBed.inject(LiveSocket).client;
      expect(said).toEqual([{ type: 'watch', path: 'Nebulae/Wizard', revision: 1, client }]);
      edit();
      await settle();
      // (its saves say who it is, so that it is not told of them; the server counts the revisions itself)
      expect(sent('PUT', '/api/workflows/file')).toMatchObject([{ client }]);
      expect(said.length).toBe(1);

      vi.useFakeTimers();
      close();
      expect(TestBed.inject(LiveSocket).connected()).toBe(false);
      await vi.advanceTimersByTimeAsync(RECONNECT_FIRST_MS);
      expect(connections.length).toBe(2);
      open();
      expect(said.at(-1)).toEqual({ type: 'watch', path: 'Nebulae/Wizard', revision: 2, client });

      await file.close();
      expect(said.at(-1)).toEqual({ type: 'unwatch' });
    });

    it('shows what they saved as soon as the server says so, with nothing to save', async () => {
      const theirs = withStep('tool_app_files');
      elsewhere(theirs);
      await settle();
      expect(store.document()).toEqual(theirs);
      expect(file.unsaved()).toBe(false);
      expect(sent('PUT', '/api/workflows/file')).toEqual([]);
      // it is not something that was done here
      expect(store.undoLabel()).toBeUndefined();

      // and what is done here next is a change to that
      store.apply(addStep('tool_app_jpeg', { column: 1, row: 0 }));
      await settle();
      expect(sent('PUT', '/api/workflows/file')).toMatchObject([{ label: 'Add JPEG', base: 2 }]);
      expect(tools().sort()).toEqual(['tool_app_files', 'tool_app_jpeg']);
    });

    it('makes a change that was refused as made to an old revision to what they saved, and saves that', async () => {
      // they save, and this window has not heard of it when it saves
      elsewhere(withStep('tool_app_files'), false);
      edit();
      await settle();
      expect(file.conflict()).toBeUndefined();
      expect(file.saveError()).toBeUndefined();
      expect(file.unsaved()).toBe(false);
      expect(sent('PUT', '/api/workflows/file')).toMatchObject([{ base: 1 }, { label: 'Add JPEG', base: 2 }]);
      // both added a step, which both called node_1: both are there
      expect(tools().sort()).toEqual(['tool_app_files', 'tool_app_jpeg']);
      expect(files.get('Nebulae/Wizard')).toEqual(store.document());
      // being told of it afterwards is no news
      tell({ type: 'changed', current: { path: 'Nebulae/Wizard', workflow: withStep('tool_app_pick'), revision: 2 } });
      await settle();
      expect(tools().sort()).toEqual(['tool_app_files', 'tool_app_jpeg']);
    });

    it('undoes what was done here and leaves what they did', async () => {
      edit();
      await settle();
      elsewhere(withStep('tool_app_files'));
      await settle();
      expect(tools().sort()).toEqual(['tool_app_files', 'tool_app_jpeg']);
      store.undo();
      await settle();
      expect(tools()).toEqual(['tool_app_files']);
      expect(files.get('Nebulae/Wizard')).toEqual(store.document());
      store.redo();
      await settle();
      expect(tools().sort()).toEqual(['tool_app_files', 'tool_app_jpeg']);
      expect(file.unsaved()).toBe(false);
    });

    it('takes in what they saved while a change made here could not be saved, and saves the change on top', async () => {
      offline();
      edit();
      await settle();
      expect(file.unsaved()).toBe(true);
      elsewhere(withStep('tool_app_files'));
      online();
      await settle();
      expect(file.unsaved()).toBe(false);
      expect(tools().sort()).toEqual(['tool_app_files', 'tool_app_jpeg']);
      expect(files.get('Nebulae/Wizard')).toEqual(store.document());
    });

    it('follows the workflow where it was moved to, and stops when it was deleted', async () => {
      edit();
      await settle();
      const workflow = files.get('Nebulae/Wizard') ?? emptyWorkflow();
      files.delete('Nebulae/Wizard');
      files.set('Stars/Sorcerer', workflow);
      tell({ type: 'moved', from: 'Nebulae/Wizard', to: 'Stars/Sorcerer' });
      await settle();
      expect(file.path()).toBe('Stars/Sorcerer');
      expect(store.document().title).toBe('Sorcerer');
      expect(file.unsaved()).toBe(false);
      store.apply(setParam('node_1', 'quality', 50));
      await settle();
      expect(sent('PUT', '/api/workflows/file').at(-1)).toMatchObject({ path: 'Stars/Sorcerer', base: 2 });
      expect(file.conflict()).toBeUndefined();

      tell({ type: 'gone', path: 'Stars/Sorcerer' });
      await settle();
      expect(file.conflict()).toBe('gone');
      store.apply(setParam('node_1', 'quality', 60));
      await settle();
      expect(sent('PUT', '/api/workflows/file').length).toBe(2);
    });
  });

  describe('letting go of the workflow', () => {
    it('needs no asking when everything is saved, or cannot be saved any more', async () => {
      expect(await file.mayLeave()).toBe(true);
      expect(file.unsavedQuestion()).toBeUndefined();
      expect(file.path()).toBe('Nebulae/Wizard');

      conflict = true;
      edit();
      await settle();
      expect(await file.mayLeave()).toBe(true);
      expect(await file.mayOpen('M31')).toBe(true);
    });

    it('waits for a save that is under way, and for a change that has not been sent yet', async () => {
      let answer: () => void = () => undefined;
      const held = new Promise<void>((resolve) => (answer = resolve));
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        await held;
        return backend(input, init);
      }) as typeof fetch;
      edit(); // (no effect has run yet: nothing has been sent)
      const leaving = file.mayLeave();
      expect(await outcome(leaving)).toBe('pending');
      expect(file.unsavedQuestion()).toBeUndefined();
      answer();
      expect(await leaving).toBe(true);
      expect(files.get('Nebulae/Wizard')).toEqual(store.document());
    });

    it('asks when the save fails: to stay keeps the changes, to leave gives them up', async () => {
      offline();
      edit();
      await settle();
      const leaving = file.mayLeave();
      const also = file.mayOpen('M31');
      expect(await outcome(leaving)).toBe('pending');
      expect(file.unsavedQuestion()).toBe('The backend is not answering.');
      expect(unanswered).toBe(3); // each tried once more before asking

      file.stay();
      expect(await leaving).toBe(false);
      expect(await also).toBe(false);
      expect(file.unsavedQuestion()).toBeUndefined();
      expect(file.path()).toBe('Nebulae/Wizard');
      expect(file.unsaved()).toBe(true);
      // the workflow that is open is no other one: nothing to ask
      expect(await file.mayOpen('Nebulae/Wizard')).toBe(true);

      const again = file.mayLeave();
      expect(await outcome(again)).toBe('pending');
      file.abandon();
      expect(await again).toBe(true);
      expect(file.path()).toBeUndefined();
      expect(file.unsaved()).toBe(false);
      expect(file.saveError()).toBeUndefined();
    });

    it('stops asking when the save goes through after all', async () => {
      vi.useFakeTimers();
      offline();
      edit();
      await settle();
      const leaving = file.mayLeave();
      expect(await outcome(leaving)).toBe('pending');
      online();
      await vi.advanceTimersByTimeAsync(RETRY_MAX_MS);
      expect(await leaving).toBe(true);
      expect(file.unsavedQuestion()).toBeUndefined();
      expect(file.path()).toBe('Nebulae/Wizard');
      expect(files.get('Nebulae/Wizard')).toEqual(store.document());
    });

    it('stays, for the conflict to be seen, when it is the save before leaving that finds it', async () => {
      conflict = true;
      edit();
      expect(await file.mayLeave()).toBe(false);
      expect(file.conflict()).toBe('changed');
      expect(file.unsavedQuestion()).toBeUndefined();
    });

    it('opens another workflow only once what is here is saved or given up', async () => {
      files.set('M31', { ...emptyWorkflow(), title: 'M31' });
      const failing = (() => Promise.reject(new Error('offline'))) as typeof fetch;
      const saving = (input: RequestInfo | URL, init?: RequestInit) =>
        init?.method === 'PUT' ? failing(input, init) : backend(input, init);
      globalThis.fetch = saving as typeof fetch;
      edit();
      await settle();

      const opening = file.open('M31');
      expect(await outcome(opening)).toBe('pending');
      expect(file.unsavedQuestion()).toBeDefined();
      file.stay();
      await opening;
      expect(file.path()).toBe('Nebulae/Wizard');
      expect(store.document().graph.nodes).not.toEqual({});

      const insisting = file.open('M31');
      expect(await outcome(insisting)).toBe('pending');
      file.abandon();
      await insisting;
      expect(file.path()).toBe('M31');
      expect(file.unsaved()).toBe(false);
      expect(files.get('Nebulae/Wizard')?.graph.nodes).toEqual({});
    });
  });
});
