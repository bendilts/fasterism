import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { defaultFilters } from "@fasterism/shared/filters";
import { defaultSettings } from "@fasterism/shared/settings";
import { COMPOSITE } from "@fasterism/shared/tool/custom";
import { portsOf } from "@fasterism/shared/workflow/ports";
import { defaultChoices, starterPlan, type FrameScan, type StarterChoices } from "@fasterism/shared/workflow/starter";
import { isWorkflow } from "@fasterism/shared/workflow/workflow";
import { fixEdit } from "@fasterism/shared/execution/checkfixes";
import { buildStarter, lightFolders, scanFrames, ScanError } from "../src/starter.ts";

/** A FITS file that is a header and nothing else: one 2880-byte block of 80-character cards. */
function fits(path: string, keywords: Record<string, string>): void {
  const cards = [
    "SIMPLE  =                    T",
    ...Object.entries(keywords).map(([name, value]) => `${name.padEnd(8)}= '${value}'`),
    "END",
  ].map((card) => card.padEnd(80));
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, cards.join("").padEnd(2880));
}

const TOOLS = { starnet: true, rcAstro: false };

test("a folder of lights: its filters, exposures and darks, the flats around it, the libraries, the pointing", async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "fasterism-starter-")));
  const light = { IMAGETYP: "Light Frame", "CCD-TEMP": "-10", GAIN: "100", RA: "83.8", DEC: "-5.4", OBJECT: "M42" };
  for (let at = 0; at < 3; at++)
    fits(join(home, "M42", "2026-01-15", "lights", `H_${at}.fit`), {
      ...light,
      FILTER: "H",
      EXPTIME: "120",
      "DATE-OBS": `2026-01-16T0${at}:00:00`,
    });
  for (let at = 0; at < 2; at++)
    fits(join(home, "M42", "2026-01-15", "lights", `O_${at}.fit`), {
      ...light,
      FILTER: "O",
      EXPTIME: "300",
      "DATE-OBS": `2026-01-16T0${at + 3}:00:00`,
    });
  writeFileSync(join(home, "M42", "2026-01-15", "lights", "H_0_thn.jpg"), "a thumbnail");
  fits(join(home, "M42", "2026-01-15", "flats", "H.fit"), { IMAGETYP: "Flat Field", FILTER: "H", "DATE-OBS": "2026-01-16T12:00:00" });
  fits(join(home, "M42", "2026-01-15", "flats", "O.fit"), { IMAGETYP: "Flat Field", FILTER: "O", "DATE-OBS": "2026-01-16T12:00:00" });
  fits(join(home, "old", "flats", "S.fit"), { IMAGETYP: "Flat Field", FILTER: "S", "DATE-OBS": "2025-11-01T12:00:00" });
  // darks for 120 s at the lights' temperature and gain, none for 300 s; and one too warm for 300 s
  fits(join(home, "calibration", "darks", "d120.fit"), { IMAGETYP: "Dark Frame", EXPTIME: "120", "CCD-TEMP": "-9", GAIN: "100" });
  fits(join(home, "calibration", "darks", "d300.fit"), { IMAGETYP: "Dark Frame", EXPTIME: "300", "CCD-TEMP": "5", GAIN: "100" });
  fits(join(home, "calibration", "biases", "b.fit"), { IMAGETYP: "Bias Frame" });

  const scan = await scanFrames(home, "M42/2026-01-15", TOOLS);
  assert.deepEqual(scan, {
    folder: "M42/2026-01-15",
    files: 8,
    read: 7,
    colourLights: 0,
    lights: [
      { filter: "H", frames: 3, exposures: [{ seconds: 120, frames: 3 }], unmatchedDarks: [] },
      { filter: "O", frames: 2, exposures: [{ seconds: 300, frames: 2 }], unmatchedDarks: [300] },
    ],
    flats: [
      { folder: "M42/2026-01-15/flats", filters: ["H", "O"], frames: 2, date: "2026-01-16", inside: true, angle: null },
      { folder: "old/flats", filters: ["S"], frames: 1, date: "2025-11-01", inside: false, angle: null },
    ],
    library: { darks: "calibration/darks", darkFrames: 2, biases: "calibration/biases", biasFrames: 1 },
    pointing: { ra: 83.8, dec: -5.4 },
    date: "2026-01-16",
    angle: null,
    warnings: [],
    tools: TOOLS,
  });
  // an absolute path inside the home directory is the same folder; one outside it, or not there, is refused
  assert.equal((await scanFrames(home, join(home, "M42", "2026-01-15"), TOOLS)).folder, "M42/2026-01-15");
  await assert.rejects(scanFrames(home, "..", TOOLS), (err) => err instanceof ScanError && err.status === 403);
  await assert.rejects(scanFrames(home, "nowhere", TOOLS), (err) => err instanceof ScanError && err.status === 404);
  // lights of two targets far apart are said
  fits(join(home, "M42", "2026-01-15", "lights", "other.fit"), {
    ...light,
    OBJECT: "M1",
    RA: "83.6",
    DEC: "22.0",
    FILTER: "H",
    EXPTIME: "120",
  });
  assert.match(
    (await scanFrames(home, "M42/2026-01-15", TOOLS)).warnings[0] ?? "",
    /^These lights are of 2 targets \("M42": 5, "M1": 1\), 27° apart/,
  );

  // the folders of lights, the newest first: not the flats, not the libraries
  assert.deepEqual(
    (await lightFolders(home)).folders.map(({ folder, files }) => [folder, files]),
    [["M42/2026-01-15/lights", 7]],
  );
});

