import { emptyWorkflow } from '@fasterism/shared/workflow/workflow';
import { addStep } from '@fasterism/shared/workflow/edit';
import type { Workflow } from '@fasterism/shared/workflow/workflow';
import { backPath, filesBase, insidePath, schemeOf, standIn, stepAlone, stepPath } from './stand-in';

describe('the viewer’s stand-in for the server', () => {
  const at = (search: string) => filesBase({ search, origin: 'https://fasterism.com' });

  it('takes the folder of the workflow’s files from the address, if it is a path of the same site', () => {
    expect(at('?files=/media/examples/01a2428f-450b-752a-a58f-8bdee44a5c90/')).toBe(
      '/media/examples/01a2428f-450b-752a-a58f-8bdee44a5c90/',
    );
    expect(at('?files=%2Ffiles%2F')).toBe('/files/');
  });

  it('takes nothing that could name another site, or lead out of the folder', () => {
    for (const given of [
      '',
      '?files=',
      '?files=https://elsewhere.example/x/',
      '?files=//elsewhere.example/x/',
      '?files=/a/../b/',
      '?files=/no-slash',
      '?files=/a b/',
    ]) {
      expect(at(given)).toBeUndefined();
    }
  });

  it('leads back only to a path of the same site', () => {
    expect(backPath({ search: '?files=/f/&back=/examples/tadpole' })).toBe('/examples/tadpole');
    for (const given of [
      '',
      '?back=https://elsewhere.example/',
      '?back=//elsewhere.example',
      '?back=javascript:alert(1)',
      '?back=/a/../b',
    ]) {
      expect(backPath({ search: given })).toBeUndefined();
    }
  });

  it('is confined to a composite only by the ids of steps that lead to one', () => {
    expect(insidePath({ search: '?files=/f/&inside=node_a' })).toEqual(['node_a']);
    expect(insidePath({ search: '?inside=node_a%2Fnode_b-2' })).toEqual(['node_a', 'node_b-2']);
    for (const given of ['', '?inside=', '?inside=a', '?inside=node_a/', '?inside=node_a/../node_b', '?inside=node_a b']) {
      expect(insidePath({ search: given })).toBeUndefined();
    }
  });

  it('shows one composite step alone only by the ids of steps that lead to one', () => {
    expect(stepPath({ search: '?files=/f/&step=node_a%2Fnode_b' })).toEqual(['node_a', 'node_b']);
    expect(stepPath({ search: '?step=../x' })).toBeUndefined();
    expect(stepPath({ search: '' })).toBeUndefined();
  });

  it('is light or dark as the address says, or as the browser prefers', () => {
    expect(schemeOf({ search: '?scheme=dark' })).toBe('dark');
    expect(schemeOf({ search: '?scheme=light' })).toBe('light');
    expect(schemeOf({ search: '?scheme=red' })).toBeUndefined();
    expect(schemeOf({ search: '' })).toBeUndefined();
  });

  it('makes a workflow of one composite step: the step as it was, as tall as it was, with nothing around it', () => {
    // a JPEG, and a composite four rows tall with a composite inside it
    let whole = addStep('tool_app_jpeg', { column: 0, row: 0 }, 1)(emptyWorkflow()).workflow as Workflow;
    whole = addStep('tool_app_composite', { column: 1, row: 0 }, 4)(whole).workflow as Workflow;
    const outer = whole.graph.nodes['node_2'];
    if (outer?.tool !== 'tool_app_composite') throw new Error('no composite');
    const inside = addStep('tool_app_composite', { column: 0, row: 0 }, 2)({ ...emptyWorkflow(), ...outer.params }).workflow as Workflow;
    whole = {
      ...whole,
      graph: {
        ...whole.graph,
        nodes: { ...whole.graph.nodes, node_2: { ...outer, label: 'Finish', params: { ...outer.params, ...inside } } },
      },
    };

    const alone = stepAlone(whole, ['node_2']);
    expect(alone?.title).toBe('Finish');
    expect(Object.keys(alone?.graph.nodes ?? {})).toEqual(['node_2']);
    expect(alone?.graph.nodes['node_2']).toBe(whole.graph.nodes['node_2']);
    expect(alone?.graph.edges).toEqual({});
    expect(alone?.layout).toEqual({
      columns: ['col_1'],
      rows: ['row_1', 'row_2', 'row_3', 'row_4'],
      cells: { col_1: { row_1: 'node_2' } },
      spans: { node_2: 4 },
    });
    // one inside another is found by the way to it, with the height it has there
    const [inner] = Object.keys(inside.graph.nodes);
    expect(stepAlone(whole, ['node_2', inner as 'node_1'])?.layout.rows).toHaveLength(2);
    // a step that is no composite, or is not there, is none to show
    expect(stepAlone(whole, ['node_1'])).toBeUndefined();
    expect(stepAlone(whole, ['node_9'])).toBeUndefined();
    expect(stepAlone(whole, ['node_1', 'node_2'])).toBeUndefined();
  });

  it('answers what the editor asks from the files, with a connection that opens: the editor asks about the steps only while connected', async () => {
    const before = { fetch: globalThis.fetch, events: (globalThis as { EventSource?: unknown }).EventSource };
    const fetched: string[] = [];
    const files = (input: RequestInfo | URL): Promise<Response> => {
      const address = String(input);
      fetched.push(address);
      return Promise.resolve(new Response(JSON.stringify(address.endsWith('workflow.json') ? emptyWorkflow() : {})));
    };
    try {
      standIn('/files/', files);
      const events = new EventSource('/api/generations/events');
      const opened = new Promise<void>((resolve) => (events.onopen = () => resolve()));
      await opened;
      expect(events.readyState).toBe(EventSource.OPEN);

      const opening = await fetch('/api/workflows/file?path=x');
      expect(opening.status).toBe(200);
      expect(fetched).toEqual(['/files/workflow.json', '/files/runs.json']);
      const statuses = await fetch('/api/steps/statuses', { method: 'POST', body: JSON.stringify({ fingerprints: ['none'] }) });
      expect(await statuses.json()).toEqual({ statuses: {} });
      expect((await fetch('/api/anything/else')).status).toBe(404);
    } finally {
      globalThis.fetch = before.fetch;
      Object.defineProperty(globalThis, 'EventSource', { value: before.events, configurable: true });
    }
  });
});
