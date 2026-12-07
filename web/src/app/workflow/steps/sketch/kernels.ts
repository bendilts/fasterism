// Every kernel the sketch engine runs (kernel.ts), by name: the arithmetic of each step's live picture, as its
// own module has it, applied to a band of rows. The workers find a kernel here by the name a pass carries, so
// a step's picture is worked out by the same code wherever it runs.
import { colorizeImage, type ColorizeSettings } from '@fasterism/shared/tool/colorize';
import { curveOf, type CurvesSettings } from '@fasterism/shared/tool/curves';
import { flattenBand, type FlattenDrawing } from '@fasterism/shared/tool/flatten';
import { ghsTransfer, type GhsSettings } from '@fasterism/shared/tool/ghs';
import type { MtfSettings } from '@fasterism/shared/tool/mtf';
import { drawingImage, drawingPlan, finished, runPmBand, type PmDrawing } from '@fasterism/shared/tool/sirilpm-evaluate';
import { starsBand, type StarsDrawing } from '@fasterism/shared/tool/stretchstars';
import { arcsinhStretch, type ArcsinhSettings } from '../arcsinh/arcsinh';
import { renderCombination, type Combination } from '../combination/render';
import { renderCurves } from '../curves/curves-render';
import { ghsPixels, measuresLargest } from '../ghs/ghs-render';
import { renderMtf } from '../histogram/render';
import { renderNeutralize, sampleBand, type NeutralizeDrawing, type NeutralSample } from '../neutralize/neutralize';
import { renderRemoveGreen, type RemoveGreenSettings } from '../rmgreen/rmgreen';
import { renderSaturation, type SaturationDrawing } from '../saturation/satu';
import { copyInto, kernel, type Kernel, type Report } from './kernel';
import { tabulated } from './table';

/** The images of a combination, in the order the sketch is given them. */
export type CombinationKey = 'rgb' | 'r' | 'g' | 'b' | 'l';

