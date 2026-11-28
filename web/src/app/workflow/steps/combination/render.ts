// What a combination gives, computed here for the live preview of a combination step (CombinationPreview,
// through the sketch engine: every pixel of the images arriving at their full size, ../sketch/). It is what
// Siril's rgbcomp does as the step runs it (shared/src/tool/sirilscript.ts), held against what Siril 1.4.4 gave
// for the same pixels (render.spec.ts):
//
//   - each of R, G and B is its image multiplied by its weight and cut off at white;
//   - with a luminance image (LRGB combination), the colour goes to hue, saturation and lightness (HSL:
//     ../colour-models.ts), the luminance image, weighted and cut off at white too, takes the place of its
//     lightness, and it comes back to red, green and blue.
//
// So a luminance that is black gives black whatever the colour, and one that is white gives white.
//
// With a colour image (LRGB combination's "Colour image" port) the colour is that image as it is, unweighted
// (which image is which: the combination kernel, ../sketch/kernels.ts).
import { hslToRgb, rgbToHsl } from '../colour-models';

/** The settings of a combination that the sketch follows. */
export interface Combination {
  /** What each channel's image is multiplied by. */
  readonly weights: { readonly r: number; readonly g: number; readonly b: number; readonly l: number };
}

/** The images to combine, one channel each and all of one size. `l` only where a luminance image is put on the colour. */
export interface Planes {
  readonly r: Float32Array;
  readonly g: Float32Array;
  readonly b: Float32Array;
  readonly l?: Float32Array;
}

/** A sample multiplied by a weight, cut off at white as the step cuts it (and at black, for a weight below 0). */
const weighted = (value: number, weight: number): number => {
  const product = value * weight;
  return product <= 0 ? 0 : product >= 1 ? 1 : product;
};

/** Combines the planes into `out` (red, green and blue, each as long as a plane). */
export function renderCombination(planes: Planes, out: readonly Float32Array[], combination: Combination): void {
  const { weights } = combination;
  const { r: pr, g: pg, b: pb, l: pl } = planes;
  const [or, og, ob] = out;
  if (!or || !og || !ob) return;
  const work = new Float64Array(3);
  for (let p = 0; p < pr.length; p++) {
    const r = weighted(pr[p] ?? 0, weights.r);
    const g = weighted(pg[p] ?? 0, weights.g);
    const b = weighted(pb[p] ?? 0, weights.b);
    if (!pl) {
      or[p] = r;
      og[p] = g;
      ob[p] = b;
      continue;
    }
    rgbToHsl(r, g, b, work);
    hslToRgb(work[0] ?? 0, work[1] ?? 0, weighted(pl[p] ?? 0, weights.l), work);
    or[p] = work[0] ?? 0;
    og[p] = work[1] ?? 0;
    ob[p] = work[2] ?? 0;
  }
}
