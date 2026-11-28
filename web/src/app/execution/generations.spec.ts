import { TestBed } from '@angular/core/testing';
import type { Generation, GenerationEvent } from '@fasterism/shared/generation';
import { Generations } from './generations';

const generation = (id: string, status: Generation['status'], more: Partial<Generation> = {}): Generation => ({
  id,
  path: ['node_1'],
  label: `Target ${id}`,
  workflow: 'Wizard',
  status,
  queuedAt: 1000,
  startedAt: null,
  finishedAt: status === 'queued' || status === 'running' ? null : 2000,
  error: null,
  steps: [],
  ...more,
});

describe('Generations', () => {
  let generations: Generations;
  /** What the server answers to the next request: a list of generations. */
  let answer: Generation[];

  const send = (event: GenerationEvent) => generations.receive(JSON.stringify(event));
  const shown = () => generations.generations().map((g) => `${g.id} ${g.status}`);

  beforeEach(() => {
    answer = [];
    globalThis.fetch = (() => Promise.resolve(Response.json({ now: 5000, generations: answer }))) as typeof fetch;
    generations = TestBed.inject(Generations);
  });

  it('shows a snapshot as it is, puts a generation it has not heard of on top, and a newer state in the place of the older', () => {
    send({ type: 'snapshot', now: 1000, generations: [generation('b', 'queued'), generation('a', 'running')] });
    expect(shown()).toEqual(['b queued', 'a running']);
    expect(generations.active()).toBe(2);

    send({ type: 'update', now: 1100, generation: generation('c', 'queued') });
    expect(shown()).toEqual(['c queued', 'b queued', 'a running']);
    send({ type: 'update', now: 1200, generation: generation('a', 'completed') });
    send({ type: 'update', now: 1300, generation: generation('b', 'running') });
    expect(shown()).toEqual(['c queued', 'b running', 'a completed']);
    expect(generations.active()).toBe(2);

    // forgotten in the server: forgotten here
    send({ type: 'snapshot', now: 1400, generations: [generation('c', 'queued')] });
    expect(shown()).toEqual(['c queued']);
  });

  it('counts running times on the clock of the server', () => {
    send({ type: 'snapshot', now: 123_456, generations: [] });
    expect(generations.now()).toBe(123_456);
    send({ type: 'update', now: 123_999, generation: generation('a', 'running') });
    expect(generations.now()).toBe(123_999);
  });

  it('keeps a generation finished when an older word of it arrives late, but takes a later ending', async () => {
    send({ type: 'snapshot', now: 1000, generations: [generation('b', 'running'), generation('a', 'cancelled')] });
    send({ type: 'update', now: 1100, generation: generation('a', 'running') });
    expect(shown()).toEqual(['b running', 'a cancelled']);

    // the answer to a request, written before the events that have already been heard: only what is news counts
    send({ type: 'update', now: 1200, generation: generation('b', 'completed') });
    answer = [generation('c', 'queued'), generation('b', 'running'), generation('a', 'running')];
    await generations.cancel('a');
    expect(shown()).toEqual(['c queued', 'b completed', 'a cancelled']);
    expect(generations.now()).toBe(5000);

    send({ type: 'update', now: 5100, generation: generation('a', 'error', { error: 'It was not to be' }) });
    expect(shown()).toEqual(['c queued', 'b completed', 'a error']);
  });

  it('puts what a request queued on top, the last of it first, whether its answer or the events come first', async () => {
    send({ type: 'snapshot', now: 1000, generations: [generation('a', 'completed')] });
    // the events first: the answer, which lists them in the order they were queued, adds nothing
    send({ type: 'update', now: 1100, generation: generation('b', 'queued') });
    send({ type: 'update', now: 1100, generation: generation('c', 'queued') });
    answer = [generation('b', 'queued'), generation('c', 'queued')];
    await generations.cancel('none');
    expect(shown()).toEqual(['c queued', 'b queued', 'a completed']);

    // the answer first: the events that follow it change nothing
    answer = [generation('d', 'queued'), generation('e', 'queued')];
    await generations.cancel('none');
    expect(shown()).toEqual(['e queued', 'd queued', 'c queued', 'b queued', 'a completed']);
    send({ type: 'update', now: 1200, generation: generation('d', 'queued') });
    send({ type: 'update', now: 1200, generation: generation('e', 'queued') });
    expect(shown()).toEqual(['e queued', 'd queued', 'c queued', 'b queued', 'a completed']);
  });

  it('takes no notice of a message that is not an event', () => {
    send({ type: 'snapshot', now: 1000, generations: [generation('a', 'running')] });
    const malformed: unknown[] = [
      null,
      42,
      [],
      {},
      { type: 'snapshot', now: 2000 },
      { type: 'snapshot', now: '2000', generations: [] },
      { type: 'snapshot', now: 2000, generations: [{ id: 'b' }] },
      { type: 'update', now: 2000, generation: { ...generation('a', 'completed'), status: 'finished' } },
      { type: 'update', now: 2000, generation: { ...generation('a', 'completed'), steps: [{ id: 'node_1' }] } },
      { type: 'update', now: 2000, generations: [generation('a', 'completed')] },
      { type: 'forget', now: 2000, generation: generation('a', 'completed') },
    ];
    for (const message of malformed) generations.receive(JSON.stringify(message));
    for (const text of ['', 'not json', '{"type":"snapshot","now":2000,"generations":[', 'undefined']) generations.receive(text);
    expect(shown()).toEqual(['a running']);
    expect(generations.now()).toBe(1000);
    expect(generations.error()).toBeUndefined();
  });

  it('says why a request failed, and no longer once one goes through', async () => {
    globalThis.fetch = (() => Promise.resolve(Response.json({ error: 'No such generation' }, { status: 404 }))) as typeof fetch;
    await generations.cancel('gone');
    expect(generations.error()).toBe('No such generation');
    globalThis.fetch = (() => Promise.resolve(Response.json({ now: 5000, generations: [] }))) as typeof fetch;
    await generations.cancel('a');
    expect(generations.error()).toBeUndefined();
  });
});
