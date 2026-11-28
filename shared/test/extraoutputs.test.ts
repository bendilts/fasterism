// Steps with more than one output (tool/outputs.ts): which ports a step is asked for, what that changes of its
// fingerprint, and what the workflow says of the images on those ports.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fingerprints, keyedParams } from "../src/execution/fingerprint.ts";
import { linearities, linearityOn, pictureKindOn } from "../src/execution/linearity.ts";
import { flatten, shownOn, sourcesBehind } from "../src/execution/plan.ts";
import { extrasMade } from "../src/tool/outputs.ts";
import { assertValid } from "../src/validator.ts";
import { parseWorkflow } from "../src/workflow/file.ts";
import { newStep } from "../src/workflow/graph.ts";
import { standardWorkflows } from "../src/workflow/standard.ts";
import { emptyWorkflow, isWorkflow, type Workflow } from "../src/workflow/workflow.ts";

type Edges = Workflow["graph"]["edges"];

/**
 * Files → Pick one frame → StarXTerminator (whose stars are made only for a line) and → StarNet (whose stars are
 * made always), and a Gaussian blur and a Lightness mask to connect to them.
 */
function workflow(edges: Edges = {}, linearity: "linear" | "stretched" | "unknown" = "unknown"): Workflow {
  const result = {
    ...emptyWorkflow(),
    graph: {
      nodes: {
        node_files: { tool: "tool_app_files", params: { path: "", glob: "*", recursive: true, linearity } },
        node_pick: newStep("tool_app_pick"),
        node_sxt: newStep("tool_app_starxterminator"),
        node_starnet: newStep("tool_siril_starnet"),
        node_blur: newStep("tool_siril_gauss"),
        node_mask: newStep("tool_app_lightnessmask"),
      },
      edges: {
        edge_1: { from: { node: "node_files", port: "out_files" }, to: { node: "node_pick", port: "in_files" } },
        edge_2: { from: { node: "node_pick", port: "out_image" }, to: { node: "node_sxt", port: "in_image" } },
        edge_3: { from: { node: "node_pick", port: "out_image" }, to: { node: "node_starnet", port: "in_image" } },
        ...edges,
      },
    },
    layout: {
      columns: ["col_1", "col_2", "col_3", "col_4"],
      rows: ["row_1", "row_2"],
      cells: {
        col_1: { row_1: "node_files" },
        col_2: { row_1: "node_pick" },
        col_3: { row_1: "node_sxt", row_2: "node_starnet" },
        col_4: { row_1: "node_blur", row_2: "node_mask" },
      },
    },
  };
  // (a step as it would have been saved: through JSON, and read as a file is)
  const data: unknown = JSON.parse(JSON.stringify(result));
  assertValid(isWorkflow, data, "workflow");
  return data;
}
const line = (
  port: `out_${string}`,
  to: `node_${string}`,
  into: `in_${string}` = "in_image",
  from: `node_${string}` = "node_sxt",
): Edges => {
  const id: `edge_${string}` = `edge_${from}_${port}_${to}`;
  return { [id]: { from: { node: from, port }, to: { node: to, port: into } } };
};

test("a step is asked for the outputs a line leaves", () => {
  const steps = flatten(workflow({ ...line("out_stars", "node_mask"), ...line("out_image", "node_blur") }));
  assert.deepEqual(steps.get("node_sxt")?.read, ["out_image", "out_stars"]);
  assert.deepEqual(steps.get("node_mask")?.read, []);
  assert.deepEqual(steps.get("node_starnet")?.read, []);
  // two lines from one port ask for it once
  const twice = flatten(workflow({ ...line("out_stars", "node_mask"), ...line("out_stars", "node_blur") }));
  assert.deepEqual(twice.get("node_sxt")?.read, ["out_stars"]);
});

