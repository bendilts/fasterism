import assert from "node:assert/strict";
import { test } from "node:test";
import {
  caresAboutKind,
  expectedOn,
  keepsLinear,
  linearities,
  LINEARITY_RULES,
  linearityIssues,
  linearityWarnings,
  makesMask,
  neededOn,
  settingNotes,
} from "../src/execution/linearity.ts";
import { flatten } from "../src/execution/plan.ts";
import {
  BACKGROUND_MASK,
  BLURX,
  CALIBRATE,
  COALESCE_FILE,
  COMPOSITE,
  CURVES,
  FILES,
  INPUT,
  LIGHTNESS_MASK,
  SKY_MATCHING,
  MEASURE_PSF,
  NOISEX,
  PICK,
  REDUCE_STARS,
  REGISTER,
  SELECT_SUBFRAMES,
  STACK,
  STARX,
} from "../src/tool/custom.ts";
import { allTools, findTool } from "../src/tool/registry.ts";
import { addStep as addStepOfSpan, connect, insideComposite, setParam, type WorkflowEdit, type NewStep } from "../src/workflow/edit.ts";
import { boundaryInputPort, portsOf } from "../src/workflow/ports.ts";
import { standardWorkflows } from "../src/workflow/standard.ts";
import { isInputPortId, isNodeId, type NodeId } from "../src/workflow/ids.ts";
import { newStep } from "../src/workflow/graph.ts";
import type { FieldDefinition } from "../src/tool/field.ts";
import { isWorkflow } from "../src/workflow/workflow.ts";
import { parseWorkflow, serializeWorkflow, withNewSettings } from "../src/workflow/file.ts";
import { emptyWorkflow, type ReadonlyWorkflow } from "../src/workflow/workflow.ts";
import { MTF } from "../src/tool/siril.ts";

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

const made = (...edits: WorkflowEdit[]): ReadonlyWorkflow =>
  edits.reduce<ReadonlyWorkflow>((workflow, edit) => edit(workflow).workflow, emptyWorkflow());
const asNode = (id: string): NodeId => {
  if (!isNodeId(id)) throw new Error(id);
  return id;
};
const kinds = (workflow: ReadonlyWorkflow) => Object.fromEntries(linearities(flatten(workflow)));

// Files → Pick one frame → Histogram transformation (at a midtones balance that stretches: nothing is run here)
const chain = [
  addStep(FILES.id, { column: 0, row: 0 }),
  addStep(PICK.id, { column: 1, row: 0 }),
  addStep(MTF.id, { column: 2, row: 0 }),
  setParam("node_3", "mid", 0.25),
  connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_files" }),
  connect({ node: "node_2", port: "out_image" }, { node: "node_3", port: "in_image" }),
];

test("files are what their step says, a step passes on what it works on, and a stretch gives a stretched image", () => {
  assert.deepEqual(kinds(made(...chain)), { node_1: "unknown", node_2: "unknown", node_3: "stretched" });
  assert.deepEqual(kinds(made(...chain, setParam("node_1", "linearity", "linear"))), {
    node_1: "linear",
    node_2: "linear",
    node_3: "stretched",
  });
  assert.deepEqual(kinds(made(...chain, setParam("node_1", "linearity", "stretched"))).node_2, "stretched");
});

test("what is put together from images of both kinds is of neither", () => {
  const both = made(
    ...chain,
    setParam("node_1", "linearity", "linear"),
    addStep(COALESCE_FILE.id, { column: 3, row: 0 }),
    connect({ node: "node_2", port: "out_image" }, { node: "node_4", port: "in_1" }),
  );
  assert.equal(kinds(both).node_4, "linear");
  assert.equal(
    kinds(made(() => ({ workflow: both, label: "" }), connect({ node: "node_3", port: "out_image" }, { node: "node_4", port: "in_2" })))
      .node_4,
    "unknown",
  );
});