/** A folder of lights of these filters, flats of all of them. */
function scanOf(lights: Record<string, number>, tools = { starnet: true, rcAstro: true }): FrameScan {
  return {
    folder: "night/lights",
    files: 100,
    read: 100,
    colourLights: 0,
    lights: Object.entries(lights).map(([filter, frames]) => ({
      filter,
      frames,
      exposures: [{ seconds: 120, frames }],
      unmatchedDarks: [],
    })),
    flats: [{ folder: "night/flats", filters: Object.keys(lights), frames: 30, date: null, inside: false, angle: null }],
    library: { darks: "calibration/darks", darkFrames: 30, biases: "calibration/biases", biasFrames: 30 },
    pointing: { ra: 83.8, dec: 5 },
    date: null,
    angle: null,
    warnings: [],
    tools,
  };
}

test("every kind of plan builds into a workflow wired from the lights to the JPEG, in frames", () => {
  const filters = defaultFilters();
  const settings = { ...defaultSettings(), filters };
  const cases: [string, FrameScan, Partial<StarterChoices>][] = [
    ["SHO", scanOf({ S: 30, H: 40, O: 35 }), {}],
    ["HSO", scanOf({ S: 30, H: 40, O: 35 }), { palette: "HSO" }],
    ["HOO of three, SII left out", scanOf({ S: 30, H: 40, O: 35 }), { channels: ["H", "O"], palette: "HOO" }],
    ["HOO survey, Siril", scanOf({ H: 40, O: 35 }), { subject: "fills", rcAstro: false }],
    ["HSS plane", scanOf({ H: 40, S: 35 }), { sky: "dark" }],
    ["HSS with L", scanOf({ H: 40, S: 35, L: 20 }), { channels: ["H", "S", "L"], subject: "fills" }],
    ["Hα alone", scanOf({ H: 40 }), {}],
    ["Hα alone, no StarNet", scanOf({ H: 40 }, { starnet: false, rcAstro: false }), {}],
    ["L alone", scanOf({ L: 40 }), {}],
    ["RGB", scanOf({ R: 10, G: 10, B: 10 }), {}],
    ["LRGB plane", scanOf({ R: 10, G: 10, B: 10, L: 10 }), { sky: "dark" }],
    ["HaLRGB", scanOf({ H: 70, R: 10, G: 10, B: 10, L: 9 }), {}],
    ["SHO, no StarNet", scanOf({ S: 30, H: 40, O: 35 }, { starnet: false, rcAstro: false }), {}],
  ];
  for (const [name, scan, choices] of cases) {
    const { plan, problems } = starterPlan(scan, { ...defaultChoices(scan, filters), ...choices }, filters);
    assert.deepEqual(problems, [], name);
    assert.ok(plan, name);
    const workflow = buildStarter(plan, settings);
    assert.ok(isWorkflow(workflow), name);
    const { nodes, edges } = workflow.graph;
    const tools = Object.values(nodes).map((node) => node.tool);
    // every input a step needs is connected; of Common crop's eight, those of the channels there are
    for (const [id, node] of Object.entries(nodes)) {
      const label = node.label ?? node.tool;
      const unwired: string[] = portsOf(node)
        .inputs.filter((input) => !input.optional)
        .map((input): string => input.id)
        .filter((port) => !Object.values(edges).some((edge) => edge.to.node === id && edge.to.port === port));
      const missing: string[] =
        label === "Common crop" ? unwired.filter((port) => Number(port.slice("in_image_".length)) <= plan.channels.length) : unwired;
      assert.deepEqual(missing, [], `${name}: ${label}`);
    }
    // a channel block for each channel, its filter set; the JPEG and the write-up at the end
    assert.equal(
      Object.values(nodes).filter((node) => node.tool === COMPOSITE.id && node.label?.endsWith(" channel")).length,
      plan.channels.length,
      name,
    );
    assert.ok(tools.includes("tool_app_jpeg") && tools.includes("tool_app_writeup"), name);
    assert.equal(tools.includes("tool_siril_rmgreen"), plan.removeGreen, name);
    assert.equal(tools.includes("tool_app_colorize"), plan.hue !== null, name);
    assert.equal(tools.includes("tool_app_blend"), plan.starsApart, name);
    assert.equal(
      tools.includes("tool_siril_lrgb"),
      plan.channels.some(({ role }) => role === "luminance"),
      name,
    );
    // every step is in a frame
    const frames = Object.values(workflow.layout.frames ?? {}).map((frame) => frame.title);
    assert.equal(frames[0], "Calibrate, stack, crop", name);
    assert.ok(frames.includes("Finish and export"), name);
  }
});

