import assert from "node:assert/strict";
import { test } from "node:test";
import {
  defaultFilters,
  FILTER_KINDS,
  FILTER_PART_LABELS,
  FILTER_PARTS,
  filterOfKind,
  guessKind,
  isFilterPart,
  isUserFilter,
  isUserFilters,
  isUserSensor,
  kindOf,
  NO_SENSOR,
  type UserFilter,
} from "../src/filters.ts";
import { defaultSettings } from "../src/settings.ts";
import { addStep as addStepOfSpan, EditError, groupSteps, promoteSetting, setPromoted, type NewStep } from "../src/workflow/edit.ts";
import type { CompositeStep } from "../src/workflow/graph.ts";
import type { NodeId } from "../src/workflow/ids.ts";
import { dependsOnFilter, filterPartsFor, promotedNames, promotedSettings } from "../src/workflow/promoted.ts";
import { standardWorkflows } from "../src/workflow/standard.ts";
import { emptyWorkflow, isWorkflow, type ReadonlyWorkflow } from "../src/workflow/workflow.ts";

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

test("a new installation has a broadband set and 3 nm narrowband filters, and each name once", () => {
  const filters = defaultFilters();
  assert.deepEqual(
    filters.map((filter) => filter.name),
    ["L", "R", "G", "B", "S", "H", "O"],
  );
  assert.deepEqual(
    filters.filter((filter) => filter.narrowband).map((filter) => [filter.name, filter.wavelength, filter.bandwidth]),
    [
      ["S", 671.6, 3],
      ["H", 656.3, 3],
      ["O", 500.7, 3],
    ],
  );
  // none is named in Siril's database of filters until the user names it
  assert.deepEqual(
    filters.map((filter) => filter.spccName),
    ["", "", "", "", "", "", ""],
  );
  assert.deepEqual(defaultSettings().filters, filters);
  assert.deepEqual(isUserFilters.getErrors([...filters, { ...filters[0], wavelength: 600 }], "filters"), [
    'filters has more than one filter called "L"',
  ]);
  // every part of a filter has to be said, and its name is not empty
  assert.deepEqual(isUserFilters.getErrors([{ name: "X", wavelength: 1, bandwidth: 1, narrowband: true }], "filters"), [
    "filters[0].spccName is missing",
  ]);
  assert.equal(isUserFilter({ name: "", wavelength: 1, bandwidth: 1, narrowband: true, spccName: "" }), false);
  assert.equal(isUserFilter({ name: "X", wavelength: 1, bandwidth: 1, narrowband: true, spccName: "Astronomik Deep-Sky R" }), true);
});

test("a filter has five parts, each with a name to pick it by; a sensor is what Siril calls it and whether it is a colour one", () => {
  assert.deepEqual(FILTER_PARTS, ["name", "wavelength", "bandwidth", "narrowband", "spccName"]);
  assert.deepEqual(Object.keys(FILTER_PART_LABELS), [...FILTER_PARTS]);
  for (const part of FILTER_PARTS) assert.equal(isFilterPart(part), true);
  assert.equal(isFilterPart("curve"), false);
  for (const filter of defaultFilters()) assert.deepEqual(Object.keys(filter), [...FILTER_PARTS]);
  assert.deepEqual(NO_SENSOR, { spccName: "", colour: false });
  assert.equal(isUserSensor({ spccName: "ZWO ASI2600MM", colour: false }), true);
  assert.equal(isUserSensor({ spccName: "ZWO ASI2600MM" }), false);
});

/** A workflow with the standard blocks named in it, side by side, as node_1, node_2… */
function withBlocks(...ids: string[]): ReadonlyWorkflow {
  let workflow: ReadonlyWorkflow = emptyWorkflow();
  for (const [column, id] of ids.entries()) {
    const block = standardWorkflows().find((standard) => standard.id === id);
    assert.ok(block, `there is no ${id}`);
    workflow = addStep(block.step, { column, row: 0 })(workflow).workflow;
  }
  return workflow;
}

function composite(workflow: ReadonlyWorkflow, id: NodeId): CompositeStep {
  const step = workflow.graph.nodes[id];
  assert.ok(step?.tool === "tool_app_composite");
  return step as CompositeStep;
}

