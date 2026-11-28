// Help shared by the steps that put channels together (Channel combination, LRGB combination) and by those
// that take a colour camera's raw frame apart.
import type { FieldHelp } from "../help.ts";

/** The weight of one image of a combination. */
export function channelWeight(channel: string, port: string): FieldHelp {
  return {
    title: `Weight ${channel}`,
    text: [
      `What the image on ${port} is multiplied by before it is combined. The app does this to a copy of the image first; above 1 the copy is cut off at white.`,
      "Leave it at 1 for data that is colour calibrated afterwards: the calibration sets the balance anyway. Use it to balance a narrowband palette by hand, for instance to pull a strong Hα channel down.",
      "! Above 1 the brightest parts of that image (star cores) clip to white.",
    ],
  };
}

/** What a CFA image is, for the steps that need one. */
export const CFA_IMAGE =
  "A CFA image is a colour camera's frame before it is debayered: one channel, each pixel behind the red, green or blue filter of the sensor's pattern. Give the step calibrated frames that were *not* debayered (Calibrate with Debayer off).";

/** Where Siril takes the pattern from. */
export const BAYER_PATTERN_FROM_HEADER =
  "Siril reads the pattern (RGGB and the like) from the frame's header, or else from its own settings: a frame whose capture program wrote none, or a wrong one, gives the wrong pixels. Sensors that have no Bayer pattern (Fujifilm X-Trans) are not handled.";
