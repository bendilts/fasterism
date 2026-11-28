// Help shared by the steps that move pixels onto a new grid (Rotation, Resample, Register): Siril's
// interpolations and the clamping of the two that overshoot.
import type { FieldHelp } from "../help.ts";

/** What each of Siril's interpolations does, by the values the steps use. */
export const INTERPOLATION_OPTIONS: Readonly<Record<string, string>> = {
  lanczos4:
    "Keeps the most fine detail, and is Siril's default. It overshoots at sharp edges (a dark ring round bright stars), which clamping holds back.",
  cubic: "Bicubic: nearly as sharp, a little faster, and it overshoots less. The first thing to try when Lanczos-4 leaves rings.",
  linear: "Bilinear: the four nearest pixels, averaged. No rings at all, but softer, and it smooths the noise unevenly.",
  area: "Each new pixel is the average of the old pixels it covers. Made for making an image smaller, where it leaves no moiré; enlarging, it does no better than nearest neighbour.",
  nearest:
    "Copies the nearest old pixel. Blocky, and things move by up to half a pixel, but no pixel values are mixed: the noise stays what it was.",
};

/** The interpolation of a step; `what` says what is being done ("turned", "resized"). */
export function interpolation(what: string): FieldHelp {
  return {
    text: [
      `How the new pixels are worked out from the old ones when the image is ${what}. Every choice but nearest neighbour mixes neighbouring pixels, which smooths the noise a little and cannot be undone.`,
      "> Keep Lanczos-4 unless you see dark rings round stars or other marks; then try bicubic, then bilinear.",
    ],
    options: INTERPOLATION_OPTIONS,
  };
}

/** The clamping of bicubic and Lanczos-4. */
export const CLAMPING: FieldHelp = {
  title: "Clamp the interpolation",
  text: [
    "Bicubic and Lanczos-4 overshoot where the image changes sharply: in linear data that is a dark ring, sometimes black pixels, round every bright star. On, the overshoot is held back.",
    "Keep it on. Turn it off only to see whether a mark comes from the clamping itself. The other interpolations do not overshoot, and the setting is not shown for them.",
  ],
};
