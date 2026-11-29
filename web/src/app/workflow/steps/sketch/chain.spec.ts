// Steps in a row drawn as one picture (Sketcher.drawChain), on the workers or this thread: the same as drawing
// each at full size and the next on what it gave.
import { pmSettingsOf } from '@fasterism/shared/tool/sirilpm';
import { removeGreenSettingsOf } from '../rmgreen/rmgreen';
import { picture, testImage } from './gpu-testing';
import { reducedSize, reductionFactor } from './reduce';
import { automaticGhs } from './chain-testing';
import { BLEND, COLORIZE } from '@fasterism/shared/tool/custom';
import { linksOf, type Source } from '../composite-picture';
import type { ChainStep } from '../live-arriving';
import { PM } from '@fasterism/shared/tool/siril';
import { liveStageOf } from './stages';
import { Sketcher, type ChainLink } from './sketcher';
import { laneLinks, laneSteps } from './lanes-testing';

const WIDTH = 301;
const HEIGHT = 203;
const IMAGE = picture(WIDTH, HEIGHT, testImage(WIDTH, HEIGHT, [0.9, 1.2, 0.8]));
const FORMULA = pmSettingsOf({
  singleExpression: false,
  expressionRed: '(I1^~I1)*min(g*I1, 1) + ~(I1^~I1)*0.5',
  expressionGreen: '~(~I1*~(k*max(I1-0.3, 0)))',
  expressionBlue: 'I1',
  parameters: 'g = 3, k = 0.35',
});
const drawing = (settings: typeof FORMULA) => ({ settings, names: ['I1'], counts: { I1: 3 }, statistics: {} });
const LINKS: ChainLink[] = [
  { kernel: 'pixelMath', params: drawing(FORMULA) },
  { kernel: 'rmgreen', params: removeGreenSettingsOf({ type: 'maximumMask', amount: 0.7 }) },
];
const size = reducedSize(WIDTH, HEIGHT, reductionFactor(WIDTH, HEIGHT));
const MASK = [Float32Array.from({ length: WIDTH * HEIGHT }, (_, i) => Math.floor(i / WIDTH) / HEIGHT)];

/** The two steps one after the other: the first at full size, the second on what it gave (its statistics found by sorting it). */
async function oneByOne(links: readonly ChainLink[]): Promise<readonly Float32Array[]> {
  const [first, second] = links;
  if (!first || !second) throw new Error('two steps');
  const whole = await new Sketcher({ gpu: false }).draw({ ...first, images: [IMAGE] }, { width: WIDTH, height: HEIGHT });
  const between = picture(
    WIDTH,
    HEIGHT,
    whole.shown.map((channel) => channel.slice()),
  );
  const { given, ...own } = second;
  return (await new Sketcher({ gpu: false }).draw({ ...(given ? given(between.statistics) : own), images: [between] }, size)).shown;
}