export const KERNELS = {
  ghs: kernel<GhsSettings>({
    measures: (settings) => measuresLargest(settings),
    run(settings, band, out, context) {
      const transfer = context.prepared(() => tabulated(ghsTransfer(settings)));
      const result = ghsPixels(band.images[0] ?? [], settings, { transfer, into: out, largest: context.measured });
      return { overWhite: result.overWhite, largest: result.largest };
    },
  }),

  arcsinh: kernel<ArcsinhSettings>({
    run(settings, band, out) {
      const result = arcsinhStretch(band.images[0] ?? [], settings, out);
      // (written straight into the band of the result where that has the image's channels)
      if (out.some((channel, c) => channel !== result.channels[c])) copyInto(result.channels, out);
      return { clippedWhite: result.clippedWhite };
    },
  }),

  /** Siril's mtf, of the channels chosen. */
  histogram: kernel<MtfSettings>({
    run(settings, band, out) {
      renderMtf(band.images[0] ?? [], settings, out);
      return {};
    },
  }),

  rmgreen: kernel<RemoveGreenSettings>({
    run(settings, band, out) {
      renderRemoveGreen(band.images[0] ?? [], settings, out);
      return {};
    },
  }),

  /**
   * Siril's PixelMath as Siril works it out (shared/src/tool/sirilpm-evaluate.ts): `names` are the images of
   * band.images, in their order. A first pass finds the least and greatest of the raw result (what "Rescale"
   * maps from, and what says whether the app divides the file by 65535); the second works the result out and
   * makes of it what the app reads of the file Siril writes. A blend's picture (`clip`) is only cut off at black
   * and white.
   */
  pixelMath: kernel<PmDrawing>({
    measures: (drawing) => drawing.clip !== true,
    run(drawing, band, out, context): Report {
      const [image = []] = band.images;
      const plan = context.prepared(() => drawingPlan(drawing));
      if (!plan.ok) {
        copyInto(image, out);
        return { failed: 1 };
      }
      const images = plan.images.map((name) => ({ channels: drawingImage(drawing, band.images, name) }));
      const { extent, notFinite } = runPmBand(plan, images, out);
      const rescale = plan.rescale;
      if (context.measuring) return { largest: rescale ? extent.most : extent.largestFinite, least: extent.least };
      let below = 0;
      let above = 0;
      const whole = rescale
        ? { least: context.least ?? extent.least, most: context.measured ?? extent.most, largestFinite: 0 }
        : { least: 0, most: 0, largestFinite: context.measured ?? extent.largestFinite };
      for (const channel of out)
        for (let i = 0; i < channel.length; i++) {
          const raw = channel[i] ?? 0;
          const value = drawing.clip ? (Number.isNaN(raw) ? 0 : Math.min(1, Math.max(0, raw))) : finished(raw, rescale, whole);
          if (value < 0) below++;
          else if (value > 1) above++;
          channel[i] = value;
        }
      return { notFinite, below, above, largest: extent.largestFinite };
    },
  }),

  /** The curve as Siril's pm works out the expression the step is run as (shared/src/tool/curves.ts). */
  curves: kernel<CurvesSettings>({
    run(settings, band, out, context) {
      renderCurves(
        band.images[0] ?? [],
        settings,
        context.prepared(() => curveOf(settings)),
        out,
      );
      return {};
    },
  }),

  /** The app's Background neutralization: each channel less its background plus the least, found on the page from the whole image (../neutralize/neutralize.ts). */
  neutralize: kernel<NeutralizeDrawing>({
    run(drawing, band, out) {
      renderNeutralize(band.images[0] ?? [], drawing, out);
      return {};
    },
  }),

  /** The background's pixels of a Background neutralization after another step in one drawing: what its backgrounds are the medians of (../neutralize/neutralize.ts `sampleBand`). */
  neutralSample: kernel<NeutralSample>({
    run(sample, band, out) {
      sampleBand(band.images[0] ?? [], band.width, band.top, band.rows, sample, out);
      return {};
    },
  }),

  /** The app's Colourize: three channels of the brightness of what arrives, in one hue (shared/src/tool/colorize.ts). */
  colorize: kernel<ColorizeSettings>({
    run(settings, band, out) {
      colorizeImage(band.images[0] ?? [], settings, out);
      return {};
    },
  }),

  /** The app's Flatten large scales: each channel less a share of its large scales, made on the page from the whole image (shared/src/tool/flatten.ts). */
  flatten: kernel<FlattenDrawing>({
    run(drawing, band, out) {
      flattenBand(band.images[0] ?? [], band.width, band.top, band.rows, drawing.scales, drawing.share, drawing.place, out);
      return {};
    },
  }),

  /** Siril's satu, its threshold worked out from the image arriving (../saturation/satu.ts). */
  saturation: kernel<SaturationDrawing>({
    run(drawing, band, out) {
      renderSaturation(band.images[0] ?? [], drawing, out);
      return {};
    },
  }),

  /** The stars a stretch carries beside its image (shared/src/tool/stretchstars.ts): screened onto it, or given its curve. */
  stars: kernel<StarsDrawing>({
    run(drawing, band, out) {
      starsBand(drawing, band.images, out);
      return {};
    },
  }),

  /**
   * `keys`: which image of the combination each of band.images is. The colour is the colour image where there
   * is one, as it is; otherwise the images of R, G and B, weighted, a channel with no image black. Of an image for one channel, or for L, the
   * first channel is read: Siril takes only images of one channel there (the step's picture says so).
   */
  combination: kernel<{ readonly keys: readonly CombinationKey[]; readonly combination: Combination }>({
    run({ keys, combination }, band, out) {
      const image = (key: CombinationKey): readonly Float32Array[] | undefined => {
        const at = keys.indexOf(key);
        return at < 0 ? undefined : band.images[at];
      };
      const colour = image('rgb');
      const own = (key: 'r' | 'g' | 'b', index: number): Float32Array | undefined =>
        colour ? (colour[index] ?? colour[0]) : image(key)?.[0];
      const given = [own('r', 0), own('g', 1), own('b', 2)];
      const some = given.find((plane) => plane !== undefined);
      if (!some) throw new Error('a combination needs an image on at least one of R, G and B, or a colour image');
      // (a channel nothing arrives on is black, as the step makes it: sirilscript.ts `channelFiles`)
      const black = given.includes(undefined) ? new Float32Array(some.length) : some;
      const [r, g, b] = given.map((plane) => plane ?? black) as [Float32Array, Float32Array, Float32Array];
      const l = image('l')?.[0];
      const { weights } = combination;
      // (a colour image is taken as it is: the weights are of the images on the channel ports)
      renderCombination(l ? { r, g, b, l } : { r, g, b }, out, colour ? { weights: { r: 1, g: 1, b: 1, l: weights.l } } : combination);
      return {};
    },
  }),
} satisfies Record<string, Kernel<never>>;

export type KernelName = keyof typeof KERNELS;

/** What a kernel's settings are. */
export type KernelParams<K extends KernelName> = (typeof KERNELS)[K] extends Kernel<infer P> ? P : never;
