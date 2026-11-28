import assert from "node:assert/strict";
import { test } from "node:test";
import { JPEG } from "../src/tool/custom.ts";
import { defaultParams, type SirilTool } from "../src/tool/definition.ts";
import { fieldValidator, isFieldDefinition, sliderEnds, type FieldDefinition } from "../src/tool/field.ts";
import { fieldTools, sirilTools, toolById } from "../src/tool/registry.ts";
import {
  arrange,
  arrangementOf,
  changedCount,
  COMMON_HIDDEN,
  controlProblems,
  describeCondition,
  everything,
  holds,
  layOut,
  layoutOf,
  layoutProblems,
  NOT_APPLICABLE,
  NOT_SHOWN,
  OTHER_SETTINGS,
  processControls,
  processLayout,
  shownField,
  shownFields,
  UNARRANGED_SHOWN,
  type ProcessLayout,
} from "../src/tool/layout.ts";
import { PROCESS_CONTROLS, PROCESS_LAYOUTS, TOOL_LAYOUTS } from "../src/tool/layouts.ts";

const number = (label: string, fallback = 0): FieldDefinition => ({ type: "number", label, integer: false, default: fallback });
const flag = (label: string, fallback = false): FieldDefinition => ({ type: "boolean", label, default: fallback });

/** Two of the settings hidden in every Siril tool that has them (layout.ts), with why; fewer if there are fewer. */
const COMMON = Object.entries(COMMON_HIDDEN).slice(0, 2);
const COMMON_IDS = COMMON.map(([id]) => id);

// A stack in small: a choice that decides which thresholds apply, a switch with a setting behind it,
// something the app sets, something for the machine, and a setting the layout does not know.
const FIELDS: Readonly<Record<string, FieldDefinition>> = {
  hints: { type: "string", label: "Hints", default: "" },
  rejection: {
    type: "enum",
    label: "Rejection",
    options: ["none", "sigma", "generalized"].map((value) => ({ value, label: value })),
    default: "none",
  },
  sigmaLow: number("Sigma low", 4),
  sigmaHigh: number("Sigma high", 3),
  esdAlpha: number("ESD alpha", 0.05),
  useRegion: flag("Use a region"),
  regionX0: number("Region x0"),
  outputDirectory: { type: "string", label: "Output directory", chooser: "directory", default: "" },
  ...Object.fromEntries(COMMON_IDS.map((id) => [id, flag(`Hidden in every tool (${id})`)])),
  brandNew: flag("Brand new"),
};
const LAYOUT: ProcessLayout = {
  essential: ["rejection", "sigmaHigh", "esdAlpha", "notInThisVersion"],
  groups: {
    "Pixel rejection": ["rejection", "sigmaLow", "sigmaHigh", "esdAlpha", "goneToo"],
    "Region of interest": ["useRegion", "regionX0"],
    "Format hints": ["hints"],
    "Output files": ["outputDirectory"],
  },
  hidden: { app: ["outputDirectory", "neverWas"] },
  when: {
    sigmaLow: { field: "rejection", is: ["sigma"] },
    sigmaHigh: { field: "rejection", is: ["sigma"] },
    esdAlpha: { field: "rejection", is: ["generalized"] },
    regionX0: [
      { field: "useRegion", is: [true] },
      { field: "notInThisVersion", is: [true] },
    ],
    hints: { field: "rejection", not: ["none"] },
  },
};
const ids = (list: readonly { readonly id: string }[]): string[] => list.map((entry) => entry.id);
const laidOut = (params: Record<string, unknown> = {}) => layOut(arrange(FIELDS, LAYOUT, true), params, FIELDS);

