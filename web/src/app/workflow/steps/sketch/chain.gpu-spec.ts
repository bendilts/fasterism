// Steps in a row drawn as one picture on the GPU (Sketcher.drawChain: the image between them kept on the GPU)
// against the same chain drawn by the workers.
import { DEFAULT_MTF } from '@fasterism/shared/tool/mtf';
import { pmSettingsOf } from '@fasterism/shared/tool/sirilpm';
import { removeGreenSettingsOf } from '../rmgreen/rmgreen';
import { picture, testImage } from './gpu-testing';
import { reducedSize, reductionFactor } from './reduce';
import { Sketcher, type ChainLink } from './sketcher';
import { automaticGhs } from './chain-testing';
import { BLEND, NEUTRALIZE } from '@fasterism/shared/tool/custom';
import { linksOf } from '../composite-picture';
import type { ChainStep } from '../live-arriving';
import { PM, RMGREEN } from '@fasterism/shared/tool/siril';
import { liveStageOf } from './stages';
import { laneLinks, laneSteps } from './lanes-testing';

const WIDTH = 601;
const HEIGHT = 403;
const IMAGE = picture(WIDTH, HEIGHT, testImage(WIDTH, HEIGHT, [0.9, 1.2, 0.8]));
const MASK = [Float32Array.from({ length: WIDTH * HEIGHT }, (_, i) => Math.floor(i / WIDTH) / HEIGHT)];
const formula = (parameters: string) =>
  pmSettingsOf({
    singleExpression: false,
    expressionRed: '(I1^~I1)*max(s0+~s0*(1-(1-(I1-s0)/~s0)^g),0) + ~(I1^~I1)*0.3',
    expressionGreen: '~(~(((I1*I1)^~(I1*I1))*I1 + ~((I1*I1)^~(I1*I1))*0.5) * ~(k*max(I1-0.2,0)))',
    expressionBlue: 'I1',
    parameters,
  });
const chain = (
  parameters: string,
  mask?: Float32Array[],
  green: Readonly<Record<string, unknown>> = { type: 'maximumMask', amount: 0.7 },
): ChainLink[] => [
  { kernel: 'pixelMath', params: { settings: formula(parameters), names: ['I1'], counts: { I1: 3 }, statistics: {} } },
  { kernel: 'rmgreen', params: removeGreenSettingsOf(green), ...(mask ? { mask, inverted: false } : {}) },
  { kernel: 'histogram', params: DEFAULT_MTF },
];

/** Stars, as a star removal gives them: a few bright points and many faint ones, in colour. */
const STARS = picture(
  WIDTH,
  HEIGHT,
  [1, 0.7, 0.4].map((k) => Float32Array.from({ length: WIDTH * HEIGHT }, (_, i) => (i % 53 === 0 ? 0.6 * k : i % 89 === 0 ? 0.05 * k : 0))),
);

/** The chain, then a blend that screens a stars image (another image of the step: ChainLink.others) over its result. */
function withBlend(): ChainLink[] {
  const stars = picture(
    WIDTH,
    HEIGHT,
    [0, 1, 2].map(() => Float32Array.from({ length: WIDTH * HEIGHT }, (_, i) => (i % 97 === 0 ? 0.9 : 0.01))),
  );
  const request = liveStageOf(BLEND.id)?.request({ mode: 'screen', wa: 1, wb: 0.8 }, IMAGE.statistics, undefined, [stars.statistics]);
  if (!request) throw new Error('Blend is drawn live');
  return [...chain('g = 3, s0 = 0.16, k = 0.35'), { kernel: request.kernel, params: request.params, others: [stars] } as ChainLink];
}

