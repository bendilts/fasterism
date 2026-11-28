import type { HealthFinding } from '@fasterism/shared/picture/health';
import { DEFAULT_MTF } from '@fasterism/shared/tool/mtf';
import { LiveHealth } from './live-health';
import type { ValuedPicture } from './live-values-picture';
import { markInto, tallied } from './sketch/band';
import { Sketcher } from './sketch/sketcher';

/** A grey image of `width` × `height`: a dark sky at 0.1 with a brighter patch at 0.5 in its upper left corner. */
function image(width: number, height: number, stretch: ValuedPicture['statistics']['stretch'] = null): ValuedPicture {
  const channel = Float32Array.from({ length: width * height }, (_, at) =>
    at % width < width / 4 && at < (width * height) / 4 ? 0.5 : 0.1,
  );
  return {
    values: { width, height, channels: [channel] },
    statistics: { channels: [{ median: 0.1, mad: 0.01, minimum: 0.1, maximum: 0.5, mean: 0.12 }], stretch },
  };
}

const of = (found: readonly HealthFinding[] | undefined, kind: HealthFinding['kind']): HealthFinding | undefined =>
  found?.find((finding) => finding.kind === kind);

describe('the health of a live picture', () => {
  it('counts the samples at 0 and the blown ones of each channel', () => {
    expect(tallied([Float32Array.from([0, 1e-7, 0.5, 0.99, 1, Number.NaN]), Float32Array.from([0.2, 0.989])])).toEqual({
      zero0: 2,
      blown0: 2,
      zero1: 0,
      blown1: 0,
    });
  });

  it('says where the samples at 0 and the blown ones are, for each pixel of the picture', () => {
    // 4 × 2 pixels of two channels, for a picture of 2 × 1: the left block has one pixel at 0 in the second
    // channel and one blown in both; the right block is all at 0 in the first
    const first = Float32Array.from([0.5, 1, 0, 0, 0.5, 0.5, 0, 0]);
    const second = Float32Array.from([0.5, 0.995, 0.5, 0.5, 0, 0.5, 0.5, 0.5]);
    const marks = [new Float32Array(2), new Float32Array(2)];
    markInto([first, second], 4, 2, 2, marks);
    expect([...(marks[0] ?? [])]).toEqual([0.25, 1]);
    expect([...(marks[1] ?? [])]).toEqual([0.25, 0]);
  });

  it('says what a drawing did to the image, held against the image as it arrived', async () => {
    const sketcher = new Sketcher({ gpu: false });
    const health = new LiveHealth(sketcher);
    const arriving = image(48, 32);
    const target = { width: 48, height: 32 };
    expect(health.findings()).toBeUndefined();

    // nothing done to it: nothing blown, nothing crushed, the sky and the subject where they were
    const same = await sketcher.draw({ kernel: 'histogram', params: DEFAULT_MTF, images: [arriving] }, target);
    health.drawn(arriving, same, target, false);
    await Promise.resolve();
    expect(health.findings()?.map((finding) => finding.kind)).toEqual(['blown', 'crushed', 'sky', 'subject']);
    expect(of(health.findings(), 'crushed')).toMatchObject({ level: 'fine', value: '0 %' });
    expect(of(health.findings(), 'sky')).toMatchObject({ level: 'fine', value: '0.10' });
    expect(of(health.findings(), 'subject')).toMatchObject({ level: 'fine', value: '0.50' });

    // a black point above the sky: all of the sky is crushed, and this step did it
    const clipped = await sketcher.draw({ kernel: 'histogram', params: { ...DEFAULT_MTF, low: 0.2 }, images: [arriving] }, target);
    health.drawn(arriving, clipped, target, false);
    await Promise.resolve();
    const crushed = of(health.findings(), 'crushed');
    expect(crushed?.level).toBe('warning');
    expect(crushed?.said).toBe('was 0 %');
    expect(Number.parseFloat(crushed?.value ?? '')).toBeGreaterThan(90);
    // and where: the sky, not the patch in the upper left corner (the picture is the image's size here)
    const marks = health.marks();
    expect(marks).toMatchObject({ width: 48, height: 32 });
    expect(marks?.crushed[0]).toBe(0);
    expect(marks?.crushed[47]).toBe(255);
    expect(marks?.crushed[48 * 31]).toBe(255);
    expect(marks?.blown.some((strength) => strength > 0)).toBe(false);
    expect(of(health.findings(), 'sky')).toMatchObject({ level: 'note', said: 'dark' });

    // a white point below the subject: it is blown
    const blown = await sketcher.draw({ kernel: 'histogram', params: { ...DEFAULT_MTF, high: 0.4 }, images: [arriving] }, target);
    health.drawn(arriving, blown, target, false);
    await Promise.resolve();
    expect(of(health.findings(), 'blown')).toMatchObject({ level: 'warning', said: 'was 0 %' });

    // the image as it arrives is shown: nothing is said
    expect(health.marks()?.blown[0]).toBe(255);
    health.cleared();
    expect(health.findings()).toBeUndefined();
    expect(health.marks()).toBeUndefined();
  });

  it('says only blown and crushed of a result that is linear, and does not blame a step for what arrived', async () => {
    const sketcher = new Sketcher({ gpu: false });
    const health = new LiveHealth(sketcher);
    // (an image that arrives with its sky at 0 already)
    const arriving = image(48, 32, { c0: 0, m: 0.01, c1: 1 });
    arriving.values.channels[0]?.forEach((value, at, channel) => (channel[at] = value < 0.2 ? 0 : value));
    const target = { width: 48, height: 32 };
    const same = await sketcher.draw({ kernel: 'histogram', params: DEFAULT_MTF, images: [arriving] }, target);
    health.drawn(arriving, same, target, true);
    await Promise.resolve();
    expect(health.findings()?.map((finding) => finding.kind)).toEqual(['blown', 'crushed']);
    expect(of(health.findings(), 'crushed')).toMatchObject({ level: 'note', said: 'as it arrived' });
  });

  it('counts the image as it arrives at its full size, where its picture is smaller', async () => {
    const sketcher = new Sketcher({ gpu: false });
    // (larger than a picture: averaged down by 2, where a pixel at 0 beside one that is not is gone)
    const width = 2048;
    const height = 8;
    const channel = Float32Array.from({ length: width * height }, (_, at) => (at % 4 === 0 ? 0 : 0.3));
    const arriving: ValuedPicture = {
      values: { width, height, channels: [channel] },
      statistics: { channels: [{ median: 0.3, mad: 0, minimum: 0, maximum: 0.3, mean: 0.225 }], stretch: null },
    };
    const target = { width: 1024, height: 4 };
    const measured = await sketcher.arrivingMeasured(arriving, target);
    expect(measured.report).toEqual({ zero0: (width * height) / 4, blown0: 0 });
    // (no pixel of the picture is at 0: each is the mean of four, of which two at the most are)
    expect(Math.min(...(measured.shown[0] ?? []))).toBeGreaterThan(0.1);
    // kept: the same again for the same image
    expect(await sketcher.arrivingMeasured(arriving, target)).toBe(measured);
    expect(await sketcher.arriving(arriving, target)).toBe(measured.shown);
  });
});
