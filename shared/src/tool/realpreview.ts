// Which tools have a real preview, and how: the step's own operation run on a part of the image arriving at
// it, or on the whole of it reduced in size, with a before and an after picture beside the step
// (docs/editor.md, "A real preview"). This table is all a tool needs to get one: the server reads it to run the
// preview (server/src/engine/realpreview.ts), and the editor to offer it (steps/real-preview/ in the web app,
// which gives every tool listed here the generic settings with the preview beside them, unless the tool has a
// body of its own in step-registry.ts).
//
// To add a tool: one entry in REAL_PREVIEWS, by its tool id.
import type { NumberField } from "./field.ts";
import type { Condition } from "./layout.ts";

/**
 * crop     a rectangle of the image at full resolution: faithful for what works locally (noise reduction,
 *          sharpening, deconvolution, star removal, morphology), and what such a result is judged at;
 * reduced  the whole image, reduced in size by a whole factor: for what measures the whole frame (a gradient, a
 *          stretch that reads the background) or works on large structures.
 */
export type PreviewForm = "crop" | "reduced";

/**
 * How a result picture is shown when the image arriving is linear, and so shown with a screen stretch:
 * same       with the very stretch of the "before" picture (worked out from the image arriving), so that the
 *            two can be compared: what a tool that leaves a linear image linear gives;
 * as-is      as it is: what a stretch gives, and a mask;
 * unclipped  with the midtones of that stretch but no shadows clipped: for an image of what was taken out of
 *            the image (the stars of a star remover), whose black is the level of the sky, so that the
 *            clipping meant for the sky would hide everything faint.
 */
export type PictureShow = "same" | "as-is" | "unclipped";

/** One more picture of a preview, besides "before" and "after": a second image the step makes. */
export interface PreviewPictureSpec {
  /** What the picture is called in the result and in its address: lower-case letters, digits and "_". Not "before" or "after". */
  readonly name: string;
  /** What the editor calls it ("Stars", "Model"). */
  readonly label: string;
  /** The output port of the step whose image it is ("out_stars"). */
  readonly port: `out_${string}`;
  /** Default: "same". */
  readonly show?: PictureShow;
}

export interface RealPreviewSpec {
  /** The forms offered, the one a step starts with first. */
  readonly forms: readonly [PreviewForm, ...PreviewForm[]];
  /**
   * The input whose image is previewed. Default: "in_image". For an input that takes a set of frames it is one
   * frame of the set (the first, unless the request names another).
   */
  readonly source?: string;
  /**
   * The settings that are counted in pixels of the image (a radius, a scale): in the reduced form each is divided
   * by the factor the image was reduced by, so that it covers the same part of the picture. Numbers only.
   */
  readonly scaled?: readonly string[];
  /**
   * The settings that are a number of layers of a wavelet transform, each twice the scale of the one before (1,
   * 2, 4 … pixels): in the reduced form each is one less for every halving of the image, so that the largest
   * layer still covers the same part of it (`layeredSetting`). Numbers only.
   */
  readonly layers?: readonly string[];
  /** Settings the preview runs with whatever the step has: what makes the step give its second image (`stars: true`). */
  readonly params?: Readonly<Record<string, unknown>>;
  /**
   * How "after" is shown beside a linear "before". Default: "as-is" where the workflow says that the step gives
   * a stretched image from a linear one (execution/linearity.ts), and "same" otherwise.
   */
  readonly after?: PictureShow;
  /**
   * How "after" is shown, in place of `after`, while the settings the preview runs with are as `when` says
   * (layout.ts `holds`): where they make the step give a picture of another kind than its result (a view of one
   * layer of a multiscale tool, say).
   */
  readonly afterWhen?: { readonly when: Condition; readonly show: PictureShow };
  /**
   * Read by nothing now: "after" is always the image the step gives on `out_image` for the part previewed
   * (server/worker/ops_realpreview.py), and every other picture the image on the port its entry names.
   */
  readonly inPlace?: boolean;
  /** The inputs whose image is given to the step as it is, never cut or reduced with the image: a PSF. */
  readonly whole?: readonly string[];
  /** More pictures than the two. A picture whose image the step did not make is left out of the result. */
  readonly pictures?: readonly PreviewPictureSpec[];
  /** The longest side of the reduced form, in pixels. Default: REDUCED_SIZE. */
  readonly reducedSize?: number;
  /** Where the preview cannot be trusted, by form: said under the pictures. */
  readonly caution?: Readonly<Partial<Record<PreviewForm, string>>>;
  /** Pictures the editor makes itself from two of the preview's: a mask laid over the image. */
  readonly overlays?: readonly PreviewOverlaySpec[];
  /** The least side of a crop the step runs on, where it is more than CROP_MIN (StarNet refuses less than 512 pixels). */
  readonly cropMin?: number;
  /**
   * Every picture comes with its real values too (unstretched 32-bit floats, at most VALUES_SIZE pixels on the
   * longest side), so that the editor can show it under a stretch of its own: the hard stretch a gradient tool
   * is judged under. They are some megabytes a picture, so only where they are wanted.
   */
  readonly values?: boolean;
  /**
   * A switch of the step (`cfa`) that, while it is on, keeps the corner of a crop on even pixels: a Bayer
   * mosaic's pattern repeats every two, and a crop from an odd one would give the step another pattern.
   */
  readonly evenCrop?: string;
}

