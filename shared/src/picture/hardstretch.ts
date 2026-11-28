// A hard stretch: the screen stretch made steeper, for looking at what is left of a gradient. The automatic
// screen stretch puts the background of a linear image at a quarter of the way up, with the shadows clipped 2.8
// standard deviations below it (./stretch.ts SCREEN_STRETCH): right for looking at the image, too gentle to
// show a residual gradient of a few per cent of the sky. Gradient removal is judged the way people judge it by
// eye: under a stretch that clips the shadows close to the background and lifts it to the middle, so that a
// slope of a fraction of the noise shows as a change of brightness across the frame.
//
// `hardness` goes from 0, the screen stretch itself, to 1, HARDEST; the two numbers move together between
// them, in a straight line.
import { autoStretch, SCREEN_STRETCH } from "./stretch.ts";
import type { ChannelStatistics, Stretch } from "./values.ts";

/** The stretch at hardness 1: the shadows clipped one standard deviation below the background, which goes to the middle. */
export const HARDEST = { shadowsClip: -1, targetBackground: 0.5 } as const;

/** The two numbers of an automatic stretch at a hardness between 0 (the screen stretch) and 1 (HARDEST); outside that, clipped to it. */
export function hardness(value: number): { readonly shadowsClip: number; readonly targetBackground: number } {
  const h = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  return {
    shadowsClip: SCREEN_STRETCH.shadowsClip + (HARDEST.shadowsClip - SCREEN_STRETCH.shadowsClip) * h,
    targetBackground: SCREEN_STRETCH.targetBackground + (HARDEST.targetBackground - SCREEN_STRETCH.targetBackground) * h,
  };
}

/** The automatic stretch of an image with these statistics at this hardness (the channels linked); null where there is nothing to stretch. */
export function hardStretch(channels: readonly Pick<ChannelStatistics, "median" | "mad">[], value: number): Stretch | null {
  return autoStretch(channels, hardness(value));
}
