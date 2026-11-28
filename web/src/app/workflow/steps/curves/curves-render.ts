// What the Curves step does to the pixels, for its live picture (../sketch/kernels.ts): its curve, as Siril's pm
// works out the expression the step is run as (shared/src/tool/curves.ts, `curveTransfer`), on each channel that
// is switched on; the others as they are. curves.spec.ts holds it to what Siril gave (curves.siril.ts).
import { curvedChannels, type CurvesSettings } from '@fasterism/shared/tool/curves';

/** The image's channels through the curve `curve` into `out`, as many channels of the same length. */
export function renderCurves(
  image: readonly Float32Array[],
  settings: CurvesSettings,
  curve: (x: number) => number,
  out: readonly Float32Array[],
): void {
  const curved = curvedChannels(settings, image.length);
  out.forEach((channel, c) => {
    const source = image[c] ?? image[0];
    if (!source) return;
    if (!curved[c]) {
      channel.set(source);
      return;
    }
    for (let i = 0; i < channel.length; i++) channel[i] = curve(source[i] ?? 0);
  });
}