test("a tool made for stretched images is not to be brought a linear one, and what is unknown is let through", () => {
  const curves = [
    addStep(CURVES.id, { column: 3, row: 0 }),
    connect({ node: "node_2", port: "out_image" }, { node: "node_4", port: "in_image" }),
  ];
  assert.equal(neededOn(CURVES.id, "in_image"), "stretched");
  assert.equal(neededOn(CURVES.id, "in_mask"), undefined);
  // nothing says what the files are
  assert.deepEqual(linearityIssues(flatten(made(...chain, ...curves))), []);
  // they are linear: the line from Pick is a mistake, the one from Stretch would not be
  const issues = linearityIssues(flatten(made(...chain, ...curves, setParam("node_1", "linearity", "linear"))));
  assert.deepEqual(
    issues.map(({ step, port, needs, sources }) => ({ step, port, needs, sources })),
    [{ step: "node_4", port: "in_image", needs: "stretched", sources: [{ step: "node_2", port: "out_image" }] }],
  );
  assert.equal(
    issues[0]?.message,
    "“Image” of Curves takes a stretched image, and “Pick one frame” gives a linear image: it has not been stretched yet",
  );
  const right = made(
    ...chain,
    setParam("node_1", "linearity", "linear"),
    addStep(CURVES.id, { column: 3, row: 0 }),
    connect({ node: "node_3", port: "out_image" }, { node: "node_4", port: "in_image" }),
  );
  assert.deepEqual(linearityIssues(flatten(right)), []);
  assert.equal(kinds(right).node_4, "stretched");
});

test("a line through the port of a composite carries what its ends say", () => {
  // a composite (node_4) that holds an Input step (node_1 in there) feeding curves (node_2 in there)
  const inside = made(
    ...chain,
    setParam("node_1", "linearity", "linear"),
    addStep(COMPOSITE.id, { column: 3, row: 0 }),
    insideComposite("node_4", addStep(INPUT.id, { column: 0, row: 0 })),
    insideComposite("node_4", addStep(CURVES.id, { column: 1, row: 0 })),
    insideComposite("node_4", connect({ node: "node_1", port: INPUT.outputs[0].id }, { node: "node_2", port: "in_image" })),
    connect({ node: "node_2", port: "out_image" }, { node: "node_4", port: boundaryInputPort("node_1") }),
  );
  const [issue] = linearityIssues(flatten(inside));
  assert.equal(issue?.step, "node_4/node_2");
  assert.deepEqual(issue?.sources, [{ step: "node_2", port: "out_image" }]);
});

test("a workflow from before a tool gained a setting is read with that setting at its default", () => {
  const now = made(...chain);
  const text = serializeWorkflow(JSON.parse(JSON.stringify(now)));
  const old: unknown = JSON.parse(text, (key, value: unknown) => (key === "linearity" ? undefined : value));
  assert.match(isWorkflow.getErrors(old, "workflow").join("\n"), /linearity is missing/);
  assert.deepEqual(parseWorkflow(JSON.stringify(old)), JSON.parse(text));
  // what is not a workflow is left for the validator to speak of
  assert.deepEqual(withNewSettings({ graph: 3 }), { graph: 3 });
  assert.equal(withNewSettings("text"), "text");
});

test("a tool run over a set of frames passes on what they are, and needs of each what it needs of one image", () => {
  // Files → BlurXTerminator, run over the set on its image
  const frames = [
    addStep(FILES.id, { column: 0, row: 0 }),
    addStep(BLURX.id, { column: 1, row: 0 }),
    connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_image" }),
  ];
  assert.equal(flatten(made(...frames)).get("node_2")?.mapped, "in_image");
  assert.equal(kinds(made(...frames, setParam("node_1", "linearity", "linear"))).node_2, "linear");
  assert.equal(neededOn(BLURX.id, "in_image"), "linear");
  assert.deepEqual(linearityIssues(flatten(made(...frames, setParam("node_1", "linearity", "linear")))), []);
  const issues = linearityIssues(flatten(made(...frames, setParam("node_1", "linearity", "stretched"))));
  assert.deepEqual(
    issues.map((issue) => [issue.step, issue.port, issue.needs]),
    [["node_2", "in_image", "linear"]],
  );
});

// ---- The rules of the tools, held against the tools there are ----

/** A tool that has steps with settings, or nothing. */
const fieldTool = (id: string) => {
  const found = findTool(id);
  return found && found.kind !== "composite" ? found : undefined;
};