test("the checks' fixes fit a workflow it built: Remove noise stars before the combination, Background neutralization before the stars come out", () => {
  const filters = defaultFilters();
  const settings = { ...defaultSettings(), filters };
  const scan = scanOf({ S: 30, H: 40, O: 35 });
  const { plan } = starterPlan(scan, defaultChoices(scan, filters), filters);
  assert.ok(plan);
  const workflow = buildStarter(plan, settings);
  const { nodes, edges } = workflow.graph;
  const idOf = (label: string): string => Object.entries(nodes).find(([, node]) => node.label === label)?.[0] ?? "";
  const lines = (graph: typeof workflow.graph) =>
    Object.values(graph.edges).map(
      (edge) =>
        `${graph.nodes[edge.from.node]?.label ?? edge.from.node}.${edge.from.port} > ${graph.nodes[edge.to.node]?.label ?? edge.to.node}.${edge.to.port}`,
    );
  assert.ok(Object.keys(edges).length > 0);

  const noise = fixEdit({
    kind: "noiseStars",
    label: "Put Remove noise stars before the combination",
    combination: idOf("SHO"),
    channels: [idOf("OIII matched to Hα"), idOf("SII matched to Hα")],
  });
  assert.ok(noise);
  const cleaned = noise(workflow).workflow;
  assert.ok(isWorkflow(cleaned));
  const after = lines(cleaned.graph);
  for (const line of [
    "Hα linear.out_linear > Remove noise stars.in_reference",
    "OIII matched to Hα.out_image > Remove noise stars.in_channel_1",
    "SII matched to Hα.out_image > Remove noise stars.in_channel_2",
    "Remove noise stars.out_cleaned_1 > SHO.in_b",
    "Remove noise stars.out_cleaned_2 > SHO.in_r",
    "Hα linear.out_linear > SHO.in_g",
  ])
    assert.ok(after.includes(line), line);
  assert.ok(!after.includes("OIII matched to Hα.out_image > SHO.in_b"));

  const neutral = fixEdit({
    kind: "neutralize",
    label: "Put Background neutralization before the stretch",
    step: idOf("Stars out"),
    port: "in_image",
  });
  assert.ok(neutral);
  const neutralized = neutral(workflow).workflow;
  const inserted = Object.entries(neutralized.graph.nodes).find(([, node]) => node.tool === "tool_app_neutralize")?.[0] ?? "";
  const evened = lines(neutralized.graph);
  assert.ok(evened.includes(`SHO.out_image > ${inserted}.in_image`));
  assert.ok(evened.includes(`${inserted}.out_image > Stars out.in_image`));
  assert.ok(!evened.includes("SHO.out_image > Stars out.in_image"));
});