/**
 * A picture of a preview that the editor draws, not the worker: the picture `mask` laid over the picture `image`
 * in a colour, as the mask overlay of a masked step (web/src/app/workflow/mask/overlay.ts): tinted where the mask
 * is black. Offered among the results beside the others, while the step's settings are as `when` says.
 */
export interface PreviewOverlaySpec {
  /** As a picture's name: not one of the preview's own. */
  readonly name: string;
  readonly label: string;
  /** The names of the two pictures it is drawn from ("before", "after", or one of `pictures`). */
  readonly image: string;
  readonly mask: string;
  /** While the step's settings are so (layout.ts `holds`): where the mask is a mask, and not a picture of its own. */
  readonly when?: Condition;
}

/** What a network that works on tiles needs at the least: a rectangle smaller than this gives it too little to go by. */
const NETWORK_CROP = 256;

/** A step that works locally: judged on a rectangle at full resolution. */
const LOCAL: RealPreviewSpec = { forms: ["crop"] };

/** The stars a star remover takes out, shown beside what is left. */
const STARS: PreviewPictureSpec = { name: "stars", label: "Stars", port: "out_stars", show: "unclipped" };

/** By tool id. */
export const REAL_PREVIEWS: Readonly<Record<string, RealPreviewSpec>> = {
  tool_app_blurxterminator: {
    forms: ["crop"],
    cropMin: NETWORK_CROP,
    caution: {
      crop: "The automatic PSF is measured on the stars of the rectangle alone: one with few stars is sharpened differently from the whole image.",
    },
  },
  tool_app_noisexterminator: { forms: ["crop"], cropMin: NETWORK_CROP },
  tool_app_starxterminator: { forms: ["crop"], cropMin: 512, pictures: [STARS] },
  tool_siril_starnet: { forms: ["crop"], cropMin: 512, pictures: [STARS] },
  tool_siril_denoise: LOCAL,
  tool_siril_rl: {
    forms: ["crop"],
    whole: ["in_psf"],
    caution: { crop: "A PSF made from the stars or estimated blind is made from the rectangle alone, not from the whole image." },
  },
  tool_siril_unsharp: LOCAL,
  tool_siril_wavelet: LOCAL,
  tool_siril_epf: LOCAL,
  tool_siril_fmedian: LOCAL,
  tool_siril_gauss: LOCAL,
  tool_siril_unpurple: LOCAL,
  tool_siril_synthstar: LOCAL,
  tool_siril_fixbanding: { forms: ["reduced", "crop"] },
  tool_siril_clahe: { forms: ["reduced", "crop"], after: "as-is" },
  // what measures the whole frame: the gradient of the sky, the level of the background
  tool_siril_subsky: {
    forms: ["reduced"],
    values: true,
    caution: {
      reduced: "The samples are laid out on the reduced image: their number per line is the same, so each covers more of the sky.",
    },
  },
  tool_siril_autostretch: { forms: ["reduced"], after: "as-is" },
  tool_siril_autoghs: { forms: ["reduced"], after: "as-is" },
};

