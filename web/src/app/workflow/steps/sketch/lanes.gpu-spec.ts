// How quickly the GPU draws a chain with lanes at the size of a real master (6210 × 3984, in colour): the stars a
// star removal separates carried through three stretches beside the image, a palette formula and Remove green
// noise on the image, and the blend that screens the stars back, drawn anew for each movement of the first
// stretch's slider as a live picture draws it: at full size, and as the draft drawn while the slider moves
// (draft.ts). Said in the log; the draft held to 10 frames a second. On an Apple silicon laptop in November 2026:
// 25 ms for the image alone, 49 ms with the stars' lanes at full size, 17 ms as a draft.
import type { PictureStatistics } from '@fasterism/shared/picture/values';
import { linksOf, type Source } from '../composite-picture';
import type { ChainStep } from '../live-arriving';
import { picture } from './gpu-testing';
import { gpuUsable, gpuWorking } from './gpu';
import { reducedSize, reductionFactor } from './reduce';
import { Sketcher } from './sketcher';
import { draftable, draftPicture } from './draft';

const WIDTH = 6210;
const HEIGHT = 3984;
const PIXELS = WIDTH * HEIGHT;

function master(): Float32Array[] {
  let seed = 11;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  return [0.0025, 0.0024, 0.0026].map((sky, c) =>
    Float32Array.from({ length: PIXELS }, (_, i) => {
      const x = (i % WIDTH) / WIDTH;
      const y = Math.floor(i / WIDTH) / HEIGHT;
      const nebula = Math.exp(-((x - 0.5) ** 2 + (y - 0.5) ** 2) * 12) * (0.004 + 0.002 * c);
      return sky + nebula + 0.00002 * (random() - 0.5);
    }),
  );
}

function stars(): Float32Array[] {
  return [1, 0.8, 0.6].map((k) =>
    Float32Array.from({ length: PIXELS }, (_, i) => (i % 1777 === 0 ? 0.5 * k : i % 311 === 0 ? 0.02 * k : 0)),
  );
}

const FORAXX = {
  singleExpression: false,
  expressionRed: '(I1^~I1)*max(s0+~s0*(1-(1-(I1-s0)/~s0)^g),0) + ~(I1^~I1)*0.3',
  expressionGreen: '~(~(((I1*I1)^~(I1*I1))*I1 + ~((I1*I1)^~(I1*I1))*0.5) * ~(k*max(I1-0.2,0)))',
  expressionBlue: 'I1',
  parameters: 'g = 3, s0 = 0.24, k = 0.35',
};

/** The steps a drag of GHS 1 draws, the first with its black point σ at `sigma`. */
function steps(sigma: number, lanes: boolean): ChainStep[] {
  const carried = (step: number): Partial<ChainStep> => (lanes ? { stars: step < 0 ? 'stars' : { step, stars: true } } : {});
  return [
    {
      tool: 'tool_siril_ght',
      params: { stretch: 'linstretch', autoBlackPoint: true, blackPointSigma: sigma, starsLuminance: true },
      mask: undefined,
      kind: 'linear',
      ...carried(-1),
    },
    {
      tool: 'tool_siril_ght',
      params: { autoStretch: true, intensity: 8, targetBackground: 0.12, colourModel: 'even', starsLuminance: true },
      mask: undefined,
      kind: 'stretched',
      ...carried(0),
    },
    {
      tool: 'tool_siril_ght',
      params: {
        strength: 0.67,
        intensity: 3,
        symmetryPoint: 0.35,
        shadowsLinearTo: 0.11,
        highlightsLinearFrom: 0.83,
        starsLuminance: true,
      },
      mask: undefined,
      kind: 'stretched',
      ...carried(1),
    },
    { tool: 'tool_siril_pm', params: FORAXX, mask: undefined, kind: 'stretched' },
    { tool: 'tool_siril_rmgreen', params: { type: 'averageNeutral', amount: 0.7 }, mask: undefined, kind: 'stretched' },
    {
      tool: 'tool_app_blend',
      params: { mode: 'screen', wa: 1, wb: 1 },
      mask: undefined,
      kind: 'stretched',
      // (without lanes, the stars on B as they are: the drawing of the image alone)
      others: [lanes ? undefined : 'stars', undefined, undefined, undefined, undefined, undefined, undefined],
      ...(lanes ? { lanes: [{ step: 2, stars: true }, undefined, undefined, undefined, undefined, undefined, undefined] } : {}),
    },
  ];
}

