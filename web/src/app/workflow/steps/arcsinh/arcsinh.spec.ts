// arcsinh.ts against Siril itself: the pixels below were put through `asinh [-human] <stretch> <offset>` by
// Siril 1.4.4 (32-bit FITS in, 32-bit FITS out), and what it gave is written here to the digits of a 32-bit float.
import { HISTOGRAM_BINS, type PictureHistogram } from '@fasterism/shared/picture/values';
import {
  arcsinhSettingsOf,
  arcsinhStretch,
  BLACK_POINT_SLIDER,
  clippedBlack,
  clippedBlackText,
  share,
  STRETCH_SLIDER,
  type ArcsinhSettings,
} from './arcsinh';

type Pixels = readonly (readonly number[])[];

/** The pixels as the channels of an image. */
const channelsOf = (pixels: Pixels): Float32Array[] =>
  Array.from({ length: pixels[0]?.length ?? 0 }, (_, channel) => Float32Array.from(pixels, (pixel) => pixel[channel] ?? 0));

const GREY: Pixels = [
  [0],
  [1],
  [9.99999997e-7],
  [0.0273605883],
  [0.120736696],
  [0.766396463],
  [0.969343662],
  [0.841028333],
  [0.80387342],
  [0.987266421],
  [0.773786128],
];

const COLOUR: Pixels = [
  [0, 0, 0],
  [1, 1, 1],
  [0.5, 0.5, 0.5],
  [1, 0, 0],
  [0.300000012, 0, 0.600000024],
  [0.00100000005, 0.00200000009, 0.000500000024],
  [0.899999976, 0.949999988, 1],
  [0.200000003, 0.800000012, 0.100000001],
  [0.777999699, 0.964439929, 0.0984653309],
  [0.47458753, 0.0541188195, 0.304228157],
  [0.409495384, 0.465344816, 0.22453171],
  [0.961780727, 0.744900405, 0.885098219],
  [0.849002063, 0.952194333, 0.933517992],
  [0.885413885, 0.885758221, 0.746618688],
];

interface Case {
  readonly name: string;
  readonly image: Pixels;
  readonly settings: ArcsinhSettings;
  /** What Siril gave for each pixel of the image. */
  readonly siril: Pixels;
}