const filterOf = (workflow: ReadonlyWorkflow, id: NodeId, filters = defaultFilters()) => {
  const setting = promotedSettings(composite(workflow, id).params, filters).find((candidate) => candidate.filter);
  assert.ok(setting?.field.type === "enum");
  return { index: setting.index, value: setting.value, offered: setting.field.options.map((option) => option.value) };
};

const ALL = ["L", "R", "G", "B", "S", "H", "O"];

test("the filter choice of the Channel block offers the user's filters, shows the one its steps are set for, and sets them all", () => {
  const workflow = withBlocks("standard_channel");
  const filters = defaultFilters();
  // the block starts out set for the frames whose FILTER header says "L"
  assert.deepEqual(filterOf(workflow, "node_1"), { index: 0, value: "L", offered: ALL });
  // without the user's filters it is as valid, and offers nothing
  assert.deepEqual(filterOf(workflow, "node_1", []), { index: 0, value: undefined, offered: [] });

  const result = setPromoted("node_1", 0, "O", filters)(workflow);
  assert.equal(result.label, "Change Filter");
  assert.deepEqual(isWorkflow.getErrors(result.workflow), []);
  const inside = composite(result.workflow, "node_1").params.graph.nodes;
  const held = (node: NodeId, field: string): unknown => {
    const params: Readonly<Record<string, unknown>> = { ...inside[node]?.params };
    return params[field];
  };
  // both the lights and the flats are picked by it, and nothing else of the steps changed
  assert.equal(held("node_light_frames", "filter"), "O");
  assert.equal(held("node_flat_frames", "filter"), "O");
  assert.equal(held("node_light_frames", "imageType"), "Light");
  assert.equal(held("node_flat_frames", "imageType"), "Flat");
  assert.equal(filterOf(result.workflow, "node_1").value, "O");
  assert.equal(setPromoted("node_1", 0, "O", filters)(result.workflow).workflow, result.workflow); // nothing to change

  // a filter of the user's own: the steps hold what none of the default filters has, until it is in the settings
  const more: UserFilter[] = [...filters, { name: "Ha7", wavelength: 656.3, bandwidth: 7, narrowband: true, spccName: "" }];
  const set = setPromoted("node_1", 0, "Ha7", more)(workflow).workflow;
  assert.equal(filterOf(set, "node_1").value, undefined);
  assert.deepEqual(filterOf(set, "node_1", more), { index: 0, value: "Ha7", offered: [...ALL, "Ha7"] });

  assert.throws(
    () => setPromoted("node_1", 0, "X", filters)(workflow),
    /choosing one of the filters in the app's settings.*"L", "R", "G", "B", "S", "H", "O".*got "X"/,
  );
  assert.throws(() => setPromoted("node_1", 0, "H")(workflow), /there is none/);
});

test("one filter choice on a composite sets the Channel blocks inside, through their own", () => {
  const filters = defaultFilters();
  // two channels, the second set for Hα
  const two = setPromoted("node_2", 0, "H", filters)(withBlocks("standard_channel", "standard_channel")).workflow;
  const grouped = groupSteps(["node_1", "node_2"])(two).workflow;
  const [outer] = Object.keys(grouped.graph.nodes) as NodeId[];
  assert.ok(outer);
  const inner = Object.keys(composite(grouped, outer).params.graph.nodes) as NodeId[];
  const filterWithin = (workflow: ReadonlyWorkflow, id: NodeId) => {
    const step = composite(workflow, outer).params.graph.nodes[id];
    assert.ok(step?.tool === "tool_app_composite");
    return filterOf({ ...workflow, graph: { nodes: { node_1: step }, edges: {} } }, "node_1").value;
  };
  const [first, second] = inner.filter((id) => composite(grouped, outer).params.graph.nodes[id]?.tool === "tool_app_composite");
  assert.ok(first && second);
  const [luminance, hydrogen] = filterWithin(grouped, first) === "L" ? [first, second] : [second, first];
  assert.equal(filterWithin(grouped, luminance), "L");
  assert.equal(filterWithin(grouped, hydrogen), "H");

  // the filter choice of a block inside is shown as one outside, whether or not that is said
  let workflow = promoteSetting(outer, { node: luminance, field: "Filter" }, "Filter")(grouped).workflow;
  workflow = promoteSetting(outer, { node: hydrogen, field: "Filter", of: "filter" }, "Filter")(workflow).workflow;
  assert.deepEqual(isWorkflow.getErrors(workflow), []);
  assert.deepEqual(composite(workflow, outer).params.promoted, [
    {
      label: "Filter",
      targets: [
        { node: luminance, field: "Filter", of: "filter" },
        { node: hydrogen, field: "Filter", of: "filter" },
      ],
    },
  ]);
  // one channel is set for "L" and the other for "H": no one filter is both
  assert.deepEqual(filterOf(workflow, outer), { index: 0, value: undefined, offered: ALL });

  const chosen = setPromoted(outer, 0, "O", filters)(workflow).workflow;
  assert.deepEqual(isWorkflow.getErrors(chosen), []);
  assert.equal(filterOf(chosen, outer).value, "O");
  assert.equal(filterWithin(chosen, luminance), "O");
  assert.equal(filterWithin(chosen, hydrogen), "O");

  // a part of the filter goes only where it can be held, and a plain setting does not join a filter choice
  assert.throws(
    () => promoteSetting(outer, { node: luminance, field: "Dark temperature tolerance (°C)", of: "name" }, "Filter")(workflow),
    EditError,
  );
  const plain = promoteSetting(outer, { node: luminance, field: "Dark library folder" }, "Filter")(workflow).workflow;
  assert.deepEqual(
    composite(plain, outer).params.promoted.map((promoted) => [promoted.label, promoted.targets.length]),
    [
      ["Filter", 2],
      ["Filter (2)", 1],
    ],
  );
});

