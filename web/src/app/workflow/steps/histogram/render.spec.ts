import { stretched } from '@fasterism/shared/picture/stretch';
import type { MtfSettings } from '@fasterism/shared/tool/mtf';
import { renderMtf } from './render';

// What Siril 1.4.4 itself gave for these pixels (32-bit FITS in and out): a colour image whose channels are
// COLOUR, and a greyscale one of its red alone.
const COLOUR = [
  [
    0, 0.029999999329447746, 0.20000000298023224, 0.5, 0.8500000238418579, 0.9700000286102295, 1, 0.0010000000474974513,
    0.05000000074505806, 0.8999999761581421,
  ],
  [
    0.5, 0.8500000238418579, 0.9700000286102295, 1, 0.0010000000474974513, 0.05000000074505806, 0.8999999761581421, 0, 0.029999999329447746,
    0.20000000298023224,
  ],
  [
    1, 0.0010000000474974513, 0.05000000074505806, 0.8999999761581421, 0, 0.029999999329447746, 0.20000000298023224, 0.5,
    0.8500000238418579, 0.9700000286102295,
  ],
];
const RUNS: readonly { command: string; image: 'colour' | 'grey'; settings: MtfSettings; siril: readonly (readonly number[])[] }[] = [
  {
    command: 'mtf 0.05 0.2 0.9',
    image: 'colour',
    settings: { low: 0.05, mid: 0.2, high: 0.9, channels: 'all' },
    siril: [
      [0, 0, 0.46153852343559265, 0.8181818127632141, 0.9846153855323792, 1, 1, 0, 0, 1],
      [0.8181818127632141, 0.9846153855323792, 1, 1, 0, 0, 1, 0, 0, 0.46153852343559265],
      [1, 0, 0, 1, 0, 0, 0.46153852343559265, 0.8181818127632141, 0.9846153855323792, 1],
    ],
  },
  {
    command: 'mtf 0.05 0.2 0.9 GB',
    image: 'colour',
    settings: { low: 0.05, mid: 0.2, high: 0.9, channels: 'GB' },
    siril: [
      [
        0, 0.029999999329447746, 0.20000000298023224, 0.5, 0.8500000238418579, 0.9700000286102295, 1, 0.0010000000474974513,
        0.05000000074505806, 0.8999999761581421,
      ],
      [0.8181818127632141, 0.9846153855323792, 1, 1, 0, 0, 1, 0, 0, 0.46153852343559265],
      [1, 0, 0, 1, 0, 0, 0.46153852343559265, 0.8181818127632141, 0.9846153855323792, 1],
    ],
  },
  {
    command: 'mtf 0.1 0.7 0.8 RB',
    image: 'colour',
    settings: { low: 0.1, mid: 0.7, high: 0.8, channels: 'RB' },
    siril: [
      [0, 0, 0.06666667759418488, 0.36363640427589417, 1, 1, 1, 0, 0, 1],
      [
        0.5, 0.8500000238418579, 0.9700000286102295, 1, 0.0010000000474974513, 0.05000000074505806, 0.8999999761581421, 0,
        0.029999999329447746, 0.20000000298023224,
      ],
      [1, 0, 0, 1, 0, 0, 0.06666667759418488, 0.36363640427589417, 1, 1],
    ],
  },
  {
    command: 'mtf 0.5 0.5 0.5',
    image: 'colour',
    settings: { low: 0.5, mid: 0.5, high: 0.5, channels: 'all' },
    siril: [
      [0, 0, 0, 0, 1, 1, 1, 0, 0, 1],
      [0, 1, 1, 1, 0, 0, 1, 0, 0, 0],
      [1, 0, 0, 1, 0, 0, 0, 0, 1, 1],
    ],
  },
  {
    command: 'mtf 0.01 0.3 0.6',
    image: 'grey',
    settings: { low: 0.01, mid: 0.3, high: 0.6, channels: 'all' },
    siril: [[0, 0.07567566633224487, 0.5256916880607605, 0.919571042060852, 1, 1, 1, 0, 0.1450776904821396, 1]],
  },
  {
    command: 'mtf 0.01 0.3 0.6 G',
    image: 'grey',
    settings: { low: 0.01, mid: 0.3, high: 0.6, channels: 'G' },
    siril: [
      [
        0, 0.029999999329447746, 0.20000000298023224, 0.5, 0.8500000238418579, 0.9700000286102295, 1, 0.0010000000474974513,
        0.05000000074505806, 0.8999999761581421,
      ],
    ],
  },
  {
    command: 'mtf 0.01 0.3 0.6 RG',
    image: 'grey',
    settings: { low: 0.01, mid: 0.3, high: 0.6, channels: 'RG' },
    siril: [[0, 0.07567566633224487, 0.5256916880607605, 0.919571042060852, 1, 1, 1, 0, 0.1450776904821396, 1]],
  },
];

const buffers = (count: number, length: number): Float32Array[] => Array.from({ length: count }, () => new Float32Array(length));

describe("Siril's mtf done to the values of an image", () => {
  for (const run of RUNS) {
    it(`gives what Siril gave: ${run.command} of a ${run.image} image`, () => {
      const image = (run.image === 'colour' ? COLOUR : COLOUR.slice(0, 1)).map((channel) => Float32Array.from(channel));
      const out = renderMtf(image, run.settings, buffers(image.length, COLOUR[0]?.length ?? 0));
      expect(out.length).toBe(run.siril.length);
      let worst = 0;
      run.siril.forEach((channel, c) =>
        channel.forEach((value, i) => (worst = Math.max(worst, Math.abs((out[c]?.[i] ?? Number.NaN) - value)))),
      );
      // (a step of a 32-bit float)
      expect(worst).toBeLessThan(1.2e-7);
    });
  }

  it('is the screen stretch of the pictures for the same three numbers', () => {
    const stretch = { c0: 0.001, m: 0.004, c1: 1 };
    const linear = Float32Array.from([0, 0.0005, 0.001, 0.002, 0.005, 0.3, 1]);
    const [out] = renderMtf([linear], { low: 0.001, mid: 0.004, high: 1, channels: 'all' }, buffers(1, linear.length));
    [...linear].forEach((value, at) => expect(out?.[at]).toBeCloseTo(stretched(stretch, value), 6));
  });

  it('writes into what it is given, anew each time, and leaves the image alone', () => {
    const image = COLOUR.map((channel) => Float32Array.from(channel));
    const into = buffers(3, image[0]?.length ?? 0);
    const first = renderMtf(image, { low: 0, mid: 0.25, high: 1, channels: 'all' }, into);
    expect(first[0]).toBe(into[0]);
    renderMtf(image, { low: 0, mid: 0.5, high: 1, channels: 'all' }, into);
    expect([...(into[1] ?? [])]).toEqual([...(image[1] ?? [])]);
    // with nowhere to write a channel, it says so
    expect(() => renderMtf(image, { low: 0, mid: 0.5, high: 1, channels: 'all' }, buffers(2, 1))).toThrow();
  });
});
