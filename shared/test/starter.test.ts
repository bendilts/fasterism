import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultFilters } from "../src/filters.ts";
import {
  defaultChoices,
  hueOfWavelength,
  isStarterPlan,
  palettesFor,
  planOutline,
  starterPlan,
  type FrameScan,
  type StarterChoices,
} from "../src/workflow/starter.ts";

// the default filters: L R G B (broadband), S H O (narrowband, by those names)
const filters = defaultFilters();

/** A folder of lights of these filters (frames each), with flats of every one of them in one folder. */
function scan(lights: Record<string, number>, more: Partial<FrameScan> = {}): FrameScan {
  return {
    folder: "M42/2026-01-15/lights",
    files: 100,
    read: 100,
    colourLights: 0,
    lights: Object.entries(lights).map(([filter, frames]) => ({
      filter,
      frames,
      exposures: [{ seconds: 120, frames }],
      unmatchedDarks: [],
    })),
    flats: [{ folder: "M42/2026-01-15/flats", filters: Object.keys(lights), frames: 30, date: "2026-01-16", inside: false, angle: null }],
    library: { darks: "calibration/darks", darkFrames: 30, biases: "calibration/biases", biasFrames: 30 },
    pointing: { ra: 83.8, dec: -5.4 },
    date: "2026-01-16",
    angle: null,
    warnings: [],
    tools: { starnet: true, rcAstro: true },
    ...more,
  };
}

const planOf = (found: FrameScan, changes: Partial<StarterChoices> = {}) => {
  const result = starterPlan(found, { ...defaultChoices(found, filters), ...changes }, filters);
  assert.deepEqual(result.problems, []);
  assert.ok(result.plan);
  assert.ok(isStarterPlan(result.plan), isStarterPlan.getErrors(result.plan, "plan").join("; "));
  return { plan: result.plan, notes: result.notes };
};

test("three narrowband lines make SHO, matched to Hα, which the others are registered onto; HOO is offered too", () => {
  const { plan } = planOf(scan({ S: 30, H: 40, O: 35 }));
  assert.equal(plan.colour, "palette");
  assert.deepEqual(plan.palette, { name: "SHO", r: "S", g: "H", b: "O" });
  assert.equal(plan.matchTo, "H");
  assert.deepEqual(
    plan.channels.map(({ filter, role, label }) => [filter, role, label]),
    [
      ["H", "line", "Hα"],
      ["O", "line", "OIII"],
      ["S", "line", "SII"],
    ],
  );
  assert.equal(plan.removeGreen, true);
  assert.equal(plan.starsApart, true);
  assert.equal(plan.hue, null);
  assert.deepEqual(
    palettesFor(["S", "H", "O"], filters).map(({ name, description }) => [name, description]),
    [
      ["SHO", "SII red, Hα green, OIII blue"],
      ["HOO", "Hα red, OIII green and blue"],
    ],
  );
  // HOO leaves SII out, and says so; no green to take out of a palette whose green and blue are one line
  const hoo = planOf(scan({ S: 30, H: 40, O: 35 }), { palette: "HOO" });
  assert.deepEqual(hoo.plan.palette, { name: "HOO", r: "H", g: "O", b: "O" });
  assert.deepEqual(
    hoo.plan.channels.map(({ filter }) => filter),
    ["H", "O"],
  );
  assert.equal(hoo.plan.removeGreen, false);
  assert.ok(hoo.notes.some((note) => note.includes("SII is not in the HOO palette")));
});

test("two lines put Hα on red and the other on green and blue", () => {
  assert.deepEqual(planOf(scan({ H: 40, O: 35 })).plan.palette, { name: "HOO", r: "H", g: "O", b: "O" });
  assert.deepEqual(planOf(scan({ H: 40, S: 35 })).plan.palette, { name: "HSS", r: "H", g: "S", b: "S" });
  // without Hα, the longer wavelength is red
  assert.deepEqual(planOf(scan({ O: 40, S: 35 })).plan.palette, { name: "SOO", r: "S", g: "O", b: "O" });
});