test("a line from an output made only for a line makes the step another step; any other line does not", () => {
  const alone = fingerprints(flatten(workflow()));
  const result = fingerprints(flatten(workflow(line("out_image", "node_mask"))));
  const stars = fingerprints(flatten(workflow(line("out_stars", "node_mask"))));
  // what the result feeds is downstream, as always
  assert.equal(result.get("node_sxt"), alone.get("node_sxt"));
  // the stars are made only for a line: the step then makes more
  assert.notEqual(stars.get("node_sxt"), alone.get("node_sxt"));
  // (and nothing upstream or beside it changes)
  assert.equal(stars.get("node_pick"), alone.get("node_pick"));
  assert.equal(stars.get("node_starnet"), alone.get("node_starnet"));
  // and so are StarNet's: a line from its stars makes it another step, one from the result does not
  const starnet = fingerprints(flatten(workflow(line("out_stars", "node_mask", "in_image", "node_starnet"))));
  assert.notEqual(starnet.get("node_starnet"), alone.get("node_starnet"));
  const starless = fingerprints(flatten(workflow(line("out_image", "node_mask", "in_image", "node_starnet"))));
  assert.equal(starless.get("node_starnet"), alone.get("node_starnet"));
  // what is downstream of the stars is another step than what is downstream of the starless image
  assert.notEqual(stars.get("node_mask"), result.get("node_mask"));
});

test("which extras a step makes follows from the lines that leave it", () => {
  const steps = flatten(workflow({ ...line("out_stars", "node_mask"), ...line("out_image", "node_blur") }));
  const made = (id: string): string[] => {
    const step = steps.get(id);
    assert.ok(step);
    return extrasMade(step.tool.id, step.read ?? []).map((extra) => extra.port);
  };
  assert.deepEqual(made("node_sxt"), ["out_stars"]);
  assert.deepEqual(made("node_starnet"), []);
  assert.deepEqual(made("node_blur"), []);
  const unread = flatten(workflow()).get("node_sxt");
  assert.ok(unread);
  assert.deepEqual(extrasMade(unread.tool.id, unread.read ?? []), []);
});

test("an extra output leaves a composite through an Output step like any output, and is what that shows", () => {
  const inner = workflow();
  delete inner.graph.nodes["node_blur"];
  inner.graph.nodes["node_out"] = newStep("tool_app_output");
  inner.layout.cells["col_4"] = { row_1: "node_out", row_2: "node_mask" };
  inner.graph.edges = { ...inner.graph.edges, ...line("out_stars", "node_out", "in_value") };
  const document = {
    ...emptyWorkflow(),
    graph: {
      nodes: { node_c: { tool: "tool_app_composite", params: { graph: inner.graph, layout: inner.layout, promoted: [] } } },
      edges: {},
    },
    layout: { columns: ["col_1"], rows: ["row_1"], cells: { col_1: { row_1: "node_c" } } },
  };
  const data: unknown = JSON.parse(JSON.stringify(document));
  assertValid(isWorkflow, data, "workflow");
  // the line to the Output step is a line from the stars: they are made
  assert.deepEqual(flatten(data).get("node_c/node_sxt")?.read, ["out_stars"]);
  assert.deepEqual(shownOn(data, ["node_c", "node_out"]).image, { step: "node_c/node_sxt", port: "out_stars" });
  assert.deepEqual(sourcesBehind(data, ["node_c"], "out_out"), [{ step: "node_c/node_sxt", port: "out_stars" }]);
});

/** Files saying `linearity` → Stack of the set, and → Pick one frame → the star removers; and a StarNet step given the set itself, run over it. */
function pictureWorkflow(linearity: "linear" | "stretched" | "unknown"): Workflow {
  const document = workflow({}, linearity);
  document.graph.edges = {
    ...document.graph.edges,
    edge_stack: { from: { node: "node_files", port: "out_files" }, to: { node: "node_stack", port: "in_frames" } },
    edge_each: { from: { node: "node_files", port: "out_files" }, to: { node: "node_each", port: "in_image" } },
  };
  document.graph.nodes["node_stack"] = newStep("tool_app_stack");
  document.graph.nodes["node_each"] = newStep("tool_siril_starnet");
  document.layout.cells["col_4"] = { ...document.layout.cells["col_4"], row_3: "node_stack", row_4: "node_each" };
  document.layout.rows.push("row_3", "row_4");
  const data: unknown = JSON.parse(JSON.stringify(document));
  assertValid(isWorkflow, data, "workflow");
  return data;
}

