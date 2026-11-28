import type { StepResults } from '@fasterism/shared/execution/results';
import { channelNames, describeResults, figure, percent, psfFigures } from './describe';

const texts = (results: StepResults): string[] => describeResults(results).lines.map((line) => line.text);
const warnings = (results: StepResults): string[] =>
  describeResults(results)
    .lines.filter((line) => line.warning)
    .map((line) => line.text);

describe('the figures of a run, as they are said', () => {
  it('says a share as a percentage with the decimals a small one needs', () => {
    expect([0, 0.00032, 0.00807, 0.25].map(percent)).toEqual(['0%', '0.032%', '0.81%', '25.0%']);
  });

  it('says a number in a few digits that count', () => {
    expect([0, 0.726823, 4.6781e-4, 12345.678, -0.5].map((value) => figure(value))).toEqual(['0', '0.727', '4.68e-4', '12300', '-0.5']);
    expect(figure(1.23456, 4)).toBe('1.235');
  });

  it('names the channels of a colour image, and none of a greyscale one', () => {
    expect(channelNames(1)).toEqual(['']);
    expect(channelNames(3)).toEqual(['R', 'G', 'B']);
  });
});

describe('what a stack measured', () => {
  const stack: StepResults = {
    kind: 'integration',
    rejection: 'winsorized sigma clipping',
    rejected: [{ low: 0.00032, high: 0.00318 }],
    stacked: 18,
    total: 20,
    noise: [4.6781e-4],
  };

  it('says how many frames went in, what was rejected and the noise of the result', () => {
    expect(texts(stack)).toEqual([
      '18 of 20 frames stacked: 2 left out by what the step keeps frames by.',
      'Rejected 0.032% low, 0.32% high.',
      'Background noise of the result: 4.68e-4.',
    ]);
    expect(warnings(stack)).toEqual([]);
    expect(describeResults(stack).table).toBeUndefined();
  });

  it('says each channel of a colour stack by its name', () => {
    const colour: StepResults = {
      ...stack,
      stacked: 20,
      rejected: [
        { low: 0.001, high: 0.002 },
        { low: 0.003, high: 0.004 },
        { low: 0, high: 0.5 },
      ],
      noise: [0.001, 0.002, 0.003],
    };
    expect(texts(colour)).toEqual([
      '20 frames stacked.',
      'Rejected R 0.10% low, 0.20% high; G 0.30% low, 0.40% high; B 0% low, 50.0% high.',
      'Background noise of the result: R 1.00e-3, G 2.00e-3, B 3.00e-3.',
    ]);
  });

  it('warns of a rejection that rejected nothing, and says so of a stack with none', () => {
    const nothing: StepResults = { ...stack, rejected: [{ low: 0, high: 0 }] };
    expect(warnings(nothing)).toEqual([
      'Nothing was rejected: winsorized sigma clipping did not work on these frames (too few of them for it, or thresholds too loose).',
    ]);
    expect(texts({ ...stack, rejection: null, rejected: [], noise: null, stacked: 1, total: 1 })).toEqual([
      '1 frame stacked.',
      'No pixel rejection.',
    ]);
  });
});

describe('what a registration measured', () => {
  const registration: StepResults = {
    kind: 'registration',
    reference: 'light_02.fit',
    frames: [
      { name: 'light_01.fit', registered: true, fwhm: 3.214, roundness: 0.91, stars: 412, background: 0.00123 },
      { name: 'light_02.fit', registered: true, fwhm: 2.871, roundness: 0.94, stars: 455, background: 0.0012 },
      { name: 'light_03.fit', registered: false, fwhm: null, roundness: null, stars: 3, background: null },
    ],
  };

  it('says how many frames were aligned, which were not, to which frame, and how sharp they are', () => {
    expect(texts(registration)).toEqual([
      '2 of 3 frames registered.',
      'Not registered: light_03.fit.',
      'Aligned to light_02.fit.',
      'FWHM from 2.87 px (light_02.fit) to 3.21 px (light_01.fit).',
    ]);
    expect(warnings(registration)).toEqual(['Not registered: light_03.fit.']);
  });

  it('lists every frame with what was measured of it, the reference marked and the failed ones too', () => {
    const table = describeResults(registration).table;
    expect(table?.caption).toBe('The 3 frames given');
    expect(table?.columns).toEqual(['Frame', 'FWHM', 'Roundness', 'Stars', 'Background', 'Registered']);
    expect(table?.rows).toEqual([
      { cells: ['light_01.fit', '3.21 px', '0.91', '412', '1.23e-3', 'yes'], failed: false },
      { cells: ['light_02.fit (reference)', '2.87 px', '0.94', '455', '1.20e-3', 'yes'], failed: false },
      { cells: ['light_03.fit', '–', '–', '3', '–', 'no'], failed: true },
    ]);
  });

  it('names five of the frames that failed, and counts the rest', () => {
    const many: StepResults = {
      kind: 'registration',
      reference: null,
      frames: Array.from({ length: 8 }, (_, index) => ({
        name: `f${index}.fit`,
        registered: false,
        fwhm: null,
        roundness: null,
        stars: null,
        background: null,
      })),
    };
    expect(texts(many)).toEqual(['0 of 8 frames registered.', 'Not registered: f0.fit, f1.fit, f2.fit, f3.fit, f4.fit, and 3 more.']);
  });
});