const CASES: readonly Case[] = [
  {
    name: 'a greyscale image, stretch 100',
    image: GREY,
    settings: { stretch: 100, blackPoint: 0, human: false },
    siril: [
      [0],
      [1],
      [0.0000188738268],
      [0.326800793],
      [0.601298392],
      [0.949788451],
      [0.994123816],
      [0.967325628],
      [0.958798647],
      [0.997581363],
      [0.9515993],
    ],
  },
  {
    name: 'a greyscale image, stretch 10 and a black point of 0.01',
    image: GREY,
    settings: { stretch: 10, blackPoint: 0.01, human: false },
    siril: [
      [0],
      [1],
      [0],
      [0.058192119],
      [0.321113288],
      [0.910822272],
      [0.989562213],
      [0.941964805],
      [0.926821232],
      [0.995703876],
      [0.914037645],
    ],
  },
  {
    name: 'a greyscale image, stretch 1',
    image: GREY,
    settings: { stretch: 1, blackPoint: 0, human: false },
    siril: [
      [0],
      [1],
      [0.00000113459259],
      [0.031039251],
      [0.136656314],
      [0.801263809],
      [0.975215673],
      [0.867267132],
      [0.834708571],
      [0.989751458],
      [0.807906628],
    ],
  },
  {
    name: 'a greyscale image, stretch 1000 and a black point of 0.001',
    image: GREY,
    settings: { stretch: 1000, blackPoint: 0.001, human: false },
    siril: [
      [0],
      [1],
      [0],
      [0.521829665],
      [0.720896006],
      [0.96495682],
      [0.995899558],
      [0.977197587],
      [0.971245885],
      [0.998312414],
      [0.966220856],
    ],
  },
  {
    name: 'a colour image, stretch 100',
    image: COLOUR,
    settings: { stretch: 100, blackPoint: 0, human: false },
    siril: [
      [0, 0, 0],
      [1, 1, 1],
      [0.869258821, 0.869258821, 0.869258821],
      [1, 0, 0],
      [0.772870481, 0, 1],
      [0.0188312829, 0.0376625657, 0.00941564143],
      [0.93827337, 0.990399718, 1],
      [0.442216963, 1, 0.221108481],
      [1, 1, 0.145685166],
      [1, 0.147801191, 0.830862224],
      [0.905826032, 1, 0.496676326],
      [1, 0.838492811, 0.996305704],
      [0.915160835, 1, 1],
      [1, 1, 0.860260785],
    ],
  },
  {
    name: 'a colour image, stretch 100, the channels weighed as the eye does',
    image: COLOUR,
    settings: { stretch: 100, blackPoint: 0, human: true },
    siril: [
      [0, 0, 0],
      [1, 1, 1],
      [0.869190812, 0.869190812, 0.869190812],
      [1, 0, 0],
      [1, 0, 1],
      [0.0187862497, 0.0375724994, 0.00939312484],
      [0.943845928, 0.996281862, 1],
      [0.292767763, 1, 0.146383882],
      [0.877027929, 1, 0.110998563],
      [1, 0.2197797, 1],
      [0.791959524, 0.899971724, 0.434241831],
      [1, 0.890901387, 1],
      [0.901258588, 1, 0.990976512],
      [0.985820115, 0.986203492, 0.831285477],
    ],
  },
  {
    name: 'a colour image, stretch 10 and a black point of 0.01',
    image: COLOUR,
    settings: { stretch: 10, blackPoint: 0.01, human: false },
    siril: [
      [0, 0, 0],
      [1, 1, 1],
      [0.767993987, 0.767993987, 0.767993987],
      [1, 0, 0],
      [0.595760763, 0, 1],
      [0, 0, 0],
      [0.930589795, 0.982870221, 1],
      [0.354224116, 1, 0.167790368],
      [1, 1, 0.1225826],
      [0.995998681, 0.0945834443, 0.630776465],
      [0.745020211, 0.849174023, 0.40008086],
      [1, 0.818469465, 0.974609852],
      [0.901775956, 1, 0.992615402],
      [0.993708193, 0.99409914, 0.83615768],
    ],
  },
  {
    name: 'a colour image, stretch 10 and a black point of 0.01, weighed as the eye does',
    image: COLOUR,
    settings: { stretch: 10, blackPoint: 0.01, human: true },
    siril: [
      [0, 0, 0],
      [1, 1, 1],
      [0.767949939, 0.767949939, 0.767949939],
      [1, 0, 0],
      [0.852075756, 0, 1],
      [0, 0, 0],
      [0.935157955, 0.987694979, 1],
      [0.26109305, 1, 0.123675652],
      [0.856353223, 1, 0.0986427069],
      [1, 0.117650643, 0.784611464],
      [0.677313328, 0.772001743, 0.363721818],
      [1, 0.859881997, 1],
      [0.89047128, 0.99999392, 0.980171919],
      [0.966271698, 0.966651797, 0.813071191],
    ],
  },
  {
    name: 'a colour image, stretch 1',
    image: COLOUR,
    settings: { stretch: 1, blackPoint: 0, human: false },
    siril: [
      [0, 0, 0],
      [1, 1, 1],
      [0.545983255, 0.545983255, 0.545983255],
      [1, 0, 0],
      [0.335469395, 0, 0.67093879],
      [0.00113459257, 0.00226918515, 0.000567296287],
      [0.908903718, 0.959398389, 1],
      [0.222119838, 0.888479352, 0.111059919],
      [0.83502984, 1, 0.105683193],
      [0.531776249, 0.0606402457, 0.340888262],
      [0.454795867, 0.516823649, 0.24937056],
      [0.987526536, 0.764840603, 0.908791363],
      [0.863819957, 0.9688133, 0.949810982],
      [0.913354456, 0.913709641, 0.770179331],
    ],
  },
  {
    name: 'a colour image, stretch 500 and a black point of 0.002',
    image: COLOUR,
    settings: { stretch: 500, blackPoint: 0.002, human: false },
    siril: [
      [0, 0, 0],
      [1, 1, 1],
      [0.899442196, 0.899442196, 0.899442196],
      [1, 0, 0],
      [0.823579133, 0, 1],
      [0, 0, 0],
      [0.940289438, 0.992644131, 1],
      [0.46386674, 1, 0.229590625],
      [1, 1, 0.14655067],
      [1, 0.153874591, 0.892292619],
      [0.955120027, 1, 0.521587491],
      [1, 0.843689144, 1],
      [0.918781102, 1, 1],
      [1, 1, 0.866812229],
    ],
  },
];

