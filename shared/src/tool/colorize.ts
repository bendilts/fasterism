// The app's Colourize (custom.ts): a greyscale image given one colour, its brightness kept. Nothing here runs
// anything; the worker does the same arithmetic on the file (server/worker/ops_colorize.py, held to this by
// server/test/pyworker.test.ts), and the editor draws the step's live picture with this.
//
// Of a pixel whose brightness is m (its one channel; of a colour image, its luminance, so that a colour image
// is coloured again by its brightness):
//
//   the tint    t = (1 − s) · (1, 1, 1) + s · c, where c is the colour of hue h at full saturation and value
//               (HSV), divided by its own luminance, so that the luminance of t is 1;
//   the pixel   m · t, whose luminance is m: the image looks as bright as it did, everywhere, in the colour;
//   past white  where a channel of m · t is above 1, the pixel is moved towards grey m · (1, 1, 1), which has
//               the same luminance, until its largest channel is 1: the brightest parts fade to white, as a
//               bright emission core does, rather than being cut off in one channel.
//
// Luminance is of the Rec. 709 primaries (0.2126 R + 0.7152 G + 0.0722 B), the same weights as the colour
// models of the stretches. A saturation of 0 leaves the image grey (three equal channels).

/** Luminance weights of R, G and B. */
export const LUMINANCE: readonly [number, number, number] = [0.2126, 0.7152, 0.0722];

/** The settings of a Colourize step. */
export interface ColorizeSettings {
  /** The hue, in degrees: 0 red, 120 green, 240 blue. */
  readonly hue: number;
  /** How far from grey the colour is: 0 grey, 1 the hue at full saturation. */
  readonly saturation: number;
}

export const DEFAULT_COLORIZE: ColorizeSettings = { hue: 210, saturation: 0.5 };

const number = (value: unknown, fallback: number): number => (typeof value === "number" && Number.isFinite(value) ? value : fallback);

/** The settings of a step, from its params (what is missing or not a number at its default). */
export function colorizeSettingsOf(params: Readonly<Record<string, unknown>>): ColorizeSettings {
  const hue = ((number(params["hue"], DEFAULT_COLORIZE.hue) % 360) + 360) % 360;
  const saturation = Math.min(1, Math.max(0, number(params["saturation"], DEFAULT_COLORIZE.saturation)));
  return { hue, saturation };
}

/** The colour of a hue at full saturation and value (HSV), each channel from 0 to 1. */
export function hueColour(hue: number): [number, number, number] {
  const h = (((hue % 360) + 360) % 360) / 60;
  const x = 1 - Math.abs((h % 2) - 1);
  if (h < 1) return [1, x, 0];
  if (h < 2) return [x, 1, 0];
  if (h < 3) return [0, 1, x];
  if (h < 4) return [0, x, 1];
  if (h < 5) return [x, 0, 1];
  return [1, 0, x];
}

/** The tint of these settings: the colour a pixel of brightness 1 would have before it fades to white. */
export function tintOf(settings: ColorizeSettings): [number, number, number] {
  const colour = hueColour(settings.hue);
  const s = settings.saturation;
  const mixed = colour.map((c) => 1 - s + s * c);
  const luminance = mixed.reduce((sum, c, i) => sum + c * (LUMINANCE[i] ?? 0), 0);
  return [(mixed[0] ?? 0) / luminance, (mixed[1] ?? 0) / luminance, (mixed[2] ?? 0) / luminance];
}

/** The brightness of a pixel of an image: its one channel, or the luminance of its three. */
export function brightnessAt(channels: readonly Float32Array[], at: number): number {
  const [r, g, b] = channels;
  if (!g || !b) return r?.[at] ?? 0;
  return LUMINANCE[0] * (r?.[at] ?? 0) + LUMINANCE[1] * (g[at] ?? 0) + LUMINANCE[2] * (b[at] ?? 0);
}

/** One pixel coloured: of brightness `m`, with the tint `tint` (tintOf), into `out` (three numbers). */
export function colorizePixel(m: number, tint: readonly [number, number, number], out: [number, number, number]): void {
  if (!(m > 0)) {
    out[0] = out[1] = out[2] = Math.max(0, Number.isNaN(m) ? 0 : m);
    return;
  }
  if (m >= 1) {
    out[0] = out[1] = out[2] = 1;
    return;
  }
  const r = m * tint[0];
  const g = m * tint[1];
  const b = m * tint[2];
  const most = Math.max(r, g, b);
  // (towards grey of the same luminance until the largest channel is white)
  const k = most > 1 ? (1 - m) / (most - m) : 1;
  out[0] = m + k * (r - m);
  out[1] = m + k * (g - m);
  out[2] = m + k * (b - m);
}

/** An image coloured: `channels` (one, or three) into `out` (three channels of the same length). */
export function colorizeImage(channels: readonly Float32Array[], settings: ColorizeSettings, out: readonly Float32Array[]): void {
  const tint = tintOf(settings);
  const pixel: [number, number, number] = [0, 0, 0];
  const length = channels[0]?.length ?? 0;
  const [r, g, b] = out;
  if (!r || !g || !b) throw new Error("a coloured image has three channels");
  for (let i = 0; i < length; i++) {
    colorizePixel(brightnessAt(channels, i), tint, pixel);
    r[i] = pixel[0];
    g[i] = pixel[1];
    b[i] = pixel[2];
  }
}