test("an extra output that is a mask or a map is of no kind; the stars are of the kind of the result", () => {
  const steps = flatten(pictureWorkflow("stretched"));
  const kinds = linearities(steps);
  assert.equal(kinds.get("node_sxt"), "stretched");
  assert.equal(linearityOn(steps, kinds, { step: "node_sxt", port: "out_stars" }), "stretched");
  assert.equal(linearityOn(steps, kinds, { step: "node_starnet", port: "out_stars" }), "stretched");
  // a stack is linear whatever it is made of, and its rejection maps are no image to be of a kind
  assert.equal(kinds.get("node_stack"), "linear");
  assert.equal(linearityOn(steps, kinds, { step: "node_stack", port: "out_image" }), "linear");
  assert.equal(linearityOn(steps, kinds, { step: "node_stack", port: "out_rejection_low" }), "unknown");
  assert.equal(linearityOn(steps, kinds, { step: "node_stack", port: "out_rejection_high" }), "unknown");
  // a step nothing is known of
  assert.equal(linearityOn(steps, kinds, { step: "node_x", port: "out_image" }), "unknown");
});

test("the picture of a map is shown as it is; the stars follow the image", () => {
  const steps = flatten(pictureWorkflow("linear"));
  const kinds = linearities(steps);
  const picture = (step: string, port: `out_${string}`) => pictureKindOn(steps, kinds, { step, port });
  // a linear step: its rejection maps are 0–1 data, not stretched; its image is
  assert.equal(picture("node_stack", "out_image"), "linear");
  assert.equal(picture("node_stack", "out_rejection_low"), "stretched");
  assert.equal(picture("node_stack", "out_rejection_high"), "stretched");
  // the stars follow the image
  assert.equal(picture("node_sxt", "out_image"), "linear");
  assert.equal(picture("node_sxt", "out_stars"), "linear");
  assert.equal(picture("node_starnet", "out_stars"), "linear");
  // and so do the outputs of a step run over a set
  assert.equal(steps.get("node_each")?.mapped, "in_image");
  assert.equal(picture("node_each", "out_stars"), "linear");
});

test("the workflow's word on what its images are still says what the pictures of the image and the stars are", () => {
  for (const linearity of ["stretched", "unknown"] as const) {
    const steps = flatten(pictureWorkflow(linearity));
    const kinds = linearities(steps);
    const picture = (step: string, port: `out_${string}`) => pictureKindOn(steps, kinds, { step, port });
    assert.equal(picture("node_sxt", "out_image"), linearity, linearity);
    assert.equal(picture("node_sxt", "out_stars"), linearity, linearity);
    assert.equal(picture("node_each", "out_stars"), linearity, linearity);
    // a map is shown as it is whatever the image is
    assert.equal(picture("node_stack", "out_rejection_low"), "stretched", linearity);
  }
  // a step the workflow knows nothing of says nothing of its pictures either
  assert.equal(pictureKindOn(new Map(), new Map(), { step: "node_x", port: "out_rejection_low" }), "unknown");
});

test("the standard workflows load as they were and make nothing for a line (their maps stay off)", () => {
  for (const standard of standardWorkflows()) {
    const document = {
      ...emptyWorkflow(),
      graph: { nodes: { node_s: standard.step }, edges: {} },
      layout: { columns: ["col_1"], rows: ["row_1"], cells: { col_1: { row_1: "node_s" } } },
    };
    const text = JSON.stringify(document);
    assert.deepEqual(parseWorkflow(text), JSON.parse(text), standard.id);
    for (const step of flatten(parseWorkflow(text)).values()) {
      const made = extrasMade(step.tool.id, step.read ?? []);
      assert.deepEqual(
        made.filter((extra) => extra.made === "read").map((extra) => extra.port),
        [],
        `${standard.id}: ${step.label}`,
      );
    }
  }
});

test("the settings of a step identify it as they are: no tool has gained a setting that is left out", () => {
  for (const [tool, params] of [
    ["tool_app_stack", { rejection: "winsorized" }],
    ["tool_siril_starnet", { stretch: true, upscale: false, stride: 256 }],
    ["tool_app_files", {}],
  ] as const) {
    // (the same object: nothing is copied where nothing is left out)
    assert.equal(keyedParams(tool, params), params);
  }
});