test("broadband R, G and B are colour, registered onto L; L is laid over it and Hα goes into red", () => {
  const { plan } = planOf(scan({ H: 70, R: 10, G: 10, B: 10, L: 9 }));
  assert.equal(plan.colour, "rgb");
  assert.deepEqual(
    plan.channels.map(({ filter, role }) => [filter, role]),
    [
      ["L", "luminance"],
      ["H", "redFromHa"],
      ["R", "red"],
      ["G", "green"],
      ["B", "blue"],
    ],
  );
  // broadband stars stay in; no survey block for colour
  assert.equal(plan.starsApart, false);
  assert.equal(planOf(scan({ R: 10, G: 10, B: 10 }), { subject: "fills" }).plan.gradient, "starless");
  // Hα into red takes a starless Hα
  const noStarnet = planOf(scan({ H: 70, R: 10, G: 10, B: 10 }, { tools: { starnet: false, rcAstro: true } }));
  assert.deepEqual(
    noStarnet.plan.channels.map(({ filter }) => filter),
    ["R", "G", "B"],
  );
  assert.ok(noStarnet.notes.some((note) => note.startsWith("Hα is not added into red")));
});

test("with narrowband alone, L is left out unless chosen, and then is the luminance over the palette", () => {
  const found = scan({ H: 60, L: 20, S: 30 });
  assert.deepEqual(defaultChoices(found, filters).channels, ["H", "S"]);
  assert.deepEqual(
    planOf(found).plan.channels.map(({ filter }) => filter),
    ["H", "S"],
  );
  const { plan } = planOf(found, { channels: ["H", "S", "L"] });
  assert.deepEqual(
    plan.channels.map(({ filter, role }) => [filter, role]),
    [
      ["H", "line"],
      ["S", "line"],
      ["L", "luminance"],
    ],
  );
});

test("one line alone is shown in its own colour; one broadband filter alone stays grey", () => {
  const ha = planOf(scan({ H: 60 })).plan;
  assert.equal(ha.colour, "mono");
  assert.equal(ha.hue, 0);
  assert.equal(ha.starsApart, true);
  assert.equal(planOf(scan({ O: 60 })).plan.hue, hueOfWavelength(500.7));
  const l = planOf(scan({ L: 60 })).plan;
  assert.equal(l.hue, null);
  assert.equal(l.starsApart, false);
  // Hα with L, L not chosen: Hα alone, and L said to be unused
  const { plan, notes } = planOf(scan({ H: 60, L: 20 }));
  assert.deepEqual(
    plan.channels.map(({ filter }) => filter),
    ["H"],
  );
  assert.deepEqual(notes, []);
  const both = planOf(scan({ H: 60, L: 20 }), { channels: ["H", "L"] });
  assert.ok(both.notes.some((note) => note.startsWith("L is not used")));
});

test("the gradient: a plane under a dark sky round the subject, the survey where nebulosity fills the frame, else a starless model", () => {
  const found = scan({ H: 40, O: 35 });
  assert.equal(planOf(found, { subject: "surrounded", sky: "dark" }).plan.gradient, "plane");
  assert.equal(planOf(found, { subject: "surrounded", sky: "bright" }).plan.gradient, "starless");
  assert.equal(planOf(found, { subject: "fills" }).plan.gradient, "survey");
  // south of the narrowband survey, or with no pointing in the headers: the starless model, and why
  const south = planOf(scan({ H: 40, O: 35 }, { pointing: { ra: 10, dec: -40 } }), { subject: "fills" });
  assert.equal(south.plan.gradient, "starless");
  assert.ok(south.notes.some((note) => note.includes("south of")));
  assert.equal(planOf(scan({ H: 40, O: 35 }, { pointing: null }), { subject: "fills" }).plan.gradient, "starless");
  // without StarNet: a plane, the stars stretched with the rest
  const bare = planOf(scan({ H: 40, O: 35 }, { tools: { starnet: false, rcAstro: false } }));
  assert.equal(bare.plan.gradient, "plane");
  assert.equal(bare.plan.starsApart, false);
  assert.equal(bare.plan.rcAstro, false);
});

