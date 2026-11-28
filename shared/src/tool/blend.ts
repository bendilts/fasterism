// What the "Blend images" step (custom.ts, BLEND) does, as an expression of Siril's PixelMath language
// (sirilpm.ts): what the editor's live picture of the step works out in the browser (sirilpm-evaluate.ts), the
// image on A named I1 and the others I2 … by their slots.
// The worker does the same arithmetic on the whole images (server/worker/ops_tools.py, `blend`), and the two
// must stay the same.

/**
 * The images a blend takes, by letter: the input of each is `in_<letter>`, its weight the setting `w<letter>`,
 * and its name in what is said of the step the capital. A and B are needed; the others count where connected.
 */
export const BLEND_SLOTS = ["a", "b", "c", "d", "e", "f", "g", "h"];

/** The settings of a Blend images step that decide what it gives. */
export interface BlendSettings {
  /** What the image on each input is multiplied by, in the order of `BLEND_SLOTS`. */
  readonly weights: readonly number[];
  /** A weighted sum is divided by the sum of the weights. */
  readonly normalize: boolean;
  readonly mode: "sum" | "screen";
}

const weight = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : Number(value ?? 1));

/** The settings from a step's `params`: what is missing is the tool's default. */
export function blendSettingsOf(params: Readonly<Record<string, unknown>>): BlendSettings {
  return {
    weights: BLEND_SLOTS.map((slot) => weight(params[`w${slot}`])),
    normalize: params["normalize"] !== false,
    mode: params["mode"] === "screen" ? "screen" : "sum",
  };
}

/**
 * The expression of a blend of the images called `names` in it, in the order of `BLEND_SLOTS`: A and B, and each
 * of the others where one is connected (undefined where none is: its weight counts for nothing then). A weighted
 * sum, divided by the sum of the weights if that is asked for and is not 0; or, screened, 1 − the product of the
 * weighted images' complements (the weights scale each, nothing is divided).
 */
export function blendExpression(settings: BlendSettings, names: readonly (string | undefined)[]): string {
  const weights: number[] = [];
  const terms: string[] = [];
  for (let slot = 0; slot < names.length; slot++) {
    const name = names[slot];
    if (name === undefined) continue;
    const value = settings.weights[slot] ?? 1;
    weights.push(value);
    terms.push(`${value}*${name}`);
  }
  if (settings.mode === "screen") return `~(${terms.map((term) => `~(${term})`).join("*")})`;
  const sum = weights.reduce((total, value) => total + value, 0);
  return settings.normalize && sum !== 0 ? `(${terms.join(" + ")})/${sum}` : terms.join(" + ");
}
