import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { encodeHistogram, encodeValues, type PictureStatistics } from '@fasterism/shared/picture/values';
import { fetched, PictureData, valueOf, type Fetched } from './picture-values';

const STATISTICS: PictureStatistics = {
  channels: [{ median: 0.002, mad: 0.001, minimum: 0, maximum: 0.5, mean: 0.003 }],
  stretch: { c0: 0.0001, m: 0.01, c1: 1 },
};
const VALUES = { width: 2, height: 1, channels: [Float32Array.from([0.25, 0.5])] };
const HISTOGRAM = { bins: 4, channels: [Uint32Array.from([1, 0, 0, 1])] };

/** A turn of the event loop: what was fetched is in. */
const turn = () => new Promise((resolve) => setTimeout(resolve));

describe('PictureData', () => {
  /** Every address asked for, in order. */
  let asked: string[];
  /** The addresses the backend has nothing at. */
  let missing: Set<string>;
  let data: PictureData;

  beforeEach(() => {
    asked = [];
    missing = new Set();
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
      const url = String(input);
      asked.push(url);
      if (missing.has(url)) return Promise.resolve(new Response(JSON.stringify({ error: 'no such file' }), { status: 404 }));
      if (url.endsWith('/values')) return Promise.resolve(new Response(encodeValues(VALUES)));
      if (url.endsWith('/histogram')) return Promise.resolve(new Response(encodeHistogram(HISTOGRAM)));
      if (url.endsWith('/statistics')) return Promise.resolve(new Response(JSON.stringify(STATISTICS)));
      // (the picture itself: not what was asked of it)
      return Promise.resolve(new Response('a JPEG'));
    });
    data = TestBed.inject(PictureData);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('fetches the values, the histogram and the statistics of a picture from next to it, and reads them', async () => {
    expect(await data.values('/api/pictures/abc')).toEqual(VALUES);
    expect(await data.histogram('/api/pictures/abc')).toEqual(HISTOGRAM);
    expect(await data.statistics('/api/pictures/abc')).toEqual(STATISTICS);
    expect(asked).toEqual(['/api/pictures/abc/values', '/api/pictures/abc/histogram', '/api/pictures/abc/statistics']);
  });

  it('fetches nothing until it is asked, and each thing once however often it is', async () => {
    expect(asked).toEqual([]);
    const first = data.values('/api/pictures/abc');
    expect(data.values('/api/pictures/abc')).toBe(first);
    await first;
    expect(await data.values('/api/pictures/abc')).toBe(await first);
    await data.statistics('/api/pictures/abc');
    await data.statistics('/api/pictures/abc');
    expect(asked).toEqual(['/api/pictures/abc/values', '/api/pictures/abc/statistics']);
  });

  it('rejects for a picture that has none, and asks again the next time', async () => {
    missing.add('/api/pictures/old/values').add('/api/pictures/old/statistics').add('/api/pictures/old/histogram');
    await expect(data.values('/api/pictures/old')).rejects.toThrow('404');
    await expect(data.histogram('/api/pictures/old')).rejects.toThrow('404');
    await expect(data.statistics('/api/pictures/old')).rejects.toThrow('no such file');
    // (the step before was generated again: the picture has them now)
    missing.clear();
    expect(await data.values('/api/pictures/old')).toEqual(VALUES);
    expect(await data.statistics('/api/pictures/old')).toEqual(STATISTICS);
    expect(asked.filter((url) => url.endsWith('/values')).length).toBe(2);
  });

  it('rejects what is not what it should be', async () => {
    // (the address of something else: a JPEG is no values, no histogram and no statistics)
    await expect(data.values('/api/pictures/abc/large')).resolves.toEqual(VALUES);
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('a JPEG, a long one, of more than sixteen bytes')));
    await expect(data.values('/api/pictures/x')).rejects.toThrow('not the values of a picture');
    await expect(data.histogram('/api/pictures/x')).rejects.toThrow('not the histogram of a picture');
    await expect(data.statistics('/api/pictures/x')).rejects.toThrow();
  });

  it('keeps the values of the last few pictures only', async () => {
    for (let i = 0; i < 9; i++) await data.values(`/api/pictures/${i}`);
    // the first of nine was let go; the others are still there, and asking for one keeps it for longer
    await data.values('/api/pictures/1');
    expect(asked.length).toBe(9);
    await data.values('/api/pictures/0');
    expect(asked.length).toBe(10);
    await data.values('/api/pictures/1');
    expect(asked.length).toBe(10);
    await data.values('/api/pictures/2');
    expect(asked.length).toBe(11);
  });
});

describe('fetched', () => {
  /** What is being loaded, by address: to be answered by the test. */
  let loading: Map<string, { resolve: (value: string) => void; reject: (reason: Error) => void }>;
  let loads: string[];
  const load = (url: string): Promise<string> => {
    loads.push(url);
    return new Promise((resolve, reject) => loading.set(url, { resolve, reject }));
  };
  const settle = async () => {
    TestBed.tick();
    await turn();
    TestBed.tick();
  };

  beforeEach(() => {
    loading = new Map();
    loads = [];
  });

  it('is idle without an address, loading with one, then ready with what was loaded', async () => {
    const url = signal<string | undefined>(undefined);
    const state = TestBed.runInInjectionContext(() => fetched(url, load));
    await settle();
    expect(state()).toEqual({ state: 'idle' });
    expect(loads).toEqual([]);
    expect(valueOf(state())).toBeUndefined();

    url.set('/a');
    await settle();
    expect(state()).toEqual({ state: 'loading' });
    expect(valueOf(state())).toBeUndefined();
    loading.get('/a')?.resolve('the values of a');
    await settle();
    expect(state()).toEqual({ state: 'ready', value: 'the values of a' });
    expect(valueOf(state())).toBe('the values of a');

    url.set(undefined);
    await settle();
    expect(state()).toEqual({ state: 'idle' });
  });

  it('says that what cannot be had is missing', async () => {
    const state = TestBed.runInInjectionContext(() => fetched(() => '/old', load));
    await settle();
    loading.get('/old')?.reject(new Error('404'));
    await settle();
    const missing: Fetched<string> = { state: 'missing' };
    expect(state()).toEqual(missing);
  });

  it('loads anew for another address, and drops what arrives late for the one before', async () => {
    const url = signal('/a');
    const state = TestBed.runInInjectionContext(() => fetched(url, load));
    await settle();
    const first = loading.get('/a');
    url.set('/b');
    await settle();
    expect(state()).toEqual({ state: 'loading' });
    first?.resolve('too late');
    await settle();
    expect(state()).toEqual({ state: 'loading' });
    loading.get('/b')?.resolve('b');
    await settle();
    expect(state()).toEqual({ state: 'ready', value: 'b' });
    expect(loads).toEqual(['/a', '/b']);
  });

  it('does not load again while the address stays the same, whatever else it was worked out from changes', async () => {
    const generation = signal(1);
    const state = TestBed.runInInjectionContext(() =>
      fetched(() => {
        generation();
        return '/a';
      }, load),
    );
    await settle();
    loading.get('/a')?.resolve('a');
    await settle();
    generation.set(2);
    await settle();
    expect(state()).toEqual({ state: 'ready', value: 'a' });
    expect(loads).toEqual(['/a']);
  });
});