test("an arrangement puts every setting in exactly one place: essential, a group, or hidden", () => {
  const arrangement = arrange(FIELDS, LAYOUT, true);
  assert.equal(arrangement.arranged, true);
  // in the layout's order, not the tool's; an id the tool does not have is passed over
  assert.deepEqual(ids(arrangement.essentials), ["rejection", "sigmaHigh", "esdAlpha"]);
  // a group lists its section as the dialog has it: what is essential or hidden is shown there and not here
  assert.deepEqual(
    arrangement.groups.map((group) => [group.title, ids(group.fields)]),
    [
      ["Pixel rejection", ["sigmaLow"]],
      ["Region of interest", ["useRegion", "regionX0"]],
      ["Format hints", ["hints"]],
      // a setting the layout does not name is not lost
      [OTHER_SETTINGS, ["brandNew"]],
    ],
  );
  // the layout's own, and what is hidden in every Siril tool; in the tool's order
  assert.deepEqual(
    arrangement.hidden.map((entry) => [entry.id, entry.reason]),
    [["outputDirectory", "app"], ...COMMON],
  );
  const all = [...ids(arrangement.essentials), ...arrangement.groups.flatMap((group) => ids(group.fields)), ...ids(arrangement.hidden)];
  assert.deepEqual([...all].sort(), Object.keys(FIELDS).sort());
  assert.equal(new Set(all).size, all.length);
  // a condition on a setting the tool does not have cannot be judged, and is dropped
  assert.deepEqual(arrangement.groups[1]?.fields[1]?.when, [{ field: "useRegion", is: [true] }]);
});

test("a tool with no layout shows its first settings and keeps the rest as one untitled group", () => {
  const many = Object.fromEntries(Array.from({ length: 11 }, (_, index) => [`f${index}`, number(`F ${index}`)]));
  const everywhere = Object.fromEntries(COMMON_IDS.slice(0, 1).map((id) => [id, flag("Hidden in every tool")]));
  const plain = arrange({ ...everywhere, ...many }, undefined, true);
  assert.equal(plain.arranged, false);
  assert.equal(plain.essentials.length, UNARRANGED_SHOWN);
  assert.deepEqual(ids(plain.essentials).slice(0, 2), ["f0", "f1"]);
  assert.deepEqual(
    plain.groups.map((group) => [group.title, ids(group.fields)]),
    [["", ["f8", "f9", "f10"]]],
  );
  assert.deepEqual(ids(plain.hidden), Object.keys(everywhere));
  // one of this app's own tools hides nothing, whatever its settings are called
  assert.deepEqual(arrange(everywhere, undefined).hidden, []);
  assert.deepEqual(ids(layoutOf(JPEG, defaultParams(JPEG)).visible), Object.keys(JPEG.fields));
  assert.deepEqual(arrange({}, undefined, true), { arranged: false, essentials: [], groups: [], hidden: [] });
});

test("a setting is shown only while what it depends on has the value it needs", () => {
  const none = laidOut();
  assert.deepEqual(ids(none.essentials), ["rejection"]);
  assert.deepEqual(
    none.groups.map((group) => [group.title, ids(group.fields)]),
    [
      ["Region of interest", ["useRegion"]],
      [OTHER_SETTINGS, ["brandNew"]],
    ],
  );
  assert.deepEqual(ids(none.visible), ["rejection", "useRegion", "brandNew"]);
  assert.deepEqual(ids(none.inapplicable), ["sigmaHigh", "esdAlpha", "sigmaLow", "regionX0", "hints"]);
  assert.equal(none.total, 9 + COMMON.length);

  const sigma = laidOut({ rejection: "sigma", useRegion: true });
  assert.deepEqual(ids(sigma.essentials), ["rejection", "sigmaHigh"]);
  assert.deepEqual(
    sigma.groups.map((group) => [group.title, ids(group.fields)]),
    [
      ["Pixel rejection", ["sigmaLow"]],
      ["Region of interest", ["useRegion", "regionX0"]],
      ["Format hints", ["hints"]],
      [OTHER_SETTINGS, ["brandNew"]],
    ],
  );
  assert.deepEqual(ids(sigma.inapplicable), ["esdAlpha"]);

  assert.deepEqual(ids(laidOut({ rejection: "generalized" }).essentials), ["rejection", "esdAlpha"]);
  // hidden whatever the values are, and never among what is shown
  for (const layout of [none, sigma]) {
    assert.deepEqual(ids(layout.hidden), ["outputDirectory", ...COMMON_IDS]);
    assert.ok(!ids(layout.visible).some((id) => ids(layout.hidden).includes(id)));
  }
});