describe('the arcsinh stretch', () => {
  for (const { name, image, settings, siril } of CASES) {
    it(`gives what Siril gave: ${name}`, () => {
      const { channels } = arcsinhStretch(channelsOf(image), settings);
      let worst = 0;
      siril.forEach((pixel, i) =>
        pixel.forEach((value, channel) => {
          worst = Math.max(worst, Math.abs((channels[channel]?.[i] ?? Number.NaN) - value));
        }),
      );
      // (a step of a 32-bit float just below 1 is 6e-8: Siril works in those)
      expect(worst).toBeLessThan(2.5e-7);
    });
  }

  it('counts the pixels with a channel cut off at white', () => {
    const settings: ArcsinhSettings = { stretch: 100, blackPoint: 0, human: false };
    // (of the fourteen: every one Siril gave a 1 for but the pixel that was white already)
    const result = arcsinhStretch(channelsOf(COLOUR), settings);
    expect(result.clippedWhite).toBe(10);
    expect(arcsinhStretch(channelsOf(GREY), settings).clippedWhite).toBe(0);
  });

  it('writes into the channels it is given', () => {
    const image = channelsOf(COLOUR);
    const into = image.map((channel) => new Float32Array(channel.length));
    const { channels } = arcsinhStretch(image, { stretch: 10, blackPoint: 0, human: false }, into);
    expect(channels[0]).toBe(into[0]);
    expect(channels[2]).toBe(into[2]);
  });

  it('reads its settings as the step is run with them: a value a setting does not take is its default', () => {
    expect(arcsinhSettingsOf({})).toEqual({ stretch: 1, blackPoint: 0, human: false });
    expect(arcsinhSettingsOf({ stretch: 250, blackPoint: 0.05, human: true })).toEqual({
      stretch: 250,
      blackPoint: 0.05,
      human: true,
    });
    expect(arcsinhSettingsOf({ stretch: 0, blackPoint: 0.5 })).toEqual({ stretch: 1, blackPoint: 0, human: false });
    expect(arcsinhSettingsOf({ stretch: 'much', blackPoint: Number.NaN })).toEqual({ stretch: 1, blackPoint: 0, human: false });
  });
});

describe('what the black point of an arcsinh stretch cuts off', () => {
  const levels = (counts: Readonly<Record<number, number>>): Uint32Array => {
    const channel = new Uint32Array(HISTOGRAM_BINS);
    for (const [level, count] of Object.entries(counts)) channel[Number(level)] = count;
    return channel;
  };
  const HISTOGRAM: PictureHistogram = {
    bins: HISTOGRAM_BINS,
    channels: [levels({ 0: 10, 66: 30, 1000: 60 }), levels({ 200: 100 }), levels({ 100: 50, 300: 50 })],
  };

  it('is counted in the histogram of the whole image, channel by channel', () => {
    // 0.002 is level 131: above 40 of the red samples, none of the green and 50 of the blue
    expect(clippedBlack(HISTOGRAM, 0.002)).toEqual({ samples: [40, 0, 50], pixels: 100 });
    // a black point of 0 takes nothing away: what is black already is not cut off by it
    expect(clippedBlack(HISTOGRAM, 0)).toEqual({ samples: [0, 0, 0], pixels: 100 });
    expect(clippedBlack(HISTOGRAM, 0.0001)).toEqual({ samples: [10, 0, 0], pixels: 100 });
  });

  it('is said in words', () => {
    expect(clippedBlackText(clippedBlack(HISTOGRAM, 0.002))).toBe(
      'The black point cuts off at black: 40.0% of red, none of green, 50.0% of blue.',
    );
    expect(clippedBlackText({ samples: [0, 0, 0], pixels: 100 })).toBe('The black point cuts nothing off at black.');
    expect(clippedBlackText({ samples: [3], pixels: 1000 })).toBe('The black point cuts off 0.30% of the image at black.');
  });

  it('says a share as a percentage', () => {
    expect(share(0, 100)).toBe('none');
    expect(share(1, 1_000_000)).toBe('less than 0.01%');
    expect(share(5, 1000)).toBe('0.50%');
    expect(share(123, 1000)).toBe('12.3%');
  });
});

describe('the sliders of an arcsinh stretch', () => {
  it('has the stretch on a logarithmic scale, from 1 to 1000', () => {
    expect(STRETCH_SLIDER.at(0)).toBe(1);
    expect(STRETCH_SLIDER.at(1)).toBe(1000);
    expect(STRETCH_SLIDER.at(1 / 3)).toBe(10);
    expect(STRETCH_SLIDER.place(100)).toBeCloseTo(2 / 3, 12);
    expect(STRETCH_SLIDER.place(0)).toBe(0);
  });

  it('has the black point finer towards black, from 0 to 0.2', () => {
    expect(BLACK_POINT_SLIDER.at(0)).toBe(0);
    expect(BLACK_POINT_SLIDER.at(1)).toBe(0.2);
    expect(BLACK_POINT_SLIDER.at(0.5)).toBe(0.025);
    expect(BLACK_POINT_SLIDER.place(0.025)).toBeCloseTo(0.5, 12);
  });
});
