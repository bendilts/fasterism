// RC Astro's tools (custom.ts: BlurXTerminator, NoiseXTerminator, StarXTerminator) as its command line tool
// takes them: the product a step of each runs, and the arguments its settings become. The tool describes its
// own parameters (`rc-astro bxt --json`), and the settings here are named after what it calls them in full.

/** The product of the command line tool each of the app's tools runs. */
export const RC_ASTRO_PRODUCTS: Readonly<Record<string, "bxt" | "nxt" | "sxt">> = {
  tool_app_blurxterminator: "bxt",
  tool_app_noisexterminator: "nxt",
  tool_app_starxterminator: "sxt",
};

const number = (value: unknown, fallback: number): number => (typeof value === "number" && Number.isFinite(value) ? value : fallback);
const flag = (value: unknown, fallback: boolean): boolean => (typeof value === "boolean" ? value : fallback);
const text = (value: number, decimals = 2): string => value.toFixed(decimals);

/** What every product takes: the overlap of its tiles and what it computes on. */
function common(params: Readonly<Record<string, unknown>>): string[] {
  const device = typeof params["device"] === "string" ? params["device"] : "auto";
  return ["--overlap", text(number(params["overlap"], 0.2)), ...(device === "auto" ? [] : ["--device", device])];
}

/**
 * The arguments of a step of one of RC Astro's tools, after the product and the files. `stars`: StarXTerminator
 * is to write its star image too (a line leaves the step's Stars output).
 */
export function rcAstroArguments(toolId: string, params: Readonly<Record<string, unknown>>, stars = false): string[] {
  const product = RC_ASTRO_PRODUCTS[toolId];
  if (product === "bxt") {
    if (flag(params["correct_only"], false)) return ["--correct-only", ...common(params)];
    const lunar = flag(params["lunar_planetary"], false);
    const automatic = flag(params["auto_nonstellar_psf"], true) && !lunar;
    return [
      "--ss",
      text(lunar ? 0 : number(params["sharpen_stars"], 0.5)),
      "--ash",
      text(lunar ? 0 : number(params["adjust_star_halos"], 0)),
      ...(automatic ? ["--ansp"] : ["--no-ansp", "--nsd", text(number(params["nonstellar_diameter"], 0), 1)]),
      "--sn",
      text(number(params["sharpen_nonstellar"], 0.5)),
      ...(lunar ? ["--lp"] : []),
      ...common(params),
    ];
  }
  if (product === "nxt") {
    const colour = flag(params["enable_color_separation"], false);
    const frequency = flag(params["enable_frequency_separation"], false);
    const strength = (name: string): string => text(number(params[name], 0.9));
    const amounts =
      colour && frequency
        ? [
            "--dihf",
            strength("denoise_intensity_high_freq"),
            "--dilf",
            strength("denoise_intensity_low_freq"),
            "--dchf",
            strength("denoise_color_high_freq"),
            "--dclf",
            strength("denoise_color_low_freq"),
          ]
        : colour
          ? ["--di", strength("denoise_intensity"), "--dc", strength("denoise_color")]
          : frequency
            ? ["--dhf", strength("denoise_high_freq"), "--dlf", strength("denoise_low_freq")]
            : ["--dn", strength("denoise")];
    return [
      ...amounts,
      ...(frequency ? ["--fs", text(number(params["frequency_scale"], 5), 1)] : []),
      "--it",
      String(Math.round(number(params["iterations"], 2))),
      ...common(params),
    ];
  }
  if (product === "sxt")
    return [...(stars ? ["--stars", ...(flag(params["unscreen"], false) ? ["--unscreen"] : [])] : []), ...common(params)];
  throw new Error(`${toolId} is not one of RC Astro's tools`);
}

/**
 * The arguments of StarXTerminator where Reduce stars has it separate the stars: the starless image alone (the
 * step works the stars out of the two itself), at the tool's own overlap and device.
 */
export function starXSeparationArguments(): string[] {
  return common({});
}