describe('what a sky matching found', () => {
  const matching: StepResults = {
    kind: 'skymatch',
    reference: 'r_02.fit',
    chosen: true,
    frames: [
      { name: 'r_01.fit', reference: false, transparency: [0.9412], skyLow: [-0.00012], skyHigh: [0.00034], residual: [1.02] },
      { name: 'r_02.fit', reference: true, transparency: [1], skyLow: [0], skyHigh: [0], residual: [1] },
      { name: 'r_04.fit', reference: false, transparency: [null], skyLow: [0.001], skyHigh: [0.002], residual: [1.83] },
    ],
    leftOut: [{ name: 'r_03.fit', reason: 'it cannot be read' }],
  };

  it('says whose sky the frames were given, their transparency, what could not be measured and what was left out', () => {
    expect(texts(matching)).toEqual([
      '3 frames given the sky of r_02.fit (the most like all of theirs); transparency from 0.941 (r_01.fit) to 1 (r_02.fit).',
      'Not matched, and not given: r_03.fit (it cannot be read).',
      '1 frame showed too little above the noise to measure the transparency by: its sky was matched alone.',
      'More is left than noise after the fit of r_04.fit: passing cloud, a glow finer than the sky detail, or a frame that does not belong to the set.',
    ]);
    expect(warnings(matching)).toEqual([
      'Not matched, and not given: r_03.fit (it cannot be read).',
      'More is left than noise after the fit of r_04.fit: passing cloud, a glow finer than the sky detail, or a frame that does not belong to the set.',
    ]);
  });

  it('says a reference that arrived on the step', () => {
    const given: StepResults = {
      kind: 'skymatch',
      reference: 'master.fit',
      chosen: false,
      frames: [{ name: 'r_01.fit', reference: false, transparency: [0.98], skyLow: [0], skyHigh: [0.001], residual: [1] }],
    };
    expect(texts(given)).toEqual(['1 frame given the sky of master.fit (the reference given); transparency 0.98.']);
  });

  it('lists every frame with its transparency, the sky taken off it and what was left', () => {
    const table = describeResults(matching).table;
    expect(table?.columns).toEqual(['Frame', 'Transparency', 'Sky taken off', 'Residual']);
    expect(table?.rows).toEqual([
      { cells: ['r_01.fit', '0.9412', '-1.20e-4 to 3.40e-4', '1.02'], failed: false },
      { cells: ['r_02.fit (reference)', '1', '0 to 0', '1.00'], failed: false },
      { cells: ['r_04.fit', '–', '1.00e-3 to 2.00e-3', '1.83'], failed: false },
      { cells: ['r_03.fit', 'it cannot be read', '', ''], failed: true },
    ]);
  });
});

describe('what the other steps measured', () => {
  it('says the white balance of a colour calibration, and warns of few stars', () => {
    expect(texts({ kind: 'colour-calibration', whiteBalance: [0.546, 0.75, 1], stars: 1234 })).toEqual([
      'White balance: R 0.546, G 0.75, B 1.',
      'Measured on 1234 stars.',
    ]);
    expect(warnings({ kind: 'colour-calibration', whiteBalance: [1, 1, 1], stars: 12 })).toEqual([
      'Few stars to fit the balance on: it may not be reliable.',
    ]);
    expect(texts({ kind: 'colour-calibration', whiteBalance: [1, 1, 1], stars: null })).toEqual(['White balance: R 1, G 1, B 1.']);
  });

  it('says a measured PSF in a few words', () => {
    const psf = { kind: 'psf', fwhm: 3.12, along: 3.41, across: 2.84, theta: 12, model: 'moffat', beta: 4, stars: 30 } as const;
    expect(psfFigures(psf)).toBe('FWHM 3.1 px (3.4 × 2.8 px, Moffat, 30 stars)');
    expect(texts(psf)).toEqual(['Measured PSF: FWHM 3.1 px (3.4 × 2.8 px, Moffat, 30 stars).']);
  });

  it('says what an automatic crop kept', () => {
    expect(texts({ kind: 'autocrop', width: 100, height: 80, left: 4, top: 0, right: 98, bottom: 77 })).toEqual([
      'Kept 94 × 77 px of 100 × 80, from 4, 0: trimmed 4 left, 0 top, 2 right, 3 bottom.',
    ]);
    expect(texts({ kind: 'autocrop', width: 100, height: 80, left: 0, top: 0, right: 100, bottom: 80 })).toEqual([
      'Kept the whole image, 100 × 80 px: every row and column is covered.',
    ]);
  });
});