test("a condition is judged by the value the step holds, or the default where it holds none", () => {
  assert.equal(holds({ field: "rejection", is: ["none"] }, {}, FIELDS), true);
  assert.equal(holds({ field: "rejection", is: ["none"] }, { rejection: "sigma" }, FIELDS), false);
  assert.equal(holds({ field: "rejection", not: ["none", "sigma"] }, { rejection: "sigma" }, FIELDS), false);
  assert.equal(holds({ field: "rejection", not: ["none"] }, { rejection: "sigma" }, FIELDS), true);
  assert.equal(holds({ field: "brandNew", is: [false] }, {}, FIELDS), true);
  assert.equal(holds({ field: "sigmaLow", is: [4] }, { sigmaLow: 4.5 }, FIELDS), false);
  // nothing can be said of a setting that is not there
  assert.equal(holds({ field: "gone", is: [true] }, {}, FIELDS), true);
  assert.equal(describeCondition({ field: "rejection", is: ["sigma", "generalized"] }), 'rejection is "sigma" or "generalized"');
  assert.equal(describeCondition({ field: "useRegion", not: [false] }), "useRegion is not false");
});

test("the view that shows everything adds what does not apply and what is hidden, each under its own heading", () => {
  const layout = laidOut();
  const all = everything(layout);
  assert.deepEqual(
    all.map((group) => group.title),
    ["Region of interest", OTHER_SETTINGS, NOT_APPLICABLE, NOT_SHOWN],
  );
  assert.deepEqual(ids(all.at(-2)?.fields ?? []), ["sigmaHigh", "esdAlpha", "sigmaLow", "regionX0", "hints"]);
  assert.deepEqual(ids(all.at(-1)?.fields ?? []), ["outputDirectory", ...COMMON_IDS]);
  assert.ok(all.at(-1)?.note);
  // with the essentials, that is every setting once
  assert.deepEqual([...ids(layout.essentials), ...all.flatMap((group) => ids(group.fields))].sort(), Object.keys(FIELDS).sort());
  // nothing to add where nothing is left out
  const plain = layOut(arrange({ a: number("A") }, undefined), {}, { a: number("A") });
  assert.deepEqual(everything(plain), []);
});

test("settings away from their defaults are counted, so that a folded group can say it holds some", () => {
  const fields = Object.entries(FIELDS).map(([id, field]) => ({ id, field }));
  assert.equal(changedCount(fields, {}), 0);
  assert.equal(changedCount(fields, { rejection: "none", sigmaLow: 4, hints: "" }), 0);
  assert.equal(changedCount(fields, { rejection: "sigma", sigmaLow: 2, hints: "", unknown: 1 }), 2);
});

test("a layout's mistakes are found against the settings of its tool", () => {
  assert.deepEqual(layoutProblems(LAYOUT, FIELDS), []);
  assert.deepEqual(layoutProblems(LAYOUT, FIELDS, true), [
    "essential names `notInThisVersion`, which the process does not have",
    'the group "Pixel rejection" names `goneToo`, which the process does not have',
    "hidden.app names `neverWas`, which the process does not have",
    "the condition of `regionX0` names `notInThisVersion`, which the process does not have",
  ]);
  const wrong: ProcessLayout = {
    essential: ["rejection", "rejection", "outputDirectory"],
    groups: { A: ["sigmaLow", "useRegion"], B: ["sigmaLow"] },
    hidden: { app: ["outputDirectory"], machine: ["outputDirectory"] },
    when: {
      sigmaLow: { field: "sigmaLow", is: [1] },
      sigmaHigh: [
        { field: "useRegion", is: ["yes"] },
        { field: "rejection", is: ["Sigma"] },
      ],
      regionX0: { field: "hints", is: [3] },
    },
    labels: { rejection: { generalized: "ESD", Nope: "No" }, sigmaLow: { a: "b" } },
  };
  assert.deepEqual(layoutProblems(wrong, FIELDS, true), [
    "essential lists `rejection` more than once",
    "the groups lists `sigmaLow` more than once",
    "hidden lists `outputDirectory` more than once",
    "`outputDirectory` is both essential and hidden",
    "`sigmaLow` is conditional on itself",
    'the condition of `sigmaHigh`: `useRegion` cannot be "yes"',
    'the condition of `sigmaHigh`: `rejection` cannot be "Sigma"',
    "the condition of `regionX0`: `hints` cannot be 3",
    'labels.rejection names "Nope", which is no value of it',
    "labels names `sigmaLow`, which is not an enumeration",
  ]);
  // a value or a setting the tool has not got is no mistake where the data is merely used
  assert.deepEqual(
    layoutProblems(
      { essential: [], groups: {}, when: { sigmaHigh: { field: "rejection", is: ["Sigma"] } }, labels: wrong.labels ?? {} },
      FIELDS,
    ),
    ["labels names `sigmaLow`, which is not an enumeration"],
  );
});

