// The drawing of a case of pixelmath.siril.ts, for the specs of the Pixel math sketch on the workers and on the GPU.
import { pmSettingsOf } from '@fasterism/shared/tool/sirilpm';
import { namedImages, resultChannels, statisticKey, statisticsUsed, type PmDrawing } from '@fasterism/shared/tool/sirilpm-evaluate';
import { sirilStatistic } from '@fasterism/shared/tool/sirilpm-statistics';
import type { ValuedPicture } from '../live-values-picture';
import { picture } from '../sketch/gpu-testing';
import { HEIGHT, IMAGES, WIDTH, type Run } from './pixelmath.siril';

/** The images of a run on I1, I2 …, and the drawing of it, with the statistics its expressions put in. */
export function drawingOf(run: Run): { readonly images: ValuedPicture[]; readonly drawing: PmDrawing; readonly channels: number } {
  const settings = pmSettingsOf(run.params);
  const names = run.images.map((_, index) => `I${index + 1}`);
  const values = run.images.map((file) => (IMAGES[file]?.channels ?? []).map((channel) => Float32Array.from(channel)));
  const counts = Object.fromEntries(names.map((name, index) => [name, values[index]?.length ?? 1]));
  const statistics: Record<string, number> = {};
  for (const use of statisticsUsed(settings)) {
    const at = names.indexOf(use.image);
    (values[at] ?? []).forEach((channel, index) => {
      const value = sirilStatistic({ values: channel, width: WIDTH, height: HEIGHT }, use.statistic);
      if (value !== undefined) statistics[statisticKey(use.image, index, use.statistic)] = value;
    });
  }
  const channels = resultChannels(
    settings,
    Object.fromEntries(names.map((name) => [name, { channels: counts[name] ?? 1 }])),
    namedImages(settings),
  );
  return {
    images: values.map((channels) => picture(WIDTH, HEIGHT, channels)),
    drawing: { settings, names, counts, statistics },
    channels,
  };
}