describe('a chain with lanes at full size on the GPU', () => {
  it('follows a drag of the first stretch at 10 frames a second or more', async () => {
    if (!gpuUsable()) return;
    const image = picture(WIDTH, HEIGHT, master());
    const starsImage = picture(WIDTH, HEIGHT, stars(), false);
    const target = reducedSize(WIDTH, HEIGHT, reductionFactor(WIDTH, HEIGHT));
    const channels: PictureStatistics = { channels: image.statistics.channels, stretch: null };
    const reports: Record<string, Readonly<Record<string, number>>> = {};
    const time = async (lanes: boolean, draft = false): Promise<number[]> => {
      const drawnOn = draft ? draftPicture(image) : image;
      const starsOn = draft ? draftPicture(starsImage) : starsImage;
      const sketcher = new Sketcher();
      const times: number[] = [];
      for (let frame = 0; frame < 12; frame++) {
        const chain = steps(-2.8 + frame * 0.05, lanes);
        const source: Source = {
          image: drawnOn,
          masks: chain.map(() => undefined),
          others: chain.map((step) => (step.others ?? []).map((other) => (other === undefined ? undefined : starsOn))),
          flows: chain.map(() => undefined),
          stars: chain.map((_, index) => (index === 0 && lanes ? starsOn : undefined)),
        };
        const started = performance.now();
        const drawn = await sketcher.drawChain(
          drawnOn,
          linksOf(chain, source, channels, undefined),
          target,
          false,
          draft ? image.values : undefined,
        );
        times.push(performance.now() - started);
        if (frame === 11) reports[`${lanes}${draft}`] = drawn.report;
        expect(drawn.shown.length).toBe(3);
      }
      sketcher.release();
      // (the first two: the images put on the GPU, the pipelines made)
      return times.slice(2).sort((a, b) => a - b);
    };
    const without = await time(false);
    const withLanes = await time(true);
    expect(draftable(WIDTH, HEIGHT, target)).toBe(true);
    const drafted = await time(true, true);
    const median = (times: number[]) => times[Math.floor(times.length / 2)] ?? Infinity;
    console.log(
      `6210 × 3984, colour: the image alone ${median(without).toFixed(1)} ms a frame; with the stars carried through three stretches ${median(withLanes).toFixed(1)} ms (${(1000 / median(withLanes)).toFixed(0)} frames a second)`,
    );
    const said = `6210 × 3984, colour: the image alone ${median(without).toFixed(1)} ms a frame; with the stars carried through three stretches ${median(withLanes).toFixed(1)} ms at full size, ${median(drafted).toFixed(1)} ms as a draft (GPU ${gpuWorking()})`;
    console.log(said);
    // what is said of the result's health is the same of a draft, its counts shares of its own pixels
    const share = (report: Readonly<Record<string, number>> | undefined, pixels: number) =>
      Object.fromEntries(
        Object.entries(report ?? {})
          .filter(([name]) => /zero|blown/i.test(name))
          .map(([name, n]) => [name, n / pixels]),
      );
    const whole = share(reports['truefalse'], PIXELS);
    const draftShares = share(reports['truetrue'], Math.ceil(WIDTH / 2) * Math.ceil(HEIGHT / 2));
    expect(Object.keys(whole).length).toBeGreaterThan(0);
    for (const [name, value] of Object.entries(whole))
      expect(Math.abs((draftShares[name] ?? NaN) - value), name).toBeLessThan(Math.max(2e-5, value * 0.05));
    // (the draft is what follows a slider: ten frames a second at the least)
    expect(median(drafted), said).toBeLessThan(100);
  }, 300_000);
});
