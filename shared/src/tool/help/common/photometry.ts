// Help shared by the steps that match the stars of an image with a catalogue (Plate solve, Photometric and
// Spectrophotometric colour calibration).
import type { FieldHelp } from "../help.ts";

/** The limit magnitude of the catalogue stars; `more` says what fainter stars do for this step. */
export function limitMagnitude(more: string): FieldHelp {
  return {
    title: "Limit magnitude",
    text: [
      "How faint the catalogue stars may be that the step works with. Empty, Siril works it out from the field of view. `+1` or `-1.5` shifts what it works out by that much; a plain number such as `14` sets it.",
      more,
      "! Anything else (a word, two numbers) fails the step, which says what it takes.",
    ],
  };
}

/** What every step that needs a plate solution says of it. */
export const NEEDS_SOLUTION =
  "! The image must carry an astrometric solution: put a Plate solve step before this one. The stars are matched with the catalogue by where the solution says they are.";

/** The two limits of the background reference of a colour calibration. */
export const BACKGROUND_TOLERANCE: Readonly<Record<"backgroundToleranceLow" | "backgroundToleranceHigh", FieldHelp>> = {
  backgroundToleranceLow: {
    title: "Background reference: sigma below the sky",
    text: [
      "The calibration also makes the sky neutral, and for that it needs to know which pixels are sky. A pixel counts while it is no further below the median of the image than this many sigma.",
      "The default 2.8 is Siril's. There is seldom a reason to change it: what lies far below the sky is black borders and dead pixels.",
    ],
  },
  backgroundToleranceHigh: {
    title: "Background reference: sigma above the sky",
    text: [
      "A pixel counts as sky while it is no further above the median of the image than this many sigma: what is brighter is taken for stars or the subject, and left out of the reference.",
      "The default 2 is Siril's. Lower it on a frame full of faint nebulosity, so that less of it passes for sky; the sky left over must still be enough to measure.",
    ],
  },
};