describe('steps in a row drawn as one picture', () => {
  it('give what drawing each in turn gives', async () => {
    const expected = await oneByOne(LINKS);
    const sketcher = new Sketcher({ gpu: false });
    const drawn = await sketcher.drawChain(IMAGE, LINKS, size);
    expect(drawn.shown.map((channel) => [...channel])).toEqual(expected.map((channel) => [...channel]));
    // drawn again with another setting of the first, the second sees the new image, not what it kept of the last
    const again: ChainLink[] = [
      { ...LINKS[0], kernel: 'pixelMath', params: drawing({ ...FORMULA, parameters: 'g = 5, k = 0.8' }) },
      LINKS[1] ?? LINKS[0],
    ] as ChainLink[];
    const changed = await sketcher.drawChain(IMAGE, again, size);
    expect(changed.shown.map((channel) => [...channel])).toEqual((await oneByOne(again)).map((channel) => [...channel]));
    expect(changed.shown[0]?.[size.width * 10 + 10]).not.toBe(expected[0]?.[size.width * 10 + 10]);
  });

  it('apply each step’s mask to what arrives at that step', async () => {
    const masked: ChainLink[] = [LINKS[0] ?? LINKS[1], { ...LINKS[1], mask: MASK, inverted: true }] as ChainLink[];
    const expected = await oneByOne(masked);
    const drawn = await new Sketcher({ gpu: false }).drawChain(IMAGE, masked, size);
    expect(drawn.shown.map((channel) => [...channel])).toEqual(expected.map((channel) => [...channel]));
  });

  it('take the colour out at part of a neutral type’s amount, with and without a mask, as the step drawn on its own does', async () => {
    const neutral = { kernel: 'rmgreen', params: removeGreenSettingsOf({ type: 'averageNeutral', amount: 0.45 }) } as ChainLink;
    const full = { kernel: 'rmgreen', params: removeGreenSettingsOf({ type: 'averageNeutral', amount: 1 }) } as ChainLink;
    for (const links of [
      [LINKS[0], neutral],
      [LINKS[0], { ...neutral, mask: MASK, inverted: false }],
    ] as ChainLink[][]) {
      const expected = await oneByOne(links);
      const drawn = await new Sketcher({ gpu: false }).drawChain(IMAGE, links, size);
      expect(drawn.shown.map((channel) => [...channel])).toEqual(expected.map((channel) => [...channel]));
    }
    // (and the amount counts: not the neutral type in full)
    const part = await new Sketcher({ gpu: false }).drawChain(IMAGE, [LINKS[0], neutral] as ChainLink[], size);
    const whole = await new Sketcher({ gpu: false }).drawChain(IMAGE, [LINKS[0], full] as ChainLink[], size);
    expect(part.shown.map((channel) => [...channel])).not.toEqual(whole.shown.map((channel) => [...channel]));
  });

  it('of one step is that step’s drawing, its statistics when asked for', async () => {
    const drawn = await new Sketcher({ gpu: false }).drawChain(IMAGE, [LINKS[1] ?? LINKS[0]] as ChainLink[], size, true);
    const own = await new Sketcher({ gpu: false }).draw({ ...(LINKS[1] ?? LINKS[0]), images: [IMAGE], statistics: true } as never, size);
    expect(drawn.shown.map((channel) => [...channel])).toEqual(own.shown.map((channel) => [...channel]));
    expect(drawn.statistics).toEqual(own.statistics);
  });

  it('make a step that reads the statistics of what arrives at it from the statistics of the step before', async () => {
    const links: ChainLink[] = [LINKS[0] ?? LINKS[1], automaticGhs(IMAGE)] as ChainLink[];
    const expected = await oneByOne(links);
    const drawn = await new Sketcher({ gpu: false }).drawChain(IMAGE, links, size);
    expect(drawn.shown.map((channel) => [...channel])).toEqual(expected.map((channel) => [...channel]));
  });

  it("draw a step that reads other images too (a blend's B) with them, after what arrives", async () => {
    // the stars a blend screens back: a sparse grey image, and the blend after the first step
    const stars = picture(
      WIDTH,
      HEIGHT,
      [0, 1, 2].map(() => Float32Array.from({ length: WIDTH * HEIGHT }, (_, i) => (i % 97 === 0 ? 0.9 : 0.01))),
    );
    const stage = liveStageOf(BLEND.id);
    const request = stage?.request({ mode: 'screen', wa: 1, wb: 0.8 }, IMAGE.statistics, undefined, [stars.statistics]);
    if (!request) throw new Error('Blend is drawn live');
    const blend = { kernel: request.kernel, params: request.params, others: [stars] } as ChainLink;
    const links = [LINKS[0], blend] as ChainLink[];
    // drawn one by one: the formula at full size, then the blend of what it gave and the stars
    const first = await new Sketcher({ gpu: false }).draw({ ...(LINKS[0] as ChainLink), images: [IMAGE] } as never, {
      width: WIDTH,
      height: HEIGHT,
    });
    const between = picture(
      WIDTH,
      HEIGHT,
      first.shown.map((channel) => channel.slice()),
    );
    const expected = await new Sketcher({ gpu: false }).draw(
      { kernel: request.kernel, params: request.params, images: [between, stars] } as never,
      size,
    );
    const drawn = await new Sketcher({ gpu: false }).drawChain(IMAGE, links, size);
    expect(drawn.shown.map((channel) => [...channel])).toEqual(expected.shown.map((channel) => [...channel]));
    // and the stars are in it: brighter where they are than the formula alone
    const alone = await new Sketcher({ gpu: false }).drawChain(IMAGE, [LINKS[0]] as ChainLink[], size);
    expect(drawn.shown[0]?.reduce((sum, v) => sum + v, 0)).toBeGreaterThan(alone.shown[0]?.reduce((sum, v) => sum + v, 0) ?? Infinity);
  });

  it("draw a Split into Pixel math as Pixel math of the image's channels, as the formula on three images gives", async () => {
    const params = { singleExpression: false, expressionRed: 'I1*0.7+I3*0.3', expressionGreen: 'I2', expressionBlue: 'max(I3, I1*0.5)' };
    const stage = liveStageOf(PM.id);
    const viewed = stage?.request(params, IMAGE.statistics, undefined, [], undefined, { I1: 0, I2: 1, I3: 2 });
    if (!viewed) throw new Error('Pixel math is drawn live');
    const drawn = await new Sketcher({ gpu: false }).drawChain(
      IMAGE,
      [{ kernel: viewed.kernel, params: viewed.params } as ChainLink],
      size,
    );
    // the same formula given the three channels as images of their own
    const [r, g, b] = IMAGE.values.channels.map((channel) => picture(WIDTH, HEIGHT, [channel]));
    const settings = pmSettingsOf(params);
    const three = { settings, names: ['I1', 'I2', 'I3'], counts: { I1: 1, I2: 1, I3: 1 }, statistics: {} };
    const expected = await new Sketcher({ gpu: false }).draw(
      { kernel: 'pixelMath', params: three, images: [r, g, b], channels: 3 } as never,
      size,
    );
    expect(drawn.shown.map((channel) => [...channel])).toEqual(expected.shown.map((channel) => [...channel]));
  });

  it('draw a blend reached on B (the stars changed, A as it is) as the blend of the two', async () => {
    const stars = picture(
      WIDTH,
      HEIGHT,
      [0, 1, 2].map(() => Float32Array.from({ length: WIDTH * HEIGHT }, (_, i) => (i % 89 === 0 ? 0.8 : 0.02))),
    );
    const stage = liveStageOf(BLEND.id);
    const onB = stage?.request(
      { mode: 'screen', wa: 1, wb: 0.7 },
      stars.statistics,
      undefined,
      [IMAGE.statistics],
      undefined,
      undefined,
      1,
    );
    const onA = stage?.request({ mode: 'screen', wa: 1, wb: 0.7 }, IMAGE.statistics, undefined, [stars.statistics]);
    if (!onB || !onA) throw new Error('Blend is drawn live');
    const viaB = await new Sketcher({ gpu: false }).drawChain(
      stars,
      [{ kernel: onB.kernel, params: onB.params, others: [IMAGE] } as ChainLink],
      size,
    );
    const viaA = await new Sketcher({ gpu: false }).drawChain(
      IMAGE,
      [{ kernel: onA.kernel, params: onA.params, others: [stars] } as ChainLink],
      size,
    );
    expect(viaB.shown.map((channel) => [...channel])).toEqual(viaA.shown.map((channel) => [...channel]));
  });
  it('tell a step after a Colourize the three channels it made of a grey image (linksOf)', async () => {
    // a grey image coloured red, and grey stars screened back onto it
    const grey = picture(WIDTH, HEIGHT, testImage(WIDTH, HEIGHT, [0.9]));
    const stars = picture(WIDTH, HEIGHT, [Float32Array.from({ length: WIDTH * HEIGHT }, (_, i) => (i % 97 === 0 ? 0.9 : 0))]);
    const steps: ChainStep[] = [
      { tool: COLORIZE.id, params: { hue: 0, saturation: 1 }, mask: undefined, kind: 'stretched' },
      {
        tool: BLEND.id,
        params: { mode: 'screen', wa: 1, wb: 1 },
        mask: undefined,
        kind: 'stretched',
        others: [undefined, undefined, undefined, undefined, undefined, undefined, undefined],
      },
    ];
    const source: Source = {
      image: grey,
      masks: [undefined, undefined],
      others: [[], [stars]],
      flows: [undefined, undefined],
      stars: [undefined, undefined],
    };
    const links = linksOf(steps, source, { channels: grey.statistics.channels, stretch: null }, undefined);
    const drawn = await new Sketcher({ gpu: false }).drawChain(grey, links, size);
    // drawn one by one: the Colourize at full size, then the blend of what it gave and the stars
    const [colorize] = links;
    const first = await new Sketcher({ gpu: false }).draw({ ...(colorize as ChainLink), images: [grey] } as never, {
      width: WIDTH,
      height: HEIGHT,
    });
    const between = picture(
      WIDTH,
      HEIGHT,
      first.shown.map((channel) => channel.slice()),
    );
    const request = liveStageOf(BLEND.id)?.request({ mode: 'screen', wa: 1, wb: 1 }, between.statistics, undefined, [stars.statistics]);
    if (!request) throw new Error('Blend is drawn live');
    const expected = await new Sketcher({ gpu: false }).draw({ ...request, images: [between, stars] } as never, size);
    expect(drawn.shown.length).toBe(3);
    expect(drawn.shown.map((channel) => [...channel])).toEqual(expected.shown.map((channel) => [...channel]));
    // (green is not left at 0: the bright parts of the red fade to white, and the stars are white)
    expect(Math.max(...(drawn.shown[1] ?? []))).toBeGreaterThan(0.5);
  });
});