const tools = new Map<string, SirilTool>(sirilTools().map((tool) => [tool.command, tool]));

test("every layout is of a Siril tool there is, and names only settings, values and ports it has, each setting once", () => {
  const problems: string[] = [];
  for (const [command, layout] of Object.entries(PROCESS_LAYOUTS)) {
    const tool = tools.get(command);
    if (!tool) {
      problems.push(`${command}: there is no Siril tool for this command`);
      continue;
    }
    const ports = [...tool.inputs, ...tool.outputs].map((port) => port.id);
    problems.push(...layoutProblems(layout, tool.fields, true, ports).map((problem) => `${command}: ${problem}`));
    if (layout.essential.length === 0) problems.push(`${command}: no essential settings`);
    for (const id of Object.keys(COMMON_HIDDEN)) {
      if (Object.values(layout.hidden ?? {}).some((list) => list.includes(id)))
        problems.push(`${command}: \`${id}\` is hidden in every tool already`);
    }
  }
  assert.deepEqual(problems, []);
});

test("the layouts leave no setting unplaced, and a new step shows the few that decide first", () => {
  for (const command of Object.keys(PROCESS_LAYOUTS)) {
    const tool = tools.get(command);
    assert.ok(tool, command);
    const arrangement = arrangementOf(tool);
    assert.equal(arrangement.arranged, true, command);
    // ("Invert mask" in a place of its own: the frame shows it, beside the mask)
    const placed = [
      ...arrangement.essentials,
      ...arrangement.groups.flatMap((group) => group.fields),
      ...arrangement.hidden,
      ...(arrangement.mask ? [arrangement.mask] : []),
    ].map((entry) => entry.id);
    assert.deepEqual([...placed].sort(), Object.keys(tool.fields).sort(), command);
    assert.deepEqual(
      arrangement.groups.filter((group) => group.title === OTHER_SETTINGS).flatMap((group) => ids(group.fields)),
      [],
      `${command} has settings in no section`,
    );
    // a new step shows something, and not the whole tool
    const shown = layoutOf(tool, defaultParams(tool));
    assert.ok(shown.essentials.length > 0 && shown.essentials.length <= 12, `${command} shows ${shown.essentials.length} settings first`);
  }
});

test("every layout of one of the app's own tools is of a tool there is, and names only settings, values and ports it has", () => {
  const problems: string[] = [];
  for (const [id, layout] of Object.entries(TOOL_LAYOUTS)) {
    const tool = fieldTools().find((candidate) => candidate.id === id);
    if (!tool || tool.kind !== "custom") {
      problems.push(`${id}: there is no tool of the app's own with this id`);
      continue;
    }
    const ports = [...tool.inputs, ...tool.outputs].map((port) => port.id);
    problems.push(...layoutProblems(layout, tool.fields, true, ports).map((problem) => `${id}: ${problem}`));
    if (layout.essential.length === 0) problems.push(`${id}: no essential settings`);
    // every setting has a place the layout names: none is left to "Other settings"
    const arrangement = arrangementOf(tool);
    assert.equal(arrangement.arranged, true, id);
    const placed = [
      ...arrangement.essentials,
      ...arrangement.groups.flatMap((group) => group.fields),
      ...arrangement.hidden,
      ...(arrangement.mask ? [arrangement.mask] : []),
    ].map((entry) => entry.id);
    assert.deepEqual([...placed].sort(), Object.keys(tool.fields).sort(), id);
    for (const group of arrangement.groups.filter((candidate) => candidate.title === OTHER_SETTINGS))
      problems.push(`${id}: ${ids(group.fields).join(", ")} in no section`);
    // (what is hidden in every Siril tool is no setting of these: nothing of theirs is hidden for it)
    assert.deepEqual(ids(arrangement.hidden), ids(arrange(tool.fields, layout, false).hidden), id);
    // a new step shows something
    assert.ok(layoutOf(tool, defaultParams(tool)).essentials.length > 0, id);
  }
  assert.deepEqual(problems, []);
});

