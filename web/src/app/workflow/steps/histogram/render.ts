// What a Histogram transformation step does to the image, done to its real values: what its live picture is
// drawn from. The arithmetic is shared/src/tool/mtf.ts, which is what Siril's mtf was found to give (to a step
// of a 32-bit float, on known pixels: Siril 1.4.4), so the picture is the stretch as the step makes it, without
// a mask.
import { channelTransfer, type MtfSettings } from '@fasterism/shared/tool/mtf';

/**
 * The channels of an image (1 for grey, 3 for red, green and blue) as the step leaves them, written into `into`
 * (as many arrays of the same length: they are filled anew for every drawing, so that a drag makes no new ones)
 * and returned. The channels not chosen are copied as they are.
 */
export function renderMtf(
  channels: readonly Float32Array[],
  settings: MtfSettings,
  into: readonly Float32Array[],
): readonly Float32Array[] {
  channels.forEach((channel, index) => {
    const out = into[index];
    if (out?.length !== channel.length) throw new Error('nowhere to write a channel of this size');
    const f = channelTransfer(settings, index, channels.length);
    for (let i = 0; i < channel.length; i++) out[i] = f(channel[i] ?? 0);
  });
  return into.slice(0, channels.length);
}
