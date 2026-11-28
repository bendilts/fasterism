// The stars of a star removal, stretched with the image they were taken out of. A stretch (the generalised
// hyperbolic stretch, Histogram transformation, Auto stretch, Arcsinh stretch, Curves) has a second input,
// Stars, for the stars separated from the image it is given, and a second output, Stars, for them stretched as
// the image is: by the very curve the image was given, so that the two screened together are what the curve
// makes of the image with its stars, and a stretch of the stars of its own has nothing to be tuned by.
//
// The stars on that port are what is screened onto the image to give the image with its stars, 1 − (1 − I)(1 − T)
// (a star removal's stars to screen; its stars "less the starless image" are as good in a linear image, whose sky is
// near 0, where the two differ by I·T). The step applies its curve f to the image I as ever, gives f(I), and
// applies the same curve, with the same numbers (those found from I where the stretch finds its own), to the image
// with the stars back in, U = 1 − (1 − I)(1 − T): what leaves on Stars is the stars that screened onto f(I) give
// f(U),
//
//     T′ = 1 − (1 − f(U)) / (1 − f(I))      in each channel, between 0 and 1
//
// So a chain of stretches each given the stars of the one before passes them along exactly: at every step the image
// and its stars screened together are what the chain makes of the image with its stars, and a screen blend at the end
// puts them back as if they had never been taken out.
//
// "Stretch only luminance" keeps the colour the stars arrive with: the stars are brightened by what the curve does to
// the mean of the channels, T′ = T · t / mean(T) with t the formula above on the means of f(U) and f(I), and where
// that takes a channel above white the pixel is scaled down as a whole, so that its colour stays.
//
// The arithmetic is the worker's (server/worker/stretchstars.py), and the same here for the editor's live pictures.
import type { FieldDefinition } from "./field.ts";

/** The input the stars arrive on, and the output they leave by, stretched. */
export const STARS_IN = "in_stars";
export const STARS_OUT = "out_stars";

/** The id of the setting, on every tool with the stars ports. */
export const STARS_LUMINANCE = "starsLuminance";

export const STARS_INPUT = { id: STARS_IN, label: "Stars", kind: "file", optional: true } as const;
export const STARS_OUTPUT = { id: STARS_OUT, label: "Stars", kind: "file" } as const;

/** Off, each channel of the stars is stretched as that channel of the image; on, their colour is kept. */
export const STARS_LUMINANCE_FIELD = {
  type: "boolean",
  label: "Stretch only luminance",
  default: false,
} as const satisfies FieldDefinition;

/** The tools with the stars ports, by id. */
export const STRETCHES_WITH_STARS: ReadonlySet<string> = new Set([
  "tool_siril_ght",
  "tool_siril_mtf",
  "tool_siril_autostretch",
  "tool_siril_asinh",
  "tool_app_curves",
]);

/** Whether a tool has the stars ports. */
export function stretchesStars(toolId: string): boolean {
  return STRETCHES_WITH_STARS.has(toolId);
}

/** Whether a step with these settings keeps the colour of the stars. */
export function starsLuminanceOf(params: Readonly<Record<string, unknown>>): boolean {
  return Object.hasOwn(params, STARS_LUMINANCE) && params[STARS_LUMINANCE] === true;
}

/** What separates a value from white below which nothing is told apart from white (no division by it). */
const NEAR_WHITE = 1e-7;

const unit = (value: number): number => (value > 0 ? (value < 1 ? value : 1) : 0);

/** The stars that screened onto `stretched` give `full`: 1 − (1 − full) / (1 − stretched), between 0 and 1. */
export function unscreened(full: number, stretched: number): number {
  const room = 1 - stretched;
  return room > NEAR_WHITE ? unit(1 - (1 - full) / room) : 0;
}

/** The image with the stars screened onto it, both cut off at black and white first: what the curve is applied to for the stars. */
export function screened(image: number, stars: number): number {
  return 1 - (1 - unit(image)) * (1 - unit(stars));
}

/**
 * The stars stretched, for one pixel: `full` is the curve applied to the image with its stars screened on (f(U)),
 * `stretched` to the image alone (f(I)), `stars` the stars as they arrived (T), each a value per channel. Into
 * `into` (as many channels).
 */