test("a tool has a layout where one is written for it, a Siril tool by its command and another by its id; every other tool shows its settings in the order it has them", () => {
  for (const tool of fieldTools()) {
    const arrangement = arrangementOf(tool);
    const own = tool.kind === "siril" ? Object.hasOwn(PROCESS_LAYOUTS, tool.command) : Object.hasOwn(TOOL_LAYOUTS, tool.id);
    assert.equal(arrangement.arranged, own, tool.id);
    assert.equal(processLayout(tool) !== undefined, own, tool.id);
    if (own) continue;
    const listed = [...arrangement.essentials, ...arrangement.groups.flatMap((group) => group.fields)].map((entry) => entry.id);
    assert.deepEqual(
      listed,
      Object.keys(tool.fields).filter((id) => id !== arrangement.mask?.id),
      tool.id,
    );
    assert.ok(arrangement.essentials.length <= UNARRANGED_SHOWN, tool.id);
  }
  // a command is no id and an id no command: neither table is read for the other kind of tool
  for (const command of Object.keys(PROCESS_LAYOUTS)) assert.equal(Object.hasOwn(TOOL_LAYOUTS, command), false, command);
  for (const id of Object.keys(TOOL_LAYOUTS)) assert.equal(Object.hasOwn(PROCESS_LAYOUTS, id), false, id);
});

test("a tool with a mask port has “Invert mask” in a place of its own, shown while a mask arrives", () => {
  const blur = toolById("tool_siril_gauss");
  const arrangement = arrangementOf(blur);
  assert.deepEqual(arrangement.mask, {
    id: "invertMask",
    field: blur.fields.invertMask,
    when: [{ port: "in_mask", connected: true }],
  });
  assert.deepEqual(ids(arrangement.essentials), ["sigma"]);
  // not among what the step lists, and not counted
  const shown = layoutOf(blur, defaultParams(blur), new Set(["in_mask"]));
  assert.deepEqual(ids(shown.visible), ["sigma"]);
  assert.equal(shown.total, 1);
  // a tool without a mask port has none
  assert.equal(arrangementOf(toolById("tool_siril_crop")).mask, undefined);
  assert.equal(arrangementOf(JPEG).mask, undefined);
});

test("what is said of the controls of a tool without a layout names its settings, and no tool says it twice", () => {
  const problems: string[] = [];
  for (const [command, controls] of Object.entries(PROCESS_CONTROLS)) {
    if (Object.hasOwn(PROCESS_LAYOUTS, command)) problems.push(`${command} has a layout, which is where its controls are said`);
    const tool = tools.get(command);
    if (!tool) problems.push(`${command}: there is no Siril tool for this command`);
    else problems.push(...controlProblems(controls, tool.fields, true).map((problem) => `${command}: ${problem}`));
  }
  assert.deepEqual(problems, []);
  // what is wrong with such data is said: a slider for what is no number, a setting the tool has not got, an empty name
  const fields = { amount: number("Amount"), on: flag("On") };
  assert.deepEqual(controlProblems({ sliders: { on: {}, gone: {} }, names: { amount: "", gone: "Gone" } }, fields, true), [
    "sliders names `on`, which is not a number",
    "sliders names `gone`, which the process does not have",
    "names gives `amount` an empty name",
    "names names `gone`, which the process does not have",
  ]);
  assert.deepEqual(controlProblems({ sliders: { gone: {} }, names: { gone: "Gone" } }, fields), []);
});