test("what cannot be built is said: a colour camera, filters not in the settings, broadband colour without all three", () => {
  const problems = (found: FrameScan, changes: Partial<StarterChoices> = {}) =>
    starterPlan(found, { ...defaultChoices(found, filters), ...changes }, filters).problems;
  assert.match(problems(scan({ H: 10 }, { colourLights: 10 }))[0] ?? "", /colour camera/);
  assert.match(problems(scan({ H: 10, Ha7nm: 5 }), { channels: ["H", "Ha7nm"] })[0] ?? "", /"Ha7nm": not among your filters/);
  assert.match(problems(scan({ R: 10, G: 10 }))[0] ?? "", /R, G and B/);
  assert.match(problems(scan({ H: 10 }), { channels: [] })[0] ?? "", /at least one filter/);
  assert.match(problems(scan({}))[0] ?? "", /no lights/);
});

test("the flats, darks and exposures that want the user's attention are noted", () => {
  const found = scan(
    { H: 40, O: 35 },
    {
      lights: [
        {
          filter: "H",
          frames: 40,
          exposures: [
            { seconds: 300, frames: 30 },
            { seconds: 60, frames: 10 },
          ],
          unmatchedDarks: [60],
        },
        { filter: "O", frames: 35, exposures: [{ seconds: 300, frames: 35 }], unmatchedDarks: [] },
      ],
      flats: [{ folder: "flats", filters: ["H"], frames: 10, date: null, inside: true, angle: 90 }],
      angle: 0,
    },
  );
  const { plan, notes } = planOf(found);
  assert.deepEqual(
    plan.channels.map(({ filter, flats }) => [filter, flats]),
    [
      ["H", "flats"],
      ["O", ""],
    ],
  );
  assert.deepEqual(notes, [
    "The flats of flats were taken at a camera angle of 90°, the lights at 0°: dust shadows on the sensor may not line up.",
    "No darks of 60 s for Hα in calibration/darks.",
    "Hα has subs of 300 s and 60 s: they are stacked together.",
    "OIII has no flats: its lights are calibrated without.",
  ]);
});

test("the outline says what is built, stage by stage", () => {
  assert.deepEqual(planOutline(planOf(scan({ S: 30, H: 40, O: 35 })).plan), [
    "Calibrate, register and stack Hα, OIII and SII, all onto Hα's frames, with the flats of M42/2026-01-15/flats; crop the masters to what every sub covers.",
    "Model the gradient on the sky of a starless copy of each (Hα's sky mask lent to the others), then a plane and BlurXTerminator and NoiseXTerminator.",
    "Match OIII and SII to Hα, and combine them as SHO.",
    "Stars out (StarNet), then a black point, an automatic stretch and a contrast pass left for you to set; green noise out; the stars back, stretched alike.",
    "Curves left straight for you, a JPEG and a write-up.",
  ]);
  assert.deepEqual(planOutline(planOf(scan({ H: 40 }), { sky: "dark", rcAstro: false }).plan).slice(0, 3), [
    "Calibrate, register and stack Hα, with the flats of M42/2026-01-15/flats; crop the master to what every sub covers.",
    "Take a plane of gradient out, then Siril's Denoise and Deconvolution.",
    "Stars out (StarNet), then a black point, an automatic stretch and a contrast pass left for you to set; shown in a colour of Hα's own; the stars back, stretched alike.",
  ]);
});

test("the hue of a wavelength: red from 620 nm, blue at 450", () => {
  assert.equal(hueOfWavelength(656.3), 0);
  assert.equal(hueOfWavelength(400), 240);
  assert.equal(hueOfWavelength(510), 120);
  assert.equal(hueOfWavelength(500.7), 148);
});
