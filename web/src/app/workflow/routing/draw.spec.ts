import { channelSize, forks, gutter, pathOf, resolve, type Geometry } from './draw';
import type { Routing, Vertex } from './route';

describe('gutter', () => {
  it('is the usual gap for as long as the tracks of the channel fit in it', () => {
    expect(channelSize(0)).toBe(0);
    expect(channelSize(1)).toBe(24);
    expect(channelSize(3)).toBe(48);
    expect(gutter(0, 24, false)).toBe(24);
    expect(gutter(3, 24, false)).toBe(24); // half of 48: each of the two cells gives half the channel
  });

  it('grows with the tracks: by half a channel for a cell that shares it, by all of it at the edge of the grid', () => {
    expect(gutter(5, 24, false)).toBe(36);
    expect(gutter(5, 24, true)).toBe(72);
    expect(gutter(3, 16, true)).toBe(48);
  });
});

describe('resolve', () => {
  const geometry: Geometry = {
    vertical: [0, 100],
    horizontal: [0, 300],
    ports: new Map([
      ['a', { x: 10, y: 50 }],
      ['b', { x: 200, y: 150 }],
    ]),
  };
  const routing = (routes: readonly Vertex[]): Routing => ({ vertical: [0, 2], horizontal: [0, 1], routes: new Map([['edge_1', routes]]) });
  const at = (port: string, shift = 0) => ({ port, shift });

  it('puts a port where it was measured and a track beside the middle of its channel', () => {
    const route: Vertex[] = [
      { x: { port: 'a' }, y: at('a') },
      { x: { channel: 1, track: 0 }, y: at('a') },
      { x: { channel: 1, track: 0 }, y: at('b') },
      { x: { port: 'b' }, y: at('b') },
    ];
    // the first of two tracks is half a gap left of the channel's middle
    expect(resolve(route, routing(route), geometry)).toEqual([
      { x: 10, y: 50 },
      { x: 94, y: 50 },
      { x: 94, y: 150 },
      { x: 200, y: 150 },
    ]);
  });

  it('shifts a height given beside a port by that part of the distance between two ports, and takes a horizontal track from its channel', () => {
    const route: Vertex[] = [
      { x: { port: 'a' }, y: at('a', 0.5) },
      { x: { port: 'b' }, y: { channel: 1, track: 0 } },
    ];
    expect(resolve(route, routing(route), geometry)).toEqual([
      { x: 10, y: 60 },
      { x: 200, y: 300 },
    ]);
  });

  it('leaves out a corner that is no turn, and a point that is there twice', () => {
    const route: Vertex[] = [
      { x: { port: 'a' }, y: at('a') },
      { x: { channel: 1, track: 0 }, y: at('a') },
      { x: { channel: 1, track: 0 }, y: at('a') },
      { x: { port: 'b' }, y: at('a') },
    ];
    expect(resolve(route, routing(route), geometry)).toEqual([
      { x: 10, y: 50 },
      { x: 200, y: 50 },
    ]);
  });

  it('gives nothing while a port or a channel of the route has not been measured', () => {
    const unknownPort: Vertex[] = [{ x: { port: 'nowhere' }, y: at('a') }];
    const unknownChannel: Vertex[] = [{ x: { channel: 7, track: 0 }, y: at('a') }];
    expect(resolve(unknownPort, routing(unknownPort), geometry)).toBeUndefined();
    expect(resolve(unknownChannel, routing(unknownChannel), geometry)).toBeUndefined();
  });
});

describe('pathOf', () => {
  it('is empty for no points, and a straight line for two', () => {
    expect(pathOf([])).toBe('');
    expect(
      pathOf([
        { x: 1, y: 2 },
        { x: 31, y: 2 },
      ]),
    ).toBe('M1 2L31 2');
  });

  it('rounds each corner, by no more than half of the shorter piece beside it', () => {
    const points = [
      { x: 10, y: 50 },
      { x: 94, y: 50 },
      { x: 94, y: 150 },
      { x: 200, y: 150 },
    ];
    expect(pathOf(points)).toBe('M10 50L88 50Q94 50 94 56L94 144Q94 150 100 150L200 150');
    // a piece of 4 between two corners: each takes 2 of it
    expect(
      pathOf([
        { x: 0, y: 0 },
        { x: 20, y: 0 },
        { x: 20, y: 4 },
        { x: 40, y: 4 },
      ]),
    ).toBe('M0 0L18 0Q20 0 20 2L20 2Q20 4 22 4L40 4');
  });
});

describe('forks', () => {
  it('finds no fork in one line, or in lines that part at the port itself', () => {
    expect(
      forks([
        [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
        ],
      ]),
    ).toEqual([]);
    expect(
      forks([
        [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
        ],
        [
          { x: 0, y: 0 },
          { x: 0, y: 10 },
        ],
      ]),
    ).toEqual([]);
  });

  it('puts the fork where two lines of a net stop running together: at a corner, or along a piece', () => {
    const trunk = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ];
    expect(
      forks([
        [...trunk, { x: 10, y: 10 }],
        [...trunk, { x: 10, y: -10 }],
      ]),
    ).toEqual([{ x: 10, y: 0 }]);
    // one goes on where the other turns off
    expect(
      forks([
        [
          { x: 0, y: 0 },
          { x: 20, y: 0 },
        ],
        [...trunk, { x: 10, y: 5 }],
      ]),
    ).toEqual([{ x: 10, y: 0 }]);
  });

  it('marks a place once, however many lines fork there', () => {
    const trunk = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ];
    const net = [
      [...trunk, { x: 10, y: 10 }],
      [...trunk, { x: 10, y: -10 }],
      [...trunk, { x: 20, y: 0 }],
    ];
    expect(forks(net)).toEqual([{ x: 10, y: 0 }]);
  });
});