/** A workflow of Files (node_1, its images `kind`), Pick one frame (node_2) where `port` takes one image, and `tool` (node_3) fed on `port`. */
function fed(tool: string, port: string, kind: "linear" | "stretched" | "unknown", params: Readonly<Record<string, unknown>> = {}) {
  const found = fieldTool(tool);
  const input = found?.inputs.find((candidate) => candidate.id === port);
  if (!found || !input || !isInputPortId(port)) throw new Error(`${tool} has no input ${port}`);
  const single = input.kind === "file";
  const step = single ? "node_3" : "node_2";
  return made(
    addStep(FILES.id, { column: 0, row: 0 }),
    setParam("node_1", "linearity", kind),
    ...(single
      ? [addStep(PICK.id, { column: 1, row: 0 }), connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_files" })]
      : []),
    addStep(newStep(found.id), { column: 2, row: 0 }),
    ...Object.entries(params).map(([field, value]) => setParam(step, field, value)),
    connect(single ? { node: "node_2", port: "out_image" } : { node: "node_1", port: "out_files" }, { node: step, port }),
  );
}
const stepOf = (tool: string, port: string): string =>
  fieldTool(tool)?.inputs.find((input) => input.id === port)?.kind === "file" ? "node_3" : "node_2";

/** What each rule says of an input, by tool and port: refused or warned of when the other kind arrives. */
const SAID: readonly (readonly [tool: string, port: string, kind: "linear" | "stretched", said: "refused" | "warned"])[] = [
  [BLURX.id, "in_image", "linear", "refused"],
  ["tool_siril_pcc", "in_image", "linear", "refused"],
  ["tool_siril_spcc", "in_image", "linear", "refused"],
  [CURVES.id, "in_image", "stretched", "refused"],
  ["tool_siril_clahe", "in_image", "stretched", "refused"],
  ["tool_siril_lrgb", "in_l", "stretched", "refused"],
  ["tool_siril_lrgb", "in_rgb", "stretched", "refused"],
  ["tool_siril_lrgb", "in_r", "stretched", "refused"],
  ["tool_siril_lrgb", "in_g", "stretched", "refused"],
  ["tool_siril_lrgb", "in_b", "stretched", "refused"],
  ["tool_siril_satu", "in_image", "stretched", "warned"],
  ["tool_siril_unsharp", "in_image", "stretched", "warned"],
  ["tool_siril_wavelet", "in_image", "stretched", "warned"],
  ["tool_siril_rl", "in_image", "linear", "warned"],
  ["tool_siril_subsky", "in_image", "linear", "warned"],
  ["tool_siril_linear_match", "in_image", "linear", "warned"],
  ["tool_siril_linear_match", "in_reference", "linear", "warned"],
  ["tool_siril_find_cosme", "in_image", "linear", "warned"],
  [MEASURE_PSF.id, "in_image", "linear", "warned"],
  [BACKGROUND_MASK.id, "in_image", "linear", "warned"],
  ["tool_app_backgroundmodel", "in_image", "linear", "warned"],
  ["tool_app_surveygradient", "in_image", "linear", "warned"],
  ["tool_app_surveygradient", "in_reference", "linear", "warned"],
  ["tool_app_linearfit", "in_image", "linear", "warned"],
  ["tool_app_linearfit", "in_reference", "linear", "warned"],
  ["tool_app_neutralize", "in_image", "linear", "warned"],
  ["tool_app_colorize", "in_image", "stretched", "warned"],
  [REGISTER.id, "in_frames", "linear", "warned"],
  [REGISTER.id, "in_reference", "linear", "warned"],
  [SKY_MATCHING.id, "in_frames", "linear", "warned"],
  [SKY_MATCHING.id, "in_reference", "linear", "warned"],
  [SELECT_SUBFRAMES.id, "in_frames", "linear", "warned"],
];

/** Tools that take either kind, with nothing to say of it on their image. */
const EITHER = [
  NOISEX.id,
  STARX.id,
  "tool_siril_starnet",
  "tool_siril_rmgreen",
  "tool_siril_denoise",
  "tool_siril_gauss",
  "tool_siril_ght",
  "tool_siril_mtf",
  "tool_siril_crop",
  "tool_siril_platesolve",
  "tool_siril_pm",
];

for (const [tool, port, kind, said] of SAID) {
  test(`“${port}” of ${tool} is for a ${kind} image: the other kind is ${said}`, () => {
    const other = kind === "linear" ? "stretched" : "linear";
    const step = stepOf(tool, port);
    const issues = (workflow: ReadonlyWorkflow) => linearityIssues(flatten(workflow)).filter((issue) => issue.step === step);
    const warnings = (workflow: ReadonlyWorkflow) => linearityWarnings(flatten(workflow)).filter((issue) => issue.step === step);
    for (const fine of [kind, "unknown"] as const) {
      assert.deepEqual(issues(fed(tool, port, fine)), []);
      assert.deepEqual(warnings(fed(tool, port, fine)), []);
    }
    const wrong = fed(tool, port, other);
    const [found, ...more] = said === "refused" ? issues(wrong) : warnings(wrong);
    assert.equal(more.length, 0);
    assert.deepEqual(found && { port: found.port, needs: found.needs }, { port, needs: kind });
    // a warning is never a refusal, nor the other way round
    assert.deepEqual(said === "refused" ? warnings(wrong) : issues(wrong), []);
    assert.equal(neededOn(tool, port), said === "refused" ? kind : undefined);
    assert.equal(expectedOn(tool, port), said === "warned" ? kind : undefined);
    assert.equal(caresAboutKind(tool), true);
  });
}

for (const tool of EITHER) {
  test(`${tool} takes either kind with nothing said on its image`, () => {
    for (const kind of ["linear", "stretched"] as const) {
      const workflow = fed(tool, "in_image", kind);
      assert.deepEqual(linearityIssues(flatten(workflow)), []);
      assert.deepEqual(linearityWarnings(flatten(workflow)), []);
    }
    assert.equal(neededOn(tool, "in_image"), undefined);
    assert.equal(expectedOn(tool, "in_image"), undefined);
  });
}

test("the table above says all that the rules refuse and warn of", () => {
  const said = new Set(SAID.map(([tool, port, kind, how]) => `${tool} ${port} ${kind} ${how}`));
  const ruled: string[] = [];
  for (const [id, rule] of Object.entries(LINEARITY_RULES)) {
    for (const [port, kind] of Object.entries(rule.needs ?? {})) ruled.push(`${id} ${port} ${kind} refused`);
    for (const [port, kind] of Object.entries(rule.expects ?? {})) ruled.push(`${id} ${port} ${kind} warned`);
  }
  assert.deepEqual(
    ruled.filter((entry) => !said.has(entry)),
    [],
  );
  assert.equal(ruled.length, said.size);
});

test("every rule names ports and settings its tool has", () => {
  for (const [id, rule] of Object.entries(LINEARITY_RULES)) {
    const tool = fieldTool(id);
    assert.ok(tool, `${id} has a rule and is no tool there is`);
    const ports = new Set(tool.inputs.map((port) => port.id as string));
    const fields: Readonly<Record<string, FieldDefinition>> = tool.fields;
    for (const port of [...Object.keys(rule.needs ?? {}), ...Object.keys(rule.expects ?? {})]) assert.ok(ports.has(port), `${id} ${port}`);
    for (const setting of rule.follows ?? []) {
      assert.ok(ports.has(setting.port), `${id} ${setting.port}`);
      assert.equal(Object.hasOwn(fields, setting.field) && fields[setting.field]?.type, "boolean", `${id} ${setting.field}`);
      for (const kind of Object.keys(setting.values)) assert.ok(Object.hasOwn(setting.why, kind), `${id} ${setting.field} ${kind}`);
    }
    if (typeof rule.gives === "object") assert.ok(Object.hasOwn(fields, rule.gives.setting), id);
  }
  // and a tool with no rule has nothing to say of what arrives
  for (const tool of allTools()) {
    if (Object.hasOwn(LINEARITY_RULES, tool.id)) continue;
    assert.equal(caresAboutKind(tool.id), false, tool.id);
    assert.equal(keepsLinear(tool.id, {}), true, tool.id);
  }
});

test("a warning says what the input is usually given, and what it is brought", () => {
  const [warning] = linearityWarnings(flatten(fed("tool_siril_unsharp", "in_image", "linear")));
  assert.equal(
    warning?.message,
    "“Image” of Unsharp mask is usually given a stretched image, and “Pick one frame” gives a linear image: it has not been stretched yet",
  );
});

// What a step gives where its settings decide: each with a linear image arriving, then a stretched one.
const BENT = [
  { x: 0, y: 0 },
  { x: 0.5, y: 0.6 },
  { x: 1, y: 1 },
];
const GIVES: readonly (readonly [tool: string, params: Readonly<Record<string, unknown>>, linear: string, stretched: string])[] = [
  // the clipping points alone: still linear
  [MTF.id, { low: 0.002, mid: 0.5, high: 0.9 }, "linear", "stretched"],
  // a midtones balance bends the values, of the chosen channels too
  [MTF.id, { low: 0, mid: 0.1, high: 1 }, "stretched", "stretched"],
  [MTF.id, { mid: 0.4, channels: "R" }, "stretched", "stretched"],
  // Siril's arcsinh stretch bends the values at its least strength too
  ["tool_siril_asinh", {}, "stretched", "stretched"],
  ["tool_siril_asinh", { stretch: 1, blackPoint: 0.001 }, "stretched", "stretched"],
  ["tool_siril_asinh", { stretch: 20 }, "stretched", "stretched"],
  ["tool_siril_autostretch", {}, "stretched", "stretched"],
  ["tool_siril_autoghs", {}, "stretched", "stretched"],
  // a generalised hyperbolic stretch of no strength is none; the linear type only spreads the values
  ["tool_siril_ght", {}, "linear", "stretched"],
  ["tool_siril_ght", { strength: 3, intensity: 8, symmetryPoint: 0.002 }, "stretched", "stretched"],
  ["tool_siril_ght", { stretch: "linstretch", blackPoint: 0.01, strength: 3 }, "linear", "stretched"],
  // (the inverse of a stretch may bring a stretched image back to linear, or not: nothing says)
  ["tool_siril_ght", { strength: 3, inverse: true }, "stretched", "unknown"],
  // straight curves pass on what arrives, and any bent one stretches
  [CURVES.id, {}, "linear", "stretched"],
  [CURVES.id, { points: BENT }, "stretched", "stretched"],
  [CURVES.id, { points: BENT, interpolation: "linear", red: false }, "stretched", "stretched"],
  ["tool_siril_clahe", {}, "stretched", "stretched"],
  // what calibration and stacking give is linear; what makes a mask gives no light at all
  [CALIBRATE.id, {}, "linear", "linear"],
  [STACK.id, {}, "linear", "linear"],
  [LIGHTNESS_MASK.id, {}, "stretched", "stretched"],
  [BACKGROUND_MASK.id, {}, "stretched", "stretched"],
  // nothing says what these give
  ["tool_siril_pm", {}, "unknown", "unknown"],
  [MEASURE_PSF.id, {}, "unknown", "unknown"],
  // a tool that changes nothing of the kind passes on what arrives, with a rule or without
  [BLURX.id, {}, "linear", "stretched"],
  [REGISTER.id, {}, "linear", "stretched"],
  ["tool_siril_subsky", {}, "linear", "stretched"],
  ["tool_siril_rmgreen", {}, "linear", "stretched"],
  ["tool_siril_split", {}, "linear", "stretched"],
  ["tool_siril_starnet", {}, "linear", "stretched"],
];

for (const [tool, params, linear, stretched] of GIVES) {
  test(`${tool} at ${JSON.stringify(params).slice(0, 60)} gives ${linear} from linear, ${stretched} from stretched`, () => {
    // (what it works on: its image, or else its frames)
    const port = fieldTool(tool)?.inputs.some((input) => input.id === "in_image") ? "in_image" : "in_frames";
    const step = stepOf(tool, port);
    assert.equal(kinds(fed(tool, port, "linear", params))[step], linear);
    assert.equal(kinds(fed(tool, port, "stretched", params))[step], stretched);
    assert.equal(keepsLinear(tool, params), linear === "linear");
  });
}

test("LRGB combination gives a stretched image whatever it is made of", () => {
  assert.equal(kinds(fed("tool_siril_lrgb", "in_l", "unknown")).node_3, "stretched");
  assert.equal(kinds(fed("tool_siril_lrgb", "in_l", "stretched")).node_3, "stretched");
  assert.equal(keepsLinear("tool_siril_lrgb", {}), false);
});

test("straight curves on a linear image are still refused: the tool is made for stretched images", () => {
  assert.equal(kinds(fed(CURVES.id, "in_image", "unknown")).node_3, "unknown");
  assert.equal(kinds(fed(CURVES.id, "in_image", "unknown", { points: BENT })).node_3, "stretched");
  assert.equal(linearityIssues(flatten(fed(CURVES.id, "in_image", "linear"))).length, 1);
});

test("a channel combination of images of one kind is of that kind, and of both kinds of neither", () => {
  const combined = (red: "linear" | "stretched", blue: "linear" | "stretched") =>
    kinds(
      made(
        addStep(FILES.id, { column: 0, row: 0 }),
        setParam("node_1", "linearity", red),
        addStep(PICK.id, { column: 1, row: 0 }),
        connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_files" }),
        addStep(FILES.id, { column: 0, row: 1 }),
        setParam("node_3", "linearity", blue),
        addStep(PICK.id, { column: 1, row: 1 }),
        connect({ node: "node_3", port: "out_files" }, { node: "node_4", port: "in_files" }),
        addStep("tool_siril_rgbcomp", { column: 2, row: 0 }),
        connect({ node: "node_2", port: "out_image" }, { node: "node_5", port: "in_r" }),
        connect({ node: "node_2", port: "out_image" }, { node: "node_5", port: "in_g" }),
        connect({ node: "node_4", port: "out_image" }, { node: "node_5", port: "in_b" }),
      ),
    ).node_5;
  assert.equal(combined("linear", "linear"), "linear");
  assert.equal(combined("stretched", "stretched"), "stretched");
  assert.equal(combined("linear", "stretched"), "unknown");
});

test("a mask or a reference says nothing of what a step gives", () => {
  // Files (linear) → Pick → Gaussian blur, with a stretched image as its mask
  const masked = made(
    ...chain,
    setParam("node_1", "linearity", "linear"),
    addStep("tool_siril_gauss", { column: 3, row: 0 }),
    connect({ node: "node_2", port: "out_image" }, { node: "node_4", port: "in_image" }),
    connect({ node: "node_3", port: "out_image" }, { node: "node_4", port: "in_mask" }),
  );
  assert.equal(kinds(masked).node_3, "stretched");
  assert.equal(kinds(masked).node_4, "linear");
  // and the image a linear match is matched to is beside it too
  const matched = made(
    ...chain,
    setParam("node_1", "linearity", "linear"),
    addStep("tool_siril_linear_match", { column: 3, row: 0 }),
    connect({ node: "node_2", port: "out_image" }, { node: "node_4", port: "in_image" }),
    connect({ node: "node_3", port: "out_image" }, { node: "node_4", port: "in_reference" }),
  );
  assert.equal(kinds(matched).node_4, "linear");
  // (which is warned of all the same: a stretched reference is not what it is made for)
  assert.deepEqual(
    linearityWarnings(flatten(matched)).map((warning) => [warning.step, warning.port, warning.needs]),
    [["node_4", "in_reference", "linear"]],
  );
});

// ---- Settings that must say what arrives ----

const NOTES: readonly (readonly [
  tool: string,
  field: string,
  kind: "linear" | "stretched",
  now: boolean | undefined,
  wanted: boolean | undefined,
])[] = [
  // StarNet's "Linear image" is on by default
  ["tool_siril_starnet", "stretch", "stretched", undefined, false],
  ["tool_siril_starnet", "stretch", "linear", undefined, undefined],
  ["tool_siril_starnet", "stretch", "linear", false, true],
  ["tool_siril_starnet", "stretch", "stretched", false, undefined],
  [REDUCE_STARS.id, "linear", "linear", undefined, true],
  [REDUCE_STARS.id, "linear", "stretched", undefined, undefined],
  [REDUCE_STARS.id, "linear", "stretched", true, false],
  [STARX.id, "unscreen", "linear", true, false],
  [STARX.id, "unscreen", "linear", false, undefined],
  // a screen blend of stretched stars is right, and subtraction too
  [STARX.id, "unscreen", "stretched", true, undefined],
  [STARX.id, "unscreen", "stretched", false, undefined],
];

for (const [tool, field, kind, now, wanted] of NOTES) {
  test(`${tool} with ${field} ${now ?? "at its default"} and a ${kind} image: ${wanted === undefined ? "nothing said" : `${field} is to be ${wanted}`}`, () => {
    const workflow = fed(tool, "in_image", kind, now === undefined ? {} : { [field]: now });
    const notes = settingNotes(flatten(workflow));
    assert.deepEqual(
      notes.map((note) => [note.step, note.field, note.arriving, note.value]),
      wanted === undefined ? [] : [["node_3", field, kind, wanted]],
    );
    // nothing is said where it is not known what arrives
    assert.deepEqual(settingNotes(flatten(fed(tool, "in_image", "unknown", now === undefined ? {} : { [field]: now }))), []);
    assert.equal(caresAboutKind(tool), true);
  });
}

test("a setting's note says what arrives, what the setting says and what to do", () => {
  const [note] = settingNotes(flatten(fed("tool_siril_starnet", "in_image", "stretched")));
  assert.equal(
    note?.message,
    "A stretched image arrives on “Image”, and Linear image (stretched for StarNet, and back after) is on: " +
      "StarNet would stretch it once more before looking for the stars. Turn it off.",
  );
  // (Reduce stars says it to StarNet only: set to StarXTerminator, nothing is asked of its Linear input)
  assert.equal(settingNotes(flatten(fed("tool_app_reducestars", "in_image", "linear", { linear: false }))).length, 1);
  assert.deepEqual(
    settingNotes(flatten(fed("tool_app_reducestars", "in_image", "linear", { linear: false, separator: "starxterminator" }))),
    [],
  );
  const [other] = settingNotes(flatten(fed(STARX.id, "in_image", "linear", { unscreen: true })));
  assert.equal(
    other?.message,
    "A linear image arrives on “Image”, and Unscreen the stars is on: " +
      "a screen blend is for stretched images, and the stars of a linear one are added back as they are. Turn it off.",
  );
});

// ---- The standard workflows ----

test("every standard workflow, fed what it is made for, has no refused line, no warning and no setting to change", () => {
  for (const standard of standardWorkflows()) {
    const said = (kind: "linear" | "stretched") => {
      // the composite (node_1) with a Files step of images of `kind` on every input (a Pick one frame for one image)
      const edits: WorkflowEdit[] = [addStep(standard.step, { column: 5, row: 0 })];
      const inputs = portsOf(made(...edits).graph.nodes.node_1 ?? standard.step, { graph: made(...edits).graph, id: "node_1" }).inputs;
      let next = 2;
      inputs.forEach((input, row) => {
        const files = `node_${next++}`;
        edits.push(addStep(FILES.id, { column: 0, row }), setParam(asNode(files), "linearity", kind));
        if (input.kind === "fileset") edits.push(connect({ node: asNode(files), port: "out_files" }, { node: "node_1", port: input.id }));
        else {
          const pick = `node_${next++}`;
          edits.push(
            addStep(PICK.id, { column: 1, row }),
            connect({ node: asNode(files), port: "out_files" }, { node: asNode(pick), port: "in_files" }),
            connect({ node: asNode(pick), port: "out_image" }, { node: "node_1", port: input.id }),
          );
        }
      });
      const steps = flatten(made(...edits));
      return [...linearityIssues(steps), ...linearityWarnings(steps), ...settingNotes(steps)].map((issue) => issue.message);
    };
    const inside = flatten(made(addStep(standard.step, { column: 0, row: 0 })));
    assert.deepEqual([...linearityIssues(inside), ...linearityWarnings(inside), ...settingNotes(inside)], [], standard.id);
    const linear = said("linear");
    const stretched = said("stretched");
    assert.ok(linear.length === 0 || stretched.length === 0, `${standard.id}: ${[...linear, ...stretched].join("; ")}`);
  }
});

test("the tools that make a mask are known: what they give is black and white by its nature", () => {
  for (const tool of ["tool_app_lightnessmask", "tool_app_backgroundmask"]) assert.ok(makesMask(tool), tool);
  for (const tool of ["tool_siril_ght", "tool_siril_pm", "tool_app_composite", "tool_siril_starnet", ""]) assert.ok(!makesMask(tool), tool);
});