export function stretchedStarsPixel(
  full: ArrayLike<number>,
  stretched: ArrayLike<number>,
  stars: ArrayLike<number>,
  luminance: boolean,
  into: number[],
): void {
  const channels = full.length;
  if (!luminance || channels === 1) {
    for (let c = 0; c < channels; c++) into[c] = unscreened(full[c] ?? 0, stretched[c] ?? 0);
    return;
  }
  let meanFull = 0;
  let meanStretched = 0;
  let meanStars = 0;
  for (let c = 0; c < channels; c++) {
    meanFull += full[c] ?? 0;
    meanStretched += stretched[c] ?? 0;
    meanStars += unit(stars[c] ?? 0);
  }
  meanFull /= channels;
  meanStretched /= channels;
  meanStars /= channels;
  const amount = unscreened(meanFull, meanStretched);
  if (!(meanStars > 0) || amount === 0) {
    for (let c = 0; c < channels; c++) into[c] = 0;
    return;
  }
  let largest = 0;
  for (let c = 0; c < channels; c++) {
    const value = (unit(stars[c] ?? 0) * amount) / meanStars;
    into[c] = value;
    if (value > largest) largest = value;
  }
  if (largest > 1) for (let c = 0; c < channels; c++) into[c] = (into[c] ?? 0) / largest;
}

/**
 * Why a step of this tool with these settings cannot give its stars the curve it gives the image, if it cannot:
 * a curve that depends on the whole result (the generalised hyperbolic stretch's "Rescale the whole image", whose
 * scale is the largest value of the result, which the stars change). Undefined where it can.
 */
export function starsProblem(toolId: string, params: Readonly<Record<string, unknown>>): string | undefined {
  if (toolId !== "tool_siril_ght") return undefined;
  const model = params["colourModel"];
  const luminance = model === "human" || model === "even";
  const stretch = params["stretch"] ?? "ght";
  if (luminance && stretch !== "linstretch" && params["clipMode"] === "globalrescale")
    return 'The stars cannot be given the curve of "Rescale the whole image", whose scale is the brightest pixel of the result, which the stars change: choose another clip mode, or take the line from Stars away';
  return undefined;
}

/**
 * What a drawing of the stars a stretch carries works out, in a chain of live pictures: the image with the stars
 * screened onto it (its images: the image, the stars), or the stars the curve gives (its images: the curve
 * applied to the image with the stars, to the image alone, and the stars as they arrived).
 */
export interface StarsDrawing {
  readonly mode: "screen" | "unscreen";
  readonly luminance: boolean;
}

/** A band of a StarsDrawing: each image a list of channels of one length (a grey image's one channel stands for all). */
export function starsBand(drawing: StarsDrawing, images: readonly (readonly Float32Array[])[], out: readonly Float32Array[]): void {
  const pick = (image: readonly Float32Array[] | undefined, c: number): Float32Array | undefined =>
    image?.[Math.min(c, (image?.length ?? 1) - 1)];
  const count = out.length;
  const pixels = out[0]?.length ?? 0;
  if (drawing.mode === "screen") {
    for (let c = 0; c < count; c++) {
      const image = pick(images[0], c);
      const stars = pick(images[1], c);
      const into = out[c];
      if (!into) continue;
      for (let i = 0; i < pixels; i++) into[i] = screened(image?.[i] ?? 0, stars?.[i] ?? 0);
    }
    return;
  }
  const full = new Array<number>(count).fill(0);
  const stretched = new Array<number>(count).fill(0);
  const stars = new Array<number>(count).fill(0);
  const made = new Array<number>(count).fill(0);
  for (let i = 0; i < pixels; i++) {
    for (let c = 0; c < count; c++) {
      full[c] = pick(images[0], c)?.[i] ?? 0;
      stretched[c] = pick(images[1], c)?.[i] ?? 0;
      stars[c] = pick(images[2], c)?.[i] ?? 0;
    }
    stretchedStarsPixel(full, stretched, stars, drawing.luminance, made);
    for (let c = 0; c < count; c++) {
      const into = out[c];
      if (into) into[i] = made[c] ?? 0;
    }
  }
}