/** The real preview of a tool, if it has one. */
export function realPreviewOf(toolId: string): RealPreviewSpec | undefined {
  return Object.hasOwn(REAL_PREVIEWS, toolId) ? REAL_PREVIEWS[toolId] : undefined;
}

/** The longest side of the whole image reduced, where the tool's entry says nothing else. */
export const REDUCED_SIZE = 1024;
/** How large the rectangle of a crop is to begin with, and the least and the most it can be, in pixels of the image a side. */
export const CROP_SIZE = 512;
export const CROP_MIN = 32;
export const CROP_MAX = 2048;

/** The size of an image, in pixels. */
export interface ImageSize {
  readonly width: number;
  readonly height: number;
}

/** A rectangle of an image: its edges in pixels of the image, from the image's upper left corner. */
export interface PreviewBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** The rectangle a crop starts with: the middle of the image, CROP_SIZE a side or as much as the image has. */
export function centreBox(size: ImageSize, side: number = CROP_SIZE): PreviewBox {
  const width = Math.min(side, size.width);
  const height = Math.min(side, size.height);
  const left = Math.floor((size.width - width) / 2);
  const top = Math.floor((size.height - height) / 2);
  return { left, top, right: left + width, bottom: top + height };
}

/**
 * `box` as a rectangle that can be previewed of an image of this size: whole pixels, inside the image, and
 * between `least` (CROP_MIN, or a tool's `cropMin`) and CROP_MAX a side (or as much as the image has). A box
 * that is too large is cut about its middle, one that is too small grows about it, and one outside the image is
 * moved in.
 */
export function fittedBox(box: PreviewBox, size: ImageSize, least: number = CROP_MIN): PreviewBox {
  const along = (low: number, high: number, whole: number): readonly [number, number] => {
    const [a, b] = low <= high ? [Math.round(low), Math.round(high)] : [Math.round(high), Math.round(low)];
    const length = clamp(b - a, Math.min(Math.max(CROP_MIN, least), CROP_MAX, whole), Math.min(CROP_MAX, whole));
    const start = clamp(Math.round((a + b - length) / 2), 0, whole - length);
    return [start, start + length];
  };
  const [left, right] = along(box.left, box.right, size.width);
  const [top, bottom] = along(box.top, box.bottom, size.height);
  return { left, top, right, bottom };
}

/** By how much the whole image is reduced so that its longest side is no more than `longest`: a whole factor, 1 for none. */
export function reductionFactor(size: ImageSize, longest: number = REDUCED_SIZE): number {
  return Math.max(1, Math.ceil(Math.max(size.width, size.height) / Math.max(1, longest)));
}

/**
 * A setting counted in pixels, as the preview runs with it on an image reduced by `factor`: divided by it, a
 * whole number where the setting is one, and within what the setting takes. The server works it out before
 * the worker is handed the job (server/src/engine/realpreview.ts).
 */
export function scaledSetting(value: number, factor: number, field: Pick<NumberField, "integer" | "min" | "max">): number {
  const scaled = field.integer === true ? Math.round(value / factor) : value / factor;
  return clamp(scaled, field.min ?? -Infinity, field.max ?? Infinity);
}

/**
 * A number of dyadic layers (`layers`), as the preview runs with it on an image reduced by `factor`: less by
 * log2 of the factor, rounded (a factor that is no power of two is taken as the nearest one), and within what
 * the setting takes. Worked out by the server likewise (server/src/engine/realpreview.ts).
 */
export function layeredSetting(value: number, factor: number, field: Pick<NumberField, "min" | "max">): number {
  const fewer = factor > 1 ? Math.round(Math.log2(factor)) : 0;
  return clamp(Math.round(value) - fewer, field.min ?? -Infinity, field.max ?? Infinity);
}

/** The longest side of the real values kept with each picture of a preview whose entry says `values`. */
export const VALUES_SIZE = 1024;

/**
 * A crop as a tool whose entry says `evenCrop` runs on it while that switch is on: its corner moved up and
 * left to even pixels, its size kept, so that a Bayer mosaic keeps its pattern. The server does this to the
 * rectangle asked for (engine/realpreview.ts).
 */
export function evenBox(box: PreviewBox): PreviewBox {
  const left = box.left - (box.left % 2);
  const top = box.top - (box.top % 2);
  return { left, top, right: box.right - (box.left - left), bottom: box.bottom - (box.top - top) };
}