describe('a chain with lanes: the stars a stretch carries, into a blend', () => {
  const stars = picture(
    WIDTH,
    HEIGHT,
    [1, 0.7, 0.4].map((k) =>
      Float32Array.from({ length: WIDTH * HEIGHT }, (_, i) => (i % 53 === 0 ? 0.6 * k : i % 89 === 0 ? 0.05 * k : 0)),
    ),
  );
  const full = { width: WIDTH, height: HEIGHT };

  it('screened back, the stars give what the stretches make of the image with its stars', async () => {
    const drawn = await new Sketcher({ gpu: false }).drawChain(IMAGE, laneLinks(IMAGE, stars, laneSteps(false)), full);
    // the same two stretches, drawn on the image with the stars screened onto it
    const screened = picture(
      WIDTH,
      HEIGHT,
      IMAGE.values.channels.map((channel, c) =>
        channel.map((v, i) => 1 - (1 - Math.min(1, Math.max(0, v))) * (1 - (stars.values.channels[c]?.[i] ?? 0))),
      ),
    );
    // (the links: the two stretches, the lanes of the stars of each, three links a stretch, and the blend)
    const [first, second, ...rest] = laneLinks(IMAGE, stars, laneSteps(false));
    if (!first || !second) throw new Error('links');
    expect(rest.map((link) => link.kernel)).toEqual(['stars', 'histogram', 'stars', 'stars', 'histogram', 'stars', 'pixelMath']);
    const own = (link: ChainLink): ChainLink => ({ kernel: link.kernel, params: link.params });
    const expected = await new Sketcher({ gpu: false }).drawChain(screened, [own(first), own(second)], full);
    let worst = 0;
    expected.shown.forEach((plane, c) =>
      plane.forEach((value, i) => (worst = Math.max(worst, Math.abs(value - (drawn.shown[c]?.[i] ?? NaN))))),
    );
    expect(worst).toBeLessThan(2e-6);
  });

  it('with only luminance, the stars keep the colour they arrived with', async () => {
    const links = laneLinks(IMAGE, stars, laneSteps(true));
    // (the stars the second stretch gives: the link before the blend)
    const drawn = await new Sketcher({ gpu: false }).drawChain(IMAGE, links.slice(0, -1), full);
    const [r, g, b] = drawn.shown;
    for (let i = 0; i < WIDTH * HEIGHT; i += 53) {
      if (!((r?.[i] ?? 0) > 1e-4) || (r?.[i] ?? 0) >= 1) continue;
      expect((g?.[i] ?? 0) / (r?.[i] ?? 1)).toBeCloseTo(0.7, 4);
      expect((b?.[i] ?? 0) / (r?.[i] ?? 1)).toBeCloseTo(0.4, 4);
    }
  });
});
