// An image worked out live in place of generating its step (live-images.ts), on the GPU: the kernel's result at
// the image's full size, read back whole, against the same arithmetic done here.
import { statisticsOf, stretched } from '@fasterism/shared/picture/stretch';
import type { PictureStatistics, PictureValues } from '@fasterism/shared/picture/values';
import { liveAddressOf } from './live-arriving';
import { LiveImages, type WorkedOut } from './live-images';
import { gpuDevice, gpuWorking } from './sketch/gpu';
import { testImage } from './sketch/gpu-testing';

const WIDTH = 1201;
const HEIGHT = 903;
const PICTURE = '/api/pictures/base';

describe('an image worked out live, on the GPU', () => {
  it('is what each step makes of every pixel at full size, one step after the other', async () => {
    expect(await gpuDevice(), 'WebGPU gave no device').toBeDefined();
    const channels = testImage(WIDTH, HEIGHT, [0.9, 1, 1.1]).map((channel) => channel.map((value) => value * 0.05));
    const values: PictureValues = { width: WIDTH, height: HEIGHT, channels };
    const statistics: PictureStatistics = { channels: channels.map((channel) => statisticsOf(channel)), stretch: null };
    const kept = new Map<string, Promise<WorkedOut>>();
    const worked = (address: string): Promise<WorkedOut> => {
      let found = kept.get(address);
      if (!found) kept.set(address, (found = live.workOut(address)));
      return found;
    };
    const live = new LiveImages({
      whole: async (address) => (address === PICTURE ? values : (await worked(address)).values),
      statistics: async (address) => (address === PICTURE ? statistics : (await worked(address)).statistics),
    });
    const first = { low: 0.002, mid: 0.05, high: 1 };
    const second = { low: 0.1, mid: 0.4, high: 0.95 };
    const between = liveAddressOf({
      tool: 'tool_siril_mtf',
      params: first,
      image: PICTURE,
      mask: undefined,
      kind: 'stretched',
      steps: 1,
    });
    const last = liveAddressOf({ tool: 'tool_siril_mtf', params: second, image: between, mask: undefined, kind: 'stretched', steps: 2 });

    const result = await worked(last);
    expect(gpuWorking(), 'the drawing did not come from the GPU').toBe(true);
    expect(result.values.width).toBe(WIDTH);
    expect(result.values.height).toBe(HEIGHT);
    expect(result.values.channels.length).toBe(3);
    let worst = 0;
    channels.forEach((channel, c) => {
      const made = result.values.channels[c];
      expect(made?.length).toBe(channel.length);
      for (let i = 0; i < channel.length; i++)
        worst = Math.max(
          worst,
          Math.abs(
            (made?.[i] ?? Number.NaN) -
              stretched(
                { c0: second.low, m: second.mid, c1: second.high },
                stretched({ c0: first.low, m: first.mid, c1: first.high }, channel[i] ?? 0),
              ),
          ),
        );
    });
    expect(worst).toBeLessThan(2e-5);
    // what is kept beside it is of the result
    result.values.channels.forEach((channel, c) => {
      const real = statisticsOf(Float32Array.from(channel));
      const found = result.statistics.channels[c];
      expect(Math.abs((found?.median ?? Number.NaN) - real.median)).toBeLessThan(1e-6);
      expect(Math.abs((found?.mad ?? Number.NaN) - real.mad)).toBeLessThan(1e-6);
      expect(found?.maximum).toBeCloseTo(real.maximum, 6);
      expect(result.histogram.channels[c]?.reduce((sum, count) => sum + count, 0)).toBe(WIDTH * HEIGHT);
    });
  });
});