/** The chain, then Pixel math of the three channels of its result (a Split before it: PmDrawing.views). */
function withSplit(): ChainLink[] {
  const params = { singleExpression: false, expressionRed: 'I1*0.7+I3*0.3', expressionGreen: 'I2', expressionBlue: 'max(I3, I1*0.5)' };
  const request = liveStageOf(PM.id)?.request(params, IMAGE.statistics, undefined, [], undefined, { I1: 0, I2: 1, I3: 2 });
  if (!request) throw new Error('Pixel math is drawn live');
  return [...chain('g = 3, s0 = 0.16, k = 0.35'), { kernel: request.kernel, params: request.params } as ChainLink];
}

/** A Background neutralization between two steps: its backgrounds found in a region of the first's result, where that is. */
function withNeutralization(): ChainLink[] {
  const steps: ChainStep[] = [
    { tool: RMGREEN.id, params: { type: 'maximumMask', amount: 0.7 }, mask: undefined, kind: 'stretched' },
    {
      tool: NEUTRALIZE.id,
      params: { left: 80, top: 60, width: 240, height: 180, low: 0.02, high: 0.6 },
      mask: undefined,
      kind: 'stretched',
    },
    { tool: RMGREEN.id, params: { type: 'maximumMask', amount: 0.3 }, mask: undefined, kind: 'stretched' },
  ];
  const none = steps.map(() => undefined);
  return linksOf(
    steps,
    { image: IMAGE, masks: none, others: steps.map(() => []), flows: none, stars: none },
    { channels: IMAGE.statistics.channels, stretch: null },
    undefined,
  );
}

describe('steps in a row on the GPU', () => {
  const size = reducedSize(WIDTH, HEIGHT, reductionFactor(WIDTH, HEIGHT));
  const cases: [string, ChainLink[]][] = [
    ['a formula, the colour taken out after it, and one more', chain('g = 3, s0 = 0.16, k = 0.35')],
    ['with other constants', chain('g = 6, s0 = 0.05, k = 0.9')],
    ['through a mask on the second', chain('g = 3, s0 = 0.16, k = 0.35', MASK)],
    ['a neutral type at part of its amount', chain('g = 3, s0 = 0.16, k = 0.35', undefined, { type: 'averageNeutral', amount: 0.45 })],
    [
      'a neutral type at part of its amount, through a mask',
      chain('g = 3, s0 = 0.16, k = 0.35', MASK, { type: 'maximumNeutral', amount: 0.6 }),
    ],
    [
      'with a stretch that finds itself from the image arriving, measured on the GPU',
      [...chain('g = 3, s0 = 0.16, k = 0.35').slice(0, 2), automaticGhs(IMAGE)],
    ],
    ['a blend screening other images over what the steps before give (an image joined to one kept on the GPU)', withBlend()],
    ['a Background neutralization after a step, its backgrounds measured on the GPU', withNeutralization()],
    ['a Split into Pixel math after the steps, its images the channels of what arrives', withSplit()],
    ['the stars two stretches carry, into a blend that screens them back (lanes)', laneLinks(IMAGE, STARS, laneSteps(false))],
    ['the stars two stretches carry, their colour kept', laneLinks(IMAGE, STARS, laneSteps(true))],
    [
      'the stars an automatic stretch carries, its numbers found from the image on the GPU',
      laneLinks(IMAGE, STARS, laneSteps(false, true)),
    ],
  ];
  const gpu = new Sketcher();
  for (const [name, links] of cases) {
    it(`gives the workers' picture: ${name}`, async () => {
      const cpu = await new Sketcher({ gpu: false }).drawChain(IMAGE, links, size, true);
      const drawn = await gpu.drawChain(IMAGE, links, size, true);
      expect(drawn.shown.length).toBe(cpu.shown.length);
      let worst = 0;
      cpu.shown.forEach((plane, c) =>
        plane.forEach((value, i) => (worst = Math.max(worst, Math.abs(value - (drawn.shown[c]?.[i] ?? NaN)) * 255))),
      );
      // 32-bit floats against 64-bit, through three steps
      expect(worst, `worst ${worst} levels`).toBeLessThan(1);
      expect(drawn.statistics?.length).toBe(3);
    });
  }
});
