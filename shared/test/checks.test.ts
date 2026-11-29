import assert from "node:assert/strict";
import { test } from "node:test";
import { fixEdit } from "../src/execution/checkfixes.ts";
import { checkWorkflow, gaugePosition, type CheckFinding, type Measured } from "../src/execution/checks.ts";
import { linearities } from "../src/execution/linearity.ts";
import { flatten } from "../src/execution/plan.ts";
import type { StepRecord } from "../src/generation.ts";
import { HISTOGRAM_BINS, type PictureValues } from "../src/picture/values.ts";
import { noiseStarsIn } from "../src/picture/noisestars.ts";
import { guessStretch, predictStretch } from "../src/picture/stretchguess.ts";
import { SKY_RANGE, SUBJECT_RANGE } from "../src/picture/health.ts";
import { ghsSettingsOf, ghsTransfer } from "../src/tool/ghs.ts";
import type { ToolId } from "../src/tool/registry.ts";
import { addStep, connect, setParams } from "../src/workflow/edit.ts";
import type { NodeId } from "../src/workflow/ids.ts";
import { emptyWorkflow, type ReadonlyWorkflow } from "../src/workflow/workflow.ts";

/** The same numbers every run. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

/** A grey linear image: a sky with noise, and a soft nebula in the middle. */
function linearImage(width = 160, height = 100): PictureValues {
  const next = random(7);
  const channel = new Float32Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const r2 = ((x - width / 2) / (width / 5)) ** 2 + ((y - height / 2) / (height / 5)) ** 2;
      channel[y * width + x] = 0.002 + 0.0001 * (next() - 0.5) + 0.02 * Math.exp(-r2 / 2);
    }
  return { width, height, channels: [channel] };
}

/** What the engine would keep beside a picture of these values, taking them for the image at full size. */
function measuredOf(values: PictureValues): Measured {
  const histogram = {
    bins: HISTOGRAM_BINS,
    channels: values.channels.map((channel) => {
      const counts = new Uint32Array(HISTOGRAM_BINS);
      for (const value of channel) {
        const bin = Math.round(Math.min(1, Math.max(0, value)) * (HISTOGRAM_BINS - 1));
        counts[bin] = (counts[bin] ?? 0) + 1;
      }
      return counts;
    }),
  };
  const statistics = {
    stretch: null,
    channels: values.channels.map((channel) => {
      const sorted = Float32Array.from(channel).sort();
      const median = sorted[sorted.length >> 1] ?? 0;
      const mad = Float32Array.from(sorted, (value) => Math.abs(value - median)).sort()[sorted.length >> 1] ?? 0;
      return { median, mad, minimum: sorted[0] ?? 0, maximum: sorted.at(-1) ?? 0, mean: median };
    }),
  };
  return { values, histogram, statistics };
}

const arrivingOf = (measured: Measured) => ({
  values: measured.values,
  histogram: measured.histogram,
  channels: measured.statistics.channels,
});

test("the stretch guess keeps the stretch automatic and brings the image within the targets, as it predicts", () => {
  const measured = measuredOf(linearImage());
  const stretch = ghsSettingsOf({ autoStretch: true, colourModel: "even" });
  const contrast = ghsSettingsOf({});
  const guess = guessStretch(arrivingOf(measured), stretch, contrast);
  assert.ok(guess);
  const sky = guess.predicted.sky[0] ?? 0;
  const subject = guess.predicted.subject[0] ?? 0;
  assert.ok(sky >= SKY_RANGE[0] && sky <= SKY_RANGE[1], `sky ${sky}`);
  assert.ok(subject >= SUBJECT_RANGE[0] && subject <= SUBJECT_RANGE[1] + 0.05, `subject ${subject}`);
  assert.deepEqual(guess.predicted.blown, [0]);
  // what it predicts is what those settings do
  const passes = [
    { ...stretch, ...guess.stretch },
    ...(guess.contrast ? [{ ...contrast, stretch: "ght" as const, ...guess.contrast }] : []),
  ];
  assert.deepEqual(predictStretch(arrivingOf(measured), passes), guess.predicted);
  // a black point is no stretch to guess
  assert.equal(guessStretch(arrivingOf(measured), ghsSettingsOf({ stretch: "linstretch" }), undefined), undefined);
});

