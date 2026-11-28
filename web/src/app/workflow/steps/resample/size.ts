// The size in pixels of the image a Resample step gives (Siril's resample), from the size of the image arriving
// and the step's settings: what the step says beside its factor or size, so that it need not be worked out by
// hand. Each rule was seen in Siril 1.4.4, run on blank images of 1001 × 667, 333 × 1000 and 7 × 5 pixels
// (size.spec.ts holds what it gave):
//
//   by a factor           each side times the factor, rounded to the nearest pixel (a half up: 1001 × 0.5 gives
//                         501). Siril takes a factor above 0.2 and up to 5 only: beyond those the step asks
//                         for the width the factor comes to in its place (shared/src/tool/sirilscript.ts), which
//                         has no such limit, and the height follows as for any width;
//   to a width or height  that side as given, and the other in the image's proportions, rounded likewise;
//   to a longest side     the longer side as given, the other in proportion.
//
// A size in pixels of a single digit Siril does not read at all ("Missing argument"): 10 is the least it takes,
// and the step refuses less.
import type { ImageSize } from '@fasterism/shared/tool/realpreview';
import { RESAMPLE } from '@fasterism/shared/tool/siril';

type Params = Readonly<Record<string, unknown>>;

/** The factors Siril itself resamples by: above `above`, and up to `upTo`. */
export const FACTOR_RANGE = { above: 0.2, upTo: 5 } as const;
/** The least size in pixels Siril can be given. */
export const LEAST_PIXELS = 10;
const TOO_SMALL = `Siril resamples to ${LEAST_PIXELS} pixels or more`;

const numberOf = (params: Params, id: 'xSize' | 'ySize'): number => {
  const value = params[id];
  return typeof value === 'number' && Number.isFinite(value) ? value : RESAMPLE.fields[id].default;
};

/** What a Resample step gives: the size, or why Siril refuses the settings. */
export type Resampled = { readonly size: ImageSize } | { readonly refused: string };

/** The setting the size is said under: the one that decides it as the settings are. */
export function decidingSetting(params: Params): 'xSize' | 'ySize' {
  return params['mode'] === 'AbsolutePixels' && params['absoluteMode'] === 'ForceHeight' ? 'ySize' : 'xSize';
}

/** The size the step gives an image of this size, with these settings. */
export function resampledSize(params: Params, size: ImageSize): Resampled {
  const sides = (width: number, height: number): Resampled => ({ size: { width: Math.round(width), height: Math.round(height) } });
  if (params['mode'] !== 'AbsolutePixels') {
    const factor = numberOf(params, 'xSize');
    if (factor === 1) return { size };
    if (factor > FACTOR_RANGE.above && factor <= FACTOR_RANGE.upTo) return sides(size.width * factor, size.height * factor);
    // (a factor Siril does not take: the width it comes to is asked for)
    const width = Math.round(factor * size.width);
    return width < LEAST_PIXELS ? { refused: TOO_SMALL } : sides(width, (size.height * width) / size.width);
  }
  const given = decidingSetting(params);
  const pixels = Math.round(numberOf(params, given));
  if (pixels < LEAST_PIXELS) return { refused: TOO_SMALL };
  const byHeight = given === 'ySize' || (params['absoluteMode'] === 'ForceLongestSide' && size.height > size.width);
  return byHeight ? sides((size.width * pixels) / size.height, pixels) : sides(pixels, (size.height * pixels) / size.width);
}