test("a setting known to depend on the filter is part of a filter choice when it is shown, unless it is said not to be", () => {
  const workflow = withBlocks("standard_channel");
  const shown = (document: ReadonlyWorkflow) =>
    composite(document, "node_1").params.promoted.filter((promoted) => promoted.targets.length > 0);
  const lights: NodeId = "node_light_frames";
  const flats = { node: "node_flat_frames" as NodeId, field: "filter" };
  assert.equal(dependsOnFilter("tool_app_select", "filter"), true);
  assert.equal(dependsOnFilter("tool_app_select", "imageType"), false);
  assert.equal(dependsOnFilter("tool_app_files", "filter"), false);

  const hidden = promoteSetting("node_1", flats, undefined)(workflow).workflow;
  assert.deepEqual(shown(hidden)[0], { label: "Filter", targets: [{ node: lights, field: "filter", of: "name" }] });
  assert.deepEqual([...promotedNames(composite(hidden, "node_1").params).values()][0], { name: "Filter", linked: 1, of: "name" });

  // shown with no name and nothing said: it is called Filter, takes the name, and so joins the filter choice there is
  const again = promoteSetting("node_1", flats, "")(hidden).workflow;
  assert.deepEqual(shown(again)[0], {
    label: "Filter",
    targets: [
      { node: lights, field: "filter", of: "name" },
      { ...flats, of: "name" },
    ],
  });
  // renamed, it keeps what it takes, and is a filter choice of its own
  const renamed = promoteSetting("node_1", flats, "Flats' filter")(again).workflow;
  assert.deepEqual(shown(renamed).at(-1), { label: "Flats' filter", targets: [{ ...flats, of: "name" }] });
  assert.equal(filterOf(renamed, "node_1").value, "L");
  // said not to be part of a filter choice, it is a setting like any other, under the name its field has
  const plain = promoteSetting("node_1", flats, "", null)(hidden).workflow;
  assert.deepEqual(shown(plain).at(-1), { label: "Filter (FILTER; empty = any)", targets: [flats] });
  assert.deepEqual(isWorkflow.getErrors(plain), []);
  // and made part of one after all, by what it is said to take; a part it cannot hold is refused
  const taken = promoteSetting("node_1", flats, "Filter", "spccName")(plain).workflow;
  assert.deepEqual(shown(taken)[0]?.targets.at(-1), { ...flats, of: "spccName" });
  assert.throws(() => promoteSetting("node_1", flats, "Filter", "wavelength")(plain), /a setting of type string cannot hold/);
  // a setting that nothing is known of is plain unless it is said to take a part
  const type = { node: lights, field: "imageType" };
  const other = promoteSetting("node_1", type, "")(workflow).workflow;
  assert.deepEqual(shown(other).at(-1), { label: "Image type (IMAGETYP; empty = any)", targets: [type] });
  assert.deepEqual(filterPartsFor({ type: "number", label: "x", integer: false, default: 0 }), ["wavelength", "bandwidth"]);
  assert.deepEqual(filterPartsFor({ type: "string", label: "x", default: "" }), ["name", "spccName"]);
  assert.deepEqual(filterPartsFor({ type: "boolean", label: "x", default: false }), ["narrowband"]);
  assert.deepEqual(filterPartsFor({ type: "enum", label: "x", options: [{ value: "a", label: "A" }], default: "a" }), []);
});