test("a gauge's pointer stands in its band, every band as wide as every other", () => {
  const gauge = {
    label: "Blown",
    value: 0.0055,
    shown: "0.55 %",
    from: 0,
    bands: [
      { to: 0.001, level: "pass" as const },
      { to: 0.01, level: "note" as const },
      { to: 0.05, level: "problem" as const },
    ],
  };
  assert.equal(gaugePosition({ ...gauge, value: 0 }), 0);
  assert.equal(gaugePosition({ ...gauge, value: 0.001 }), 1 / 3);
  const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} for ${expected}`);
  near(gaugePosition(gauge), 1 / 3 + 0.5 / 3);
  near(gaugePosition({ ...gauge, value: 0.03 }), 2 / 3 + 0.5 / 3);
  assert.equal(gaugePosition({ ...gauge, value: 1 }), 1);
});

test("noise stars are the compact points of a channel that the reference has nothing at", () => {
  const width = 120;
  const height = 80;
  const next = random(3);
  const blank = () => Float32Array.from({ length: width * height }, () => 0.01 + 0.0002 * (next() - 0.5));
  const star = (channel: Float32Array, cx: number, cy: number, height_: number) => {
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const at = (cy + dy) * width + cx + dx;
        channel[at] = (channel[at] ?? 0) + height_ * Math.exp(-(dx * dx + dy * dy) / 2);
      }
  };
  const reference = blank();
  const channel = blank();
  for (const [x, y] of [
    [20, 20],
    [60, 40],
    [100, 60],
  ] as const) {
    star(reference, x, y, 0.05);
    star(channel, x, y, 0.02);
  }
  // five specks of the channel's own, a pixel each
  for (const [x, y] of [
    [10, 60],
    [40, 10],
    [80, 20],
    [90, 70],
    [30, 45],
  ] as const)
    channel[y * width + x] = (channel[y * width + x] ?? 0) + 0.01;
  const found = noiseStarsIn({ width, height, channels: [channel] }, { width, height, channels: [reference] });
  assert.equal(found.lone, 5);
  assert.equal(found.peaks, 8);
  assert.equal(found.pixels, width * height);
});

/** Files (linear) → black point → automatic stretch → contrast pass → JPEG, and the ids of the steps. */
function stretchWorkflow(): { workflow: ReadonlyWorkflow; ids: Record<string, NodeId> } {
  let workflow: ReadonlyWorkflow = emptyWorkflow();
  const ids: Record<string, NodeId> = {};
  const add = (name: string, tool: ToolId, column: number, params: Record<string, unknown> = {}) => {
    workflow = addStep(tool, { column, row: 0 }, 1)(workflow).workflow;
    const id = Object.keys(workflow.graph.nodes).at(-1) as NodeId;
    ids[name] = id;
    workflow = setParams(id, { ...workflow.graph.nodes[id]?.params, ...params }, "set")(workflow).workflow;
  };
  add("files", "tool_app_files", 0, { path: "night", linearity: "linear" });
  add("pick", "tool_app_pick", 1);
  add("black", "tool_siril_ght", 2, { stretch: "linstretch", autoBlackPoint: true });
  add("stretch", "tool_siril_ght", 3, { autoStretch: true, intensity: 8, targetBackground: 0.25 });
  add("contrast", "tool_siril_ght", 4);
  add("jpeg", "tool_app_jpeg", 5);
  const wire = (from: string, out: string, to: string, into: string) => {
    workflow = connect(
      { node: ids[from] as NodeId, port: out as `out_${string}` },
      { node: ids[to] as NodeId, port: into as `in_${string}` },
    )(workflow).workflow;
  };
  wire("files", "out_files", "pick", "in_files");
  wire("pick", "out_image", "black", "in_image");
  wire("black", "out_image", "stretch", "in_image");
  wire("stretch", "out_image", "contrast", "in_image");
  wire("contrast", "out_image", "jpeg", "in_image");
  return { workflow, ids };
}

test("the checks find the stretch, say what it made of the image, and offer settings that the fix sets", async () => {
  const { workflow, ids } = stretchWorkflow();
  const steps = flatten(workflow);
  const linear = measuredOf(linearImage());
  // what the stretch as it is made: a hard one, the sky far too bright
  const curve = ghsTransfer({ ...ghsSettingsOf({ intensity: 8 }), strength: 6, symmetryPoint: 0.002 });
  const stretched = measuredOf({ ...linear.values, channels: linear.values.channels.map((channel) => channel.map(curve)) });
  const images: Record<string, Measured> = { linear, stretched };
  const attempt = (image: string): StepRecord => ({ status: "completed", message: null, at: 0, images: { out_image: image } });
  const attempts = new Map<string, StepRecord>([
    [ids["files"] ?? "", { status: "completed", message: null, at: 0 }],
    [ids["pick"] ?? "", attempt("linear")],
    [ids["black"] ?? "", attempt("linear")],
    [ids["stretch"] ?? "", attempt("stretched")],
    [ids["contrast"] ?? "", attempt("stretched")],
    [ids["jpeg"] ?? "", { status: "completed", message: null, at: 0 }],
  ]);
  const findings = await checkWorkflow({ steps, kinds: linearities(steps), attempts, read: (hash) => Promise.resolve(images[hash]) });
  const of = (phase: CheckFinding["phase"]) => findings.filter((finding) => finding.phase === phase);
  assert.deepEqual(
    of("run").map((finding) => finding.level),
    ["pass"],
  );
  const [stretch, idle] = of("stretch");
  assert.equal(stretch?.level, "note");
  assert.match(stretch?.title ?? "", /sky bright/);
  // its numbers against their bands: the sky over the top of its range, nothing blown or crushed by the stretch
  const gauge = (label: string) => stretch?.gauges?.find((one) => one.label === label);
  assert.equal(gauge("Sky")?.bands.find((band) => (gauge("Sky")?.value ?? 0) <= band.to)?.level ?? "note", "note");
  assert.equal(gauge("Blown by the stretch")?.value, 0);
  // the contrast pass is left doing nothing: a finding of its own, whose fix guesses the two together
  assert.equal(stretch?.fix, undefined);
  assert.match(idle?.title ?? "", /the contrast pass does nothing/);
  assert.equal(idle?.step, ids["contrast"]);
  assert.ok(idle?.fix?.kind === "settings");
  assert.equal(idle.fix.label, "Guess both stretches");
  assert.deepEqual(
    idle.fix.changes.map((change) => change.step),
    [ids["stretch"], ids["contrast"]],
  );
  assert.equal(idle.fix.changes[0]?.params["autoStretch"], true);
  assert.ok(Number(idle.fix.changes[1]?.params["strength"]) > 0);
  // the image of one channel that goes into the stretch (before its black point) is checked as a master
  assert.deepEqual(
    of("masters").map((finding) => finding.step),
    [ids["pick"]],
  );
  assert.equal(of("final").length, 1);

  // the fix: one edit that sets those settings, keeping the rest
  const edit = fixEdit(idle.fix);
  assert.ok(edit);
  const { workflow: fixed, label } = edit(workflow);
  assert.equal(label, "Guess both stretches");
  const main = fixed.graph.nodes[ids["stretch"] as NodeId]?.params as Readonly<Record<string, unknown>>;
  assert.equal(main["targetBackground"], idle.fix.changes[0]?.params["targetBackground"]);
  assert.equal(main["autoStretch"], true);

  // with the contrast pass set, the stretch's own finding offers the guess
  const set = flatten(fixed);
  const again = await checkWorkflow({
    steps: set,
    kinds: linearities(set),
    attempts: new Map([...attempts].map(([id, record]) => [id, record])),
    read: (hash) => Promise.resolve(images[hash]),
  });
  const stretches = again.filter((finding) => finding.phase === "stretch");
  assert.equal(stretches.length, 1);
  assert.equal(stretches[0]?.fix?.label, "Find stretch settings");

  // a step not generated as it is now is said first, with the fix that generates
  attempts.delete(ids["contrast"] ?? "");
  const pending = await checkWorkflow({ steps, kinds: linearities(steps), attempts, read: (hash) => Promise.resolve(images[hash]) });
  const [run] = pending.filter((finding) => finding.phase === "run");
  assert.equal(run?.level, "problem");
  assert.equal(run?.fix?.kind, "generate");
  assert.equal(fixEdit({ kind: "generate", label: "Generate everything" }), undefined);
});
