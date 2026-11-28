// Help shared by the stretch and curve tools: the three numbers of a histogram stretch (Histogram
// transformation), the settings the two hyperbolic stretches have in common (Siril's B, LP, HP and
// -clipmode=), the sky an automatic stretch goes by, and the interpolation of a curve (Curves).
import type { FieldHelp } from "../help.ts";

/** The picture of a histogram stretch: shadows, midtones and highlights on the transfer curve. */
export const CURVE_PICTURE = "![The transfer curve: black below Shadows, white above Highlights, Midtones sent to 0.5](transfer-curve.svg)";

/** The shadows clipping point (low) of a histogram stretch. */
export const SHADOWS_TEXT: readonly string[] = [
  "The black point: every value at or below it becomes 0, and the range above it is spread out to fill the scale.",
  "Keep it at or just below the foot of the histogram, where the sky's data starts. Anything left of it is clipped for good: a sky that turns jet black and noiseless means it went too far, and faint signal went with it.",
];

/** The midtones balance (mid) of a histogram stretch. */
export const MIDTONES_TEXT: readonly string[] = [
  "The midtones balance: the input level (within the range left between the black and white points) that is sent to 0.5. Below 0.5 brightens, above darkens, 0.5 changes nothing. Moving it alone clips no pixel.",
  "Linear deep-sky data needs a very small value (often well under 0.01) to bring the sky up: better computed than guessed.",
];

/** The highlights clipping point (high) of a histogram stretch. */
export const HIGHLIGHTS_TEXT: readonly string[] = [
  "The white point: every value at or above it becomes 1.",
  "Leave it at 1 for astronomical images: star cores and bright nebula live at the top, and whatever is cut off there is saturated and lost.",
];

/** What an automatic stretch takes for the sky, and when that is wrong. */
export const MEDIAN_IS_SKY =
  "! The median of the image is taken as the sky. On a frame filled by a bright nebula or galaxy the median is the subject, and the real sky comes out darker than the target.";

/** The intensity (Siril's B) of a generalised hyperbolic stretch; `range` says what the step takes. */
export function localIntensity(range: string): FieldHelp {
  return {
    title: "Intensity near the symmetry point (B)",
    text: [
      `How narrowly the stretch is concentrated round the symmetry point, ${range}.`,
      "- **High** (around 10 for a first stretch of linear data): most of the added contrast lands on a small band of levels next to the symmetry point, the peak of the histogram is spread wide, and bright stars grow little.",
      "- **Low**: the contrast is shared out over many levels; the whole histogram slides brighter without spreading much. Suits later, gentler stretches of an image that is no longer linear.",
      "Each stretch after the first usually wants less of it than the one before.",
    ],
  };
}

/** Where the shadows are kept linear (Siril's LP) by a hyperbolic stretch. */
export const SHADOW_PROTECTION: FieldHelp = {
  title: "Shadows kept linear up to (LP)",
  text: [
    "Under this level the curve turns into a straight line, so the darkest tones are scaled and not bent: they keep the contrast a stretch would otherwise squeeze out of them. It stays at or below the symmetry point.",
    "0 leaves the whole curve bent, which a first stretch wants. Move it up towards the symmetry point when a later stretch leaves the background murky or blotchy: the result brightens and the background keeps its grain.",
  ],
};

/** Where the highlights are kept linear (Siril's HP) by a hyperbolic stretch. */
export const HIGHLIGHT_PROTECTION: FieldHelp = {
  title: "Highlights kept linear from (HP)",
  text: [
    "Over this level the curve turns into a straight line, so the brightest tones are scaled and not bent: star cores and bright nebula keep their detail. It stays at or above the symmetry point.",
    "1 leaves the whole curve bent. Bring it down when stars swell or bright cores burn out; the result is somewhat darker overall.",
  ],
};

/** Siril's -clipmode=: what a stretch of the luminance does with a channel that ends above 1. `more` is said after the first paragraph. */
export function aboveWhite(more: readonly string[] = []): FieldHelp {
  return {
    title: "Above white (clip mode)",
    text: [
      "Stretching a luminance multiplies all of a pixel's stretched channels by the same factor, to keep its colour, and that can push one of them past 1. This is what Siril does about it.",
      ...more,
    ],
    options: {
      clip: "Any channel past 1 is set to 1. Bright star cores lose their colour or go white.",
      rescale:
        "The pixel's channels are divided by the largest of them: its colour survives, but it ends up dimmer than the curve meant. Bright stars can get dark fringes.",
      rgbblend:
        "The pixel is mixed with the result of stretching each channel on its own, keeping as much of the colour-true result as stays under 1. Siril's default: nothing is cut, and the brightest stars turn white gradually.",
      globalrescale:
        "Every pixel is divided by the largest value in the whole result: colour is kept everywhere, at the price of the whole image getting darker because of its brightest star.",
    },
  };
}
