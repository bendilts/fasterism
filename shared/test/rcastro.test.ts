// RC Astro's tools as its command line tool takes them (tool/rcastro.ts): the product a step of each runs, and
// the arguments its settings become.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BLURX, NOISEX, STARX } from "../src/tool/custom.ts";
import { defaultParams } from "../src/tool/definition.ts";
import type { FieldDefinition } from "../src/tool/field.ts";
import { INVERT_MASK } from "../src/tool/mask.ts";
import { RC_ASTRO_PRODUCTS, rcAstroArguments } from "../src/tool/rcastro.ts";
import { findTool } from "../src/tool/registry.ts";

const blur = (changes: Record<string, unknown> = {}): string[] => rcAstroArguments(BLURX.id, { ...defaultParams(BLURX), ...changes });
const noise = (changes: Record<string, unknown> = {}): string[] => rcAstroArguments(NOISEX.id, { ...defaultParams(NOISEX), ...changes });
const stars = (changes: Record<string, unknown> = {}, made = false): string[] =>
  rcAstroArguments(STARX.id, { ...defaultParams(STARX), ...changes }, made);

test("each of the three tools runs its product of the command line tool, and no other tool does", () => {
  assert.deepEqual(RC_ASTRO_PRODUCTS, {
    tool_app_blurxterminator: "bxt",
    tool_app_noisexterminator: "nxt",
    tool_app_starxterminator: "sxt",
  });
  assert.deepEqual(Object.keys(RC_ASTRO_PRODUCTS), [BLURX.id, NOISEX.id, STARX.id]);
  for (const id of Object.keys(RC_ASTRO_PRODUCTS)) assert.ok(findTool(id), id);
  assert.throws(() => rcAstroArguments("tool_siril_denoise", {}), /tool_siril_denoise is not one of RC Astro's tools/);
  assert.throws(() => rcAstroArguments("tool_app_reducestars", {}), /is not one of RC Astro's tools/);
  assert.throws(() => rcAstroArguments("", {}), /is not one of RC Astro's tools/);
});

test("BlurXTerminator at its defaults: the stars and the rest sharpened by half, the PSF found by itself", () => {
  assert.deepEqual(blur(), ["--ss", "0.50", "--ash", "0.00", "--ansp", "--sn", "0.50", "--overlap", "0.20"]);
  // settings that are not there count at the tool's defaults
  assert.deepEqual(rcAstroArguments(BLURX.id, {}), blur());
  // and so does what is no number or no switch
  assert.deepEqual(rcAstroArguments(BLURX.id, { sharpen_stars: "0.7", correct_only: "yes", overlap: null, device: 3 }), blur());
});

test("BlurXTerminator with typical settings: the amounts to two decimals, a PSF diameter given in place of the automatic one", () => {
  assert.deepEqual(blur({ sharpen_stars: 0.25, adjust_star_halos: -0.1, sharpen_nonstellar: 0.9 }), [
    "--ss",
    "0.25",
    "--ash",
    "-0.10",
    "--ansp",
    "--sn",
    "0.90",
    "--overlap",
    "0.20",
  ]);
  assert.deepEqual(blur({ auto_nonstellar_psf: false, nonstellar_diameter: 2.5 }), [
    "--ss",
    "0.50",
    "--ash",
    "0.00",
    "--no-ansp",
    "--nsd",
    "2.5",
    "--sn",
    "0.50",
    "--overlap",
    "0.20",
  ]);
  // the diameter says nothing while the PSF is automatic
  assert.deepEqual(blur({ nonstellar_diameter: 2.5 }), blur());
});

test("BlurXTerminator correcting only says that and nothing of the sharpening; lunar and planetary images have no stars to sharpen", () => {
  assert.deepEqual(blur({ correct_only: true }), ["--correct-only", "--overlap", "0.20"]);
  assert.deepEqual(blur({ correct_only: true, sharpen_stars: 0.1, lunar_planetary: true, auto_nonstellar_psf: false }), [
    "--correct-only",
    "--overlap",
    "0.20",
  ]);
  // lunar/planetary: no star sharpening, no halos, and a PSF that is always given
  assert.deepEqual(
    blur({ lunar_planetary: true, sharpen_stars: 0.6, adjust_star_halos: 0.2, nonstellar_diameter: 4, sharpen_nonstellar: 0.8 }),
    ["--ss", "0.00", "--ash", "0.00", "--no-ansp", "--nsd", "4.0", "--sn", "0.80", "--lp", "--overlap", "0.20"],
  );
});

test("NoiseXTerminator at its defaults is one strength and two iterations", () => {
  assert.deepEqual(noise(), ["--dn", "0.90", "--it", "2", "--overlap", "0.20"]);
  assert.deepEqual(rcAstroArguments(NOISEX.id, {}), noise());
  assert.deepEqual(noise({ denoise: 0.65, iterations: 3 }), ["--dn", "0.65", "--it", "3", "--overlap", "0.20"]);
  // (a whole number, whatever it is given)
  assert.deepEqual(noise({ iterations: 2.6 }).slice(2, 4), ["--it", "3"]);
});

test("NoiseXTerminator separating intensity from colour, high frequencies from low, or both, has a strength for each part", () => {
  const strengths = {
    denoise: 0.11,
    denoise_intensity: 0.8,
    denoise_color: 0.6,
    denoise_high_freq: 0.7,
    denoise_low_freq: 0.4,
    denoise_intensity_high_freq: 0.91,
    denoise_intensity_low_freq: 0.92,
    denoise_color_high_freq: 0.93,
    denoise_color_low_freq: 0.94,
    frequency_scale: 7.5,
  };
  const rest = ["--it", "2", "--overlap", "0.20"];
  assert.deepEqual(noise(strengths), ["--dn", "0.11", ...rest]);
  assert.deepEqual(noise({ ...strengths, enable_color_separation: true }), ["--di", "0.80", "--dc", "0.60", ...rest]);
  // the scale between high and low is said only while they are separated
  assert.deepEqual(noise({ ...strengths, enable_frequency_separation: true }), ["--dhf", "0.70", "--dlf", "0.40", "--fs", "7.5", ...rest]);
  assert.deepEqual(noise({ ...strengths, enable_color_separation: true, enable_frequency_separation: true }), [
    "--dihf",
    "0.91",
    "--dilf",
    "0.92",
    "--dchf",
    "0.93",
    "--dclf",
    "0.94",
    "--fs",
    "7.5",
    ...rest,
  ]);
});

test("StarXTerminator writes its stars only while a line leaves them, and unscreens only stars it writes", () => {
  assert.deepEqual(stars(), ["--overlap", "0.20"]);
  assert.deepEqual(rcAstroArguments(STARX.id, {}), stars());
  assert.deepEqual(stars({}, true), ["--stars", "--overlap", "0.20"]);
  assert.deepEqual(stars({ unscreen: true }, true), ["--stars", "--unscreen", "--overlap", "0.20"]);
  assert.deepEqual(stars({ unscreen: true }), ["--overlap", "0.20"]);
  // the stars are a matter of this tool alone
  assert.deepEqual(rcAstroArguments(BLURX.id, defaultParams(BLURX), true), blur());
  assert.deepEqual(rcAstroArguments(NOISEX.id, defaultParams(NOISEX), true), noise());
});

test("every product takes the overlap of its tiles, and what it computes on unless that is left to it", () => {
  for (const [id, base] of [
    [BLURX.id, defaultParams(BLURX)],
    [NOISEX.id, defaultParams(NOISEX)],
    [STARX.id, defaultParams(STARX)],
  ] as const) {
    assert.deepEqual(rcAstroArguments(id, { ...base, overlap: 0.35 }).slice(-2), ["--overlap", "0.35"], id);
    assert.deepEqual(rcAstroArguments(id, { ...base, device: "gpu" }).slice(-4), ["--overlap", "0.20", "--device", "gpu"], id);
    assert.deepEqual(rcAstroArguments(id, { ...base, device: "cpu" }).slice(-2), ["--device", "cpu"], id);
    assert.ok(!rcAstroArguments(id, { ...base, device: "auto" }).includes("--device"), id);
    // every argument is a text of its own, with no space in it: nothing here is split by a shell
    for (const argument of rcAstroArguments(id, { ...base, device: "gpu" }, true)) assert.match(argument, /^\S+$/, id);
  }
  // the mask of a step is the engine's business: the tool is never told of it
  assert.deepEqual(blur({ [INVERT_MASK]: true }), blur());
  assert.deepEqual(noise({ [INVERT_MASK]: true }), noise());
});

/** Another value a setting can hold than the one it has. */
function another(field: FieldDefinition, value: unknown): unknown {
  if (field.type === "boolean") return value !== true;
  if (field.type === "enum") return field.options.find((option) => option.value !== value)?.value;
  if (field.type === "number") {
    const step = field.integer ? 1 : 0.11;
    const up = Number(value) + step;
    return field.max !== undefined && up > field.max ? Number(value) - step : up;
  }
  throw new Error(`a ${field.type} setting`);
}

test("every setting of the three tools but Invert mask is said to the command line tool, in some mode of it", () => {
  const modes: Readonly<Record<string, readonly Record<string, unknown>[]>> = {
    [BLURX.id]: [{}, { auto_nonstellar_psf: false }],
    [NOISEX.id]: [
      {},
      { enable_color_separation: true },
      { enable_frequency_separation: true },
      { enable_color_separation: true, enable_frequency_separation: true },
    ],
    [STARX.id]: [{}],
  };
  for (const tool of [BLURX, NOISEX, STARX]) {
    const fields: Readonly<Record<string, FieldDefinition>> = tool.fields;
    for (const [id, field] of Object.entries(fields)) {
      if (id === INVERT_MASK) continue;
      const heard = (modes[tool.id] ?? []).some((mode) => {
        const params: Record<string, unknown> = { ...defaultParams(tool), ...mode };
        const changed = { ...params, [id]: another(field, params[id]) };
        return rcAstroArguments(tool.id, changed, true).join(" ") !== rcAstroArguments(tool.id, params, true).join(" ");
      });
      assert.ok(heard, `${tool.id}: ${id} changes nothing of the arguments`);
    }
  }
});