test("a control is called what its tool's controls name it, and its definition keeps its own name", () => {
  const amount: FieldDefinition = { type: "number", label: "Noise thresholding amount", integer: false, min: 0, max: 1, default: 1 };
  const fields = { amount, other: { type: "boolean", label: "Other", default: false } } as const;
  const layout: ProcessLayout = { essential: ["amount", "other"], groups: {}, names: { amount: "Amount" }, sliders: { amount: {} } };
  const arranged = arrange(fields, layout);
  assert.deepEqual(arranged.essentials[0]?.field, { ...amount, label: "Amount", slider: {} });
  assert.deepEqual(arranged.essentials[1]?.field, fields.other);
  assert.equal(fields.amount.label, "Noise thresholding amount");
  // a tool without a layout is arranged as it was, with the controls it is given
  const plain = arrange(fields, undefined, false, { names: { amount: "Amount" } });
  assert.equal(plain.arranged, false);
  assert.equal(plain.essentials[0]?.field.label, "Amount");
  assert.deepEqual(layoutProblems({ ...layout, names: { amount: " " } }, fields), ["names gives `amount` an empty name"]);
});

test("a Siril tool's control is shown as its layout says, and its definition keeps its own name", () => {
  // the generalised hyperbolic stretch calls the sigma of its automatic black point by a shorter name
  const stretch = toolById("tool_siril_ght");
  assert.equal(PROCESS_LAYOUTS["ght"]?.names?.["blackPointSigma"], "Black point σ");
  const sigma = shownField(stretch, "blackPointSigma");
  assert.deepEqual(sigma, { ...stretch.fields.blackPointSigma, label: "Black point σ" });
  assert.notEqual(stretch.fields.blackPointSigma.label, "Black point σ");
  assert.deepEqual(shownFields(stretch)["blackPointSigma"], sigma);
  assert.deepEqual(shownFields(stretch)["symmetryPoint"], stretch.fields.symmetryPoint);
  const linear = { ...defaultParams(stretch), stretch: "linstretch", autoBlackPoint: true };
  assert.deepEqual(layoutOf(stretch, linear).essentials.find((entry) => entry.id === "blackPointSigma")?.field, sigma);
  // a tool without a layout shows its settings as they are defined, sliders and all
  const unsharp = toolById("tool_siril_unsharp");
  assert.equal(arrangementOf(unsharp).arranged, false);
  assert.equal(processControls(unsharp), undefined);
  assert.deepEqual(shownField(unsharp, "sigma"), unsharp.fields.sigma);
  assert.deepEqual(layoutOf(unsharp, defaultParams(unsharp)).essentials.find((entry) => entry.id === "sigma")?.field, unsharp.fields.sigma);
  assert.equal(shownField(unsharp, "nosuchsetting"), undefined);
  // and one of the app's own tools says nothing of its controls
  assert.equal(processControls(JPEG), undefined);
  assert.deepEqual(shownFields(JPEG), JPEG.fields);
});

test("a slider runs between its own ends where it has them, inside what the field takes", () => {
  const weight: FieldDefinition = { type: "number", label: "Weight", integer: false, slider: { min: 0, max: 4, detent: 1 }, default: 1 };
  assert.ok(isFieldDefinition(weight));
  assert.deepEqual(weight.type === "number" ? sliderEnds(weight) : undefined, { min: 0, max: 4 });
  // the value may be anything the field takes: the ends are the slider's alone
  assert.deepEqual(fieldValidator(weight).getErrors(-3), []);
  const ranged = { type: "number", label: "Sigma", integer: false, min: 0.1, max: 250, default: 2 } as const;
  assert.deepEqual(sliderEnds({ ...ranged, slider: { max: 10 } }), { min: 0.1, max: 10 });
  assert.equal(sliderEnds(ranged), undefined);
  assert.ok(!isFieldDefinition({ ...ranged, slider: { min: 0, max: 10 } }), "below what the field takes");
  assert.ok(!isFieldDefinition({ type: "number", label: "Weight", integer: false, slider: { min: 0 }, default: 1 }), "one end only");
  assert.ok(!isFieldDefinition({ ...weight, slider: { min: 0, max: 4, detent: 5 } }), "a detent beyond the ends");
  assert.ok(!isFieldDefinition({ ...weight, slider: { min: 0, max: 4, scale: "log" } }), "a logarithmic slider from 0");
});

test("every Siril tool with more settings than a step shows first has a layout", () => {
  const without = sirilTools()
    .filter((tool) => Object.keys(tool.fields).filter((id) => id !== "invertMask").length > UNARRANGED_SHOWN)
    .map((tool) => tool.command)
    .filter((command) => !Object.hasOwn(PROCESS_LAYOUTS, command));
  assert.deepEqual(without, []);
});
