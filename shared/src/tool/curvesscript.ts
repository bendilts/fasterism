// The lines Siril is given for a Curves step (custom.ts, CURVES; curves.ts): its curve as a Pixel math
// expression, run as a Pixel math step with those settings would be (sirilscript.ts, the `pm` builder): one
// `pm` where every channel is curved, or the image split into its channels, a `pm` for each (the channels that
// are not curved as they are) and `rgbcomp` to put them together. A curve that changes nothing has no lines:
// the image is loaded and saved as it is.
import { curvesPm, curvesSettingsOf } from "./curves.ts";
import { PM } from "./siril.ts";
import { sirilScript, withStars, type ScriptContext, type SirilScript } from "./sirilscript.ts";
import { CURVES } from "./custom.ts";

export function curvesScript(params: Readonly<Record<string, unknown>>, context: ScriptContext): SirilScript {
  const pm = curvesPm(curvesSettingsOf(params), context.image?.channels ?? 3);
  // (the image is I1 of the expression, whatever else arrives: a mask is the worker's business, and so are the
  // stars, which the worker gives the same lines: stretchstars.ts)
  const script =
    pm === undefined
      ? { lines: [] }
      : sirilScript(PM, pm, { connected: new Set(["in_image"]), ...(context.image === undefined ? {} : { image: context.image }) });
  return withStars(CURVES.id, script, params, context);
}