test("a filter choice sets each setting from the part of the filter it takes: a wavelength, a bandwidth, whether it is narrowband", () => {
  // a colour calibration step inside a composite, its red filter's settings shown as one filter choice
  let workflow: ReadonlyWorkflow = addStep("tool_siril_spcc", { column: 0, row: 0 })(emptyWorkflow()).workflow;
  workflow = addStep("tool_siril_subsky", { column: 1, row: 0 })(workflow).workflow;
  workflow = groupSteps(["node_1", "node_2"])(workflow).workflow;
  const [outer] = Object.keys(workflow.graph.nodes) as NodeId[];
  assert.ok(outer);
  const [inner] = Object.entries(composite(workflow, outer).params.graph.nodes)
    .filter(([, node]) => node.tool === "tool_siril_spcc")
    .map(([id]) => id as NodeId);
  assert.ok(inner);
  for (const [field, of] of [
    ["redWavelength", "wavelength"],
    ["redBandwidth", "bandwidth"],
    ["narrowband", "narrowband"],
    ["redFilter", "spccName"],
  ] as const) {
    workflow = promoteSetting(outer, { node: inner, field }, "Red filter", of)(workflow).workflow;
  }
  assert.deepEqual(isWorkflow.getErrors(workflow), []);
  const filters: UserFilter[] = [
    { name: "H", wavelength: 656.3, bandwidth: 3, narrowband: true, spccName: "Antlia 3nm Ha" },
    { name: "R", wavelength: 640, bandwidth: 100, narrowband: false, spccName: "Astronomik Deep-Sky R" },
  ];
  assert.deepEqual(filterOf(workflow, outer, filters), { index: 0, value: undefined, offered: ["H", "R"] });
  const chosen = setPromoted(outer, 0, "H", filters)(workflow).workflow;
  const params: Readonly<Record<string, unknown>> = { ...composite(chosen, outer).params.graph.nodes[inner]?.params };
  assert.deepEqual(
    [params["redWavelength"], params["redBandwidth"], params["narrowband"], params["redFilter"]],
    [656.3, 3, true, "Antlia 3nm Ha"],
  );
  assert.equal(filterOf(chosen, outer, filters).value, "H");
  // the same values in another filter's name are that filter: nothing but the values is kept
  assert.equal(filterOf(chosen, outer, [{ ...filters[0], name: "Hα" } as UserFilter]).value, "Hα");
});

test("the kinds of filter fill in what a filter needs; a name in a header says which kind it most likely is", () => {
  // the default filters are of the named kinds
  assert.deepEqual(defaultFilters().map(kindOf), ["L", "R", "G", "B", "SII", "Ha", "OIII"]);
  assert.deepEqual(filterOfKind("Ha 3nm", "Ha"), { name: "Ha 3nm", wavelength: 656.3, bandwidth: 3, narrowband: true, spccName: "" });
  assert.equal(filterOfKind("Ha", "Ha", 7).bandwidth, 7);
  assert.equal(filterOfKind("L", "L", 7).bandwidth, 300); // (a broadband filter keeps its kind's)
  assert.equal(kindOf({ ...filterOfKind("CH4", "narrowband"), wavelength: 889 }), "narrowband");
  assert.equal(kindOf(filterOfKind("Clear", "broadband")), "broadband");
  const guesses = [
    "Ha",
    "H-alpha",
    "Halpha 3nm",
    "OIII",
    "O3",
    "SII 6.5nm",
    "S",
    "Lum",
    "L",
    "Red",
    "G",
    "Blue",
    "UV/IR Cut",
    "Dark",
    "CH4",
  ];
  assert.deepEqual(guesses.map(guessKind), [
    "Ha",
    "Ha",
    "Ha",
    "OIII",
    "OIII",
    "SII",
    "SII",
    "L",
    "L",
    "R",
    "G",
    "B",
    "L",
    undefined,
    undefined,
  ]);
  for (const kind of FILTER_KINDS) assert.equal(isUserFilter(filterOfKind("x", kind.id)), true);
});
