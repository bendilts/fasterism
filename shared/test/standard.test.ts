import assert from "node:assert/strict";
import { test } from "node:test";
import { keyedParams } from "../src/execution/fingerprint.ts";
import { defaultFilters } from "../src/filters.ts";
import { surveyOf, surveyOfFilter } from "../src/tool/custom.ts";
import { defaultParams } from "../src/tool/definition.ts";
import { findTool } from "../src/tool/registry.ts";
import { carried } from "../src/workflow/carried.ts";
import { isStepNode } from "../src/workflow/graph.ts";
import { compositeDisplay, portsOf } from "../src/workflow/ports.ts";
import { addStep, setPromoted } from "../src/workflow/edit.ts";
import { promotedSettings } from "../src/workflow/promoted.ts";
import { standardWorkflows, unavailableStandardWorkflows } from "../src/workflow/standard.ts";
import { emptyWorkflow } from "../src/workflow/workflow.ts";

const ports = (id: string) => {
  const standard = standardWorkflows().find((workflow) => workflow.id === id);
  assert.ok(standard, `${id} is not available`);
  const { inputs, outputs } = portsOf(standard.step);
  const text = (port: { label: string; kind: string; optional?: boolean }) => `${port.label}: ${port.kind}${port.optional ? "?" : ""}`;
  return { inputs: inputs.map(text), outputs: outputs.map(text) };
};

/** A standard block, its steps, what feeds a port of one of them, and the settings of a step that differ from its tool's defaults. */
function inside(id: string) {
  const block = standardWorkflows().find((workflow) => workflow.id === id)?.step;
  assert.ok(block?.tool === "tool_app_composite", id);
  const { nodes, edges } = block.params.graph;
  const into = (node: string, port: string) =>
    Object.values(edges)
      .filter((edge) => edge.to.node === node && edge.to.port === port)
      .map((edge) => `${edge.from.node}.${edge.from.port}`);
  const changed = (node: string): Record<string, unknown> => {
    const step = nodes[node as `node_${string}`];
    assert.ok(step && step.tool !== "tool_app_composite", node);
    const tool = findTool(step.tool);
    assert.ok(tool && tool.kind !== "composite");
    const params: Readonly<Record<string, unknown>> = step.params;
    const fields: Readonly<Record<string, { readonly default?: unknown }>> = tool.fields;
    return Object.fromEntries(
      Object.entries(params).filter(([field, value]) => JSON.stringify(value) !== JSON.stringify(fields[field]?.default)),
    );
  };
  return { block, nodes, into, changed };
}

/**
 * Starless gradient removal: the background is modelled on a starless copy, on samples of its sky alone (what a
 * Background mask of the copy says is sky), and what the model took out of the copy is taken out of the image
 * that came in, stars and all.
 */
test("Starless gradient removal flattens a starless copy and takes the same gradient out of the original", () => {
  assert.deepEqual(ports("standard_starless_gradient"), {
    inputs: ["Image: file", "Sky mask: file?"],
    outputs: ["Corrected: file", "Sky mask: file"],
  });
  const { nodes, into, changed } = inside("standard_starless_gradient");
  assert.deepEqual(
    ["node_starless", "node_mask", "node_region", "node_flattened", "node_subtracted"].map((node) => nodes[node as `node_${string}`]?.tool),
    ["tool_siril_starnet", "tool_app_backgroundmask", "tool_app_coalescefile", "tool_app_backgroundmodel", "tool_siril_pm"],
  );
  assert.deepEqual(into("node_starless", "in_image"), ["node_image.out_value"]);
  assert.deepEqual(into("node_mask", "in_image"), ["node_starless.out_image"]);
  // the sky mask given (another channel's), or else the copy's own
  assert.deepEqual(into("node_region", "in_1"), ["node_given_mask.out_value"]);
  assert.deepEqual(into("node_region", "in_2"), ["node_mask.out_image"]);
  assert.deepEqual(into("node_flattened", "in_image"), ["node_starless.out_image"]);
  assert.deepEqual(into("node_flattened", "in_sky"), ["node_region.out_file"]);
  // (a spline, which follows what the flats left too: its samples are kept off the subject)
  const flattened: Readonly<Record<string, unknown>> = { ...nodes["node_flattened"]?.params };
  assert.deepEqual([flattened["model"], flattened["tolerance"]], ["spline", 6]);
  assert.deepEqual(into("node_subtracted", "in_image"), ["node_image.out_value"]);
  assert.deepEqual(into("node_subtracted", "in_i2"), ["node_starless.out_image"]);
  assert.deepEqual(into("node_subtracted", "in_i3"), ["node_flattened.out_image"]);
  assert.deepEqual(into("node_corrected", "in_value"), ["node_subtracted.out_image"]);
  assert.deepEqual(into("node_sky", "in_value"), ["node_region.out_file"]);
  // (I2 is the starless copy, I3 the same flattened: their difference is the gradient)
  assert.deepEqual(changed("node_subtracted"), { expression: "I1 - I2 + I3" });
  assert.deepEqual(changed("node_starless"), {});
});

/**
 * The Channel block: the matched darks subtracted whole, hot and cold pixels corrected from the master dark, the
 * bad subs dropped before registration (onto which the other channels register too), the frames given one sky,
 * and stacked as they are then, weighted by their noise.
 */
test("the Channel block calibrates, selects, registers, matches the sky of and stacks one filter's frames", () => {
  assert.deepEqual(ports("standard_channel"), {
    inputs: ["Lights: fileset?", "Flats: fileset?", "Reference frames: fileset?"],
    outputs: ["Stacked: file", "Selected frames: fileset"],
  });
  const { block, nodes, into } = inside("standard_channel");
  /** What a step of the block holds of some of its settings. */
  const held = (node: `node_${string}`, ...fields: string[]): unknown[] => {
    const params: Readonly<Record<string, unknown>> = { ...nodes[node]?.params };
    return fields.map((field) => params[field]);
  };
  // the masters: averaged with rejection, nothing weighted, nothing normalized but the flats (by their level)
  for (const master of ["node_master_dark", "node_master_flat_dark", "node_master_flat"] as const) {
    assert.equal(nodes[master]?.tool, "tool_app_stack", master);
    assert.deepEqual(held(master, "method", "weighting"), ["rej", "none"], master);
  }
  assert.deepEqual(held("node_master_dark", "normalization"), ["none"]);
  assert.deepEqual(held("node_master_flat_dark", "normalization"), ["none"]);
  assert.deepEqual(held("node_master_flat", "normalization"), ["mul"]);
  // the darks matched to the lights, the flats' darks to the flats (else the biases), both to 3 °C
  assert.deepEqual(held("node_darks", "imageType", "tempTol"), ["Dark", 3]);
  assert.deepEqual(held("node_flat_darks", "imageType", "tempTol", "exposureTol", "fallbackImageType"), ["Dark", 3, 0.1, "Bias"]);
  assert.deepEqual(into("node_darks", "in_frames"), ["node_light_frames.out_files"]);
  assert.deepEqual(into("node_darks", "in_library"), ["node_dark_library.out_files"]);
  assert.deepEqual(into("node_flat_darks", "in_frames"), ["node_flat_frames.out_files"]);
  assert.deepEqual(into("node_flat_darks", "in_library"), ["node_dark_library.out_files", "node_bias_library.out_files"]);
  // flats have no cosmetic correction; the lights have that of the master dark
  assert.deepEqual(held("node_calibrated_flats", "cosmetic"), ["none"]);
  assert.deepEqual(held("node_calibrated", "cosmetic"), ["dark"]);
  assert.deepEqual(into("node_calibrated", "in_frames"), ["node_light_frames.out_files"]);
  assert.deepEqual(into("node_calibrated", "in_dark"), ["node_master_dark.out_image"]);
  assert.deepEqual(into("node_calibrated", "in_flat"), ["node_master_flat.out_image"]);
  assert.deepEqual(into("node_calibrated", "in_bias"), []);
  assert.deepEqual(into("node_calibrated_flats", "in_dark"), ["node_master_flat_dark.out_image"]);
  assert.deepEqual(into("node_master_flat", "in_frames"), ["node_calibrated_flats.out_files"]);
  assert.deepEqual(into("node_selected", "in_frames"), ["node_calibrated.out_files"]);
  // registered onto the sub with the most stars of the frames given, or else of its own
  assert.deepEqual(into("node_reference_set", "in_1"), ["node_reference_frames.out_value"]);
  assert.deepEqual(into("node_reference_set", "in_2"), ["node_selected.out_files"]);
  assert.deepEqual(held("node_reference_sub", "by"), ["stars"]);
  assert.deepEqual(into("node_registered", "in_frames"), ["node_selected.out_files"]);
  assert.deepEqual(into("node_registered", "in_reference"), ["node_reference_sub.out_image"]);
  assert.deepEqual(into("node_cosmetic_frames", "in_value"), ["node_selected.out_files"]);
  // given one sky, that of the frame the step chooses (nothing on its reference), and no Pick for it
  assert.deepEqual(into("node_matched", "in_frames"), ["node_registered.out_files"]);
  assert.deepEqual(into("node_matched", "in_reference"), []);
  assert.equal(nodes["node_normalization_reference"], undefined);
  // matched frame by frame already: stacked as they are, each by the weight the selection wrote into it
  assert.deepEqual(held("node_integrated", "method", "normalization", "weighting"), ["rej", "none", "nbstack"]);
  assert.deepEqual(held("node_selected", "weighting", "weightKeyword"), ["keyword", "STACKCNT"]);
  assert.deepEqual(into("node_integrated", "in_frames"), ["node_matched.out_files"]);
  // all of it by the app's own preprocessing tools
  assert.deepEqual(
    Object.values(nodes)
      .map((node) => node.tool)
      .filter((tool) => tool.startsWith("tool_siril_")),
    [],
  );
  // the block shows its master, and how many frames made it through selection, registration and sky matching
  assert.deepEqual(compositeDisplay(block.params), {
    image: { node: "node_integrated", port: "out_image" },
    live: false,
    status: [
      { node: "node_selected", port: "out_files" },
      { node: "node_registered", port: "out_files" },
      { node: "node_matched", port: "out_files" },
      { node: "node_integrated", port: "out_image" },
    ],
  });
  // the filter is chosen once for the lights and the flats, the temperature tolerance once for both dark matches;
  // the limits of the selection and the stack's rejection are settings of the block too
  const shown = promotedSettings(block.params, defaultFilters()).map(
    (setting) => `${setting.field.label} = ${JSON.stringify(setting.value)}`,
  );
  assert.deepEqual(shown.slice(0, 4), [
    'Filter = "L"',
    "Dark temperature tolerance (°C) = 3",
    'Dark library folder = "calibration/darks"',
    'Bias library folder = "calibration/biases"',
  ]);
  assert.deepEqual(
    block.params.promoted.map((promoted) => promoted.targets.map((target) => `${target.node}.${target.field}`)).slice(0, 2),
    [
      ["node_light_frames.filter", "node_flat_frames.filter"],
      ["node_darks.tempTol", "node_flat_darks.tempTol"],
    ],
  );
  const targets = block.params.promoted.flatMap((promoted) => promoted.targets.map((target) => `${target.node}.${target.field}`));
  for (const target of [
    "node_selected.maxFwhm",
    "node_selected.maxEccentricity",
    "node_selected.minPsfSignal",
    "node_integrated.rejection",
  ]) {
    assert.ok(targets.includes(target), `${target} is not shown on the block`);
  }
  // one change of the tolerance reaches both dark matches
  const workflow = addStep(block, { column: 0, row: 0 })(emptyWorkflow()).workflow;
  const changedTolerance = setPromoted("node_1", 1, 5)(workflow).workflow.graph.nodes.node_1;
  assert.ok(changedTolerance?.tool === "tool_app_composite");
  const tolerance = (node: `node_${string}`): unknown => {
    const params: Readonly<Record<string, unknown>> = { ...changedTolerance.params.graph.nodes[node]?.params };
    return params["tempTol"];
  };
  assert.deepEqual([tolerance("node_darks"), tolerance("node_flat_darks")], [5, 5]);
});

/** The Linear channel block: a mono master freed of its gradient, sharpened and denoised (nothing in it needs a plate solution). */
test("the Linear channel block takes the gradient out, sharpens and denoises", () => {
  assert.deepEqual(ports("standard_linear_channel"), { inputs: ["Image: file"], outputs: ["Linear: file"] });
  const { block, nodes, into, changed } = inside("standard_linear_channel");
  assert.equal(nodes["node_solved"], undefined);
  assert.deepEqual(
    ["node_gradient", "node_deconvolved", "node_denoised"].map((node) => nodes[node as `node_${string}`]?.tool),
    ["tool_app_backgroundmodel", "tool_app_blurxterminator", "tool_app_noisexterminator"],
  );
  assert.deepEqual(into("node_gradient", "in_image"), ["node_image.out_value"]);
  assert.deepEqual(into("node_deconvolved", "in_image"), ["node_gradient.out_image"]);
  assert.deepEqual(into("node_denoised", "in_image"), ["node_deconvolved.out_image"]);
  assert.deepEqual(into("node_linear", "in_value"), ["node_denoised.out_image"]);
  // nothing masked, and the networks at their tools' defaults
  for (const node of ["node_gradient", "node_deconvolved", "node_denoised"]) assert.deepEqual(into(node, "in_mask"), [], node);
  for (const node of ["node_deconvolved", "node_denoised"]) assert.deepEqual(changed(node), {}, node);
  assert.deepEqual(compositeDisplay(block.params), {
    image: { node: "node_denoised", port: "out_image" },
    live: false,
    status: [{ node: "node_gradient", port: "out_image" }],
  });
  // the strengths of the two networks are settings of the block
  assert.deepEqual(
    promotedSettings(block.params)
      .map((setting) => `${setting.field.label} = ${JSON.stringify(setting.value)}`)
      .filter((setting) => /XTerminator/.test(setting)),
    ["BlurXTerminator: sharpen stars = 0.5", "BlurXTerminator: sharpen nonstellar = 0.5", "NoiseXTerminator: denoise = 0.9"],
  );
});

/**
 * The survey variants: the gradient against the survey the block's Filter comes to (NSNS Hα while none is chosen),
 * or against the image on Reference (the Hα of the same frames, for OIII or SII where NSNS has no data), which may
 * stay unconnected.
 */
test("the survey Linear channel blocks find the gradient against a survey or the image on Reference", () => {
  for (const [id, last] of [
    ["standard_linear_channel_survey", "node_denoised"],
    ["standard_linear_channel_survey_siril", "node_deconvolved"],
  ] as const) {
    assert.deepEqual(ports(id), { inputs: ["Image: file", "Reference (in place of the survey): file?"], outputs: ["Linear: file"] }, id);
    const { block, nodes, into, changed } = inside(id);
    assert.equal(nodes["node_gradient"]?.tool, "tool_app_surveygradient", id);
    assert.deepEqual(changed("node_gradient"), { survey: "filter", scale: 768, flatten: 10 }, id);
    assert.deepEqual(into("node_gradient", "in_image"), ["node_image.out_value"], id);
    assert.deepEqual(into("node_gradient", "in_reference"), ["node_reference.out_value"], id);
    assert.deepEqual(into("node_linear", "in_value"), [`${last}.out_image`], id);
    assert.deepEqual(
      promotedSettings(block.params)
        .map((setting) => setting.field.label)
        .slice(0, 4),
      ["Filter", "Survey", "Gradient scale (px)", "Flatten the subject's large scales by (%)"],
      id,
    );
  }
});

/**
 * The Linear colour block: the three masters combined linear, solved, freed of their gradient, calibrated on the
 * spectra of its stars (which needs the plate solution), then sharpened and denoised as one colour image.
 */
test("the Linear colour block combines the masters and calibrates the colour of the solved image", () => {
  assert.deepEqual(ports("standard_linear_colour"), { inputs: ["Red: file?", "Green: file?", "Blue: file?"], outputs: ["Linear: file"] });
  const { block, nodes, into, changed } = inside("standard_linear_colour");
  assert.deepEqual(
    ["node_combined", "node_solved", "node_gradient", "node_calibrated", "node_deconvolved", "node_denoised"].map(
      (node) => nodes[node as `node_${string}`]?.tool,
    ),
    [
      "tool_siril_rgbcomp",
      "tool_siril_platesolve",
      "tool_app_backgroundmodel",
      "tool_siril_spcc",
      "tool_app_blurxterminator",
      "tool_app_noisexterminator",
    ],
  );
  assert.deepEqual(
    ["in_r", "in_g", "in_b"].map((port) => into("node_combined", port)),
    [["node_red.out_value"], ["node_green.out_value"], ["node_blue.out_value"]],
  );
  assert.deepEqual(into("node_solved", "in_image"), ["node_combined.out_image"]);
  assert.deepEqual(into("node_gradient", "in_image"), ["node_solved.out_image"]);
  assert.deepEqual(into("node_calibrated", "in_image"), ["node_gradient.out_image"]);
  assert.deepEqual(into("node_deconvolved", "in_image"), ["node_calibrated.out_image"]);
  assert.deepEqual(into("node_denoised", "in_image"), ["node_deconvolved.out_image"]);
  for (const node of ["node_combined", "node_solved", "node_calibrated", "node_deconvolved", "node_denoised"]) {
    assert.deepEqual(changed(node), {}, node);
  }
  assert.deepEqual(compositeDisplay(block.params), {
    image: { node: "node_denoised", port: "out_image" },
    live: false,
    status: [{ node: "node_calibrated", port: "out_image" }],
  });
});

/**
 * The Siril variants of the two: the same up to the networks, then Siril's own denoising and deconvolution in their
 * place, denoised first; nothing of RC Astro's in them, and the variant named in the RC Astro block's words.
 */
test("the Siril variants of the linear blocks denoise and then deconvolve with Siril's own tools, and nothing of RC Astro's", () => {
  assert.deepEqual(ports("standard_linear_channel_siril"), { inputs: ["Image: file"], outputs: ["Linear: file"] });
  assert.deepEqual(ports("standard_linear_colour_siril"), {
    inputs: ["Red: file?", "Green: file?", "Blue: file?"],
    outputs: ["Linear: file"],
  });
  for (const [id, before] of [
    ["standard_linear_channel_siril", "node_gradient"],
    ["standard_linear_colour_siril", "node_calibrated"],
  ] as const) {
    const { block, nodes, into, changed } = inside(id);
    assert.ok(
      Object.values(nodes).every((node) => !/xterminator/.test(node?.tool ?? "")),
      `${id} has a step of RC Astro's`,
    );
    assert.deepEqual(
      ["node_denoised", "node_deconvolved"].map((node) => nodes[node as `node_${string}`]?.tool),
      ["tool_siril_denoise", "tool_siril_rl"],
      id,
    );
    assert.deepEqual(into("node_denoised", "in_image"), [`${before}.out_image`], id);
    assert.deepEqual(into("node_deconvolved", "in_image"), ["node_denoised.out_image"], id);
    assert.deepEqual(into("node_linear", "in_value"), ["node_deconvolved.out_image"], id);
    // NL-Bayes at its defaults; Richardson-Lucy with a symmetric PSF from the image's stars, ten iterations
    assert.deepEqual(changed("node_denoised"), {}, id);
    assert.deepEqual(changed("node_deconvolved"), { symmetric: true }, id);
    const deconvolution: Readonly<Record<string, unknown>> = { ...nodes["node_deconvolved"]?.params };
    assert.deepEqual([deconvolution["psf"], deconvolution["iterations"]], ["stars", 10], id);
    assert.deepEqual(compositeDisplay(block.params).image, { node: "node_deconvolved", port: "out_image" }, id);
    assert.deepEqual(
      promotedSettings(block.params)
        .map((setting) => `${setting.field.label} = ${JSON.stringify(setting.value)}`)
        .filter((setting) => /Denoise|Deconvolution/.test(setting)),
      ["Denoise: strength = 1", "Deconvolution: iterations = 10"],
      id,
    );
  }
  // up to the networks, each is the RC Astro block
  const rc = inside("standard_linear_colour").nodes;
  const own = inside("standard_linear_colour_siril").nodes;
  for (const node of ["node_combined", "node_solved", "node_gradient", "node_calibrated"] as const)
    assert.deepEqual(own[node], rc[node], node);
  // and the RC Astro blocks say which to swap in without RC Astro's tools
  for (const [id, variant] of [
    ["standard_linear_channel", "Linear channel (Siril)"],
    ["standard_linear_colour", "Linear colour (Siril)"],
  ] as const)
    assert.ok(
      standardWorkflows()
        .find((standard) => standard.id === id)
        ?.description.includes(variant),
      id,
    );
});

test("there are eleven standard workflows, in the order they are used, each a valid composite step built of tools there are", () => {
  assert.deepEqual(unavailableStandardWorkflows(), []);
  assert.deepEqual(
    standardWorkflows().map((workflow) => [workflow.id, workflow.name]),
    [
      ["standard_channel", "Channel: calibrate, register, stack"],
      ["standard_common_crop", "Common crop"],
      ["standard_starless_gradient", "Starless gradient removal"],
      ["standard_linear_channel", "Linear channel (RC Astro)"],
      ["standard_linear_channel_siril", "Linear channel (Siril)"],
      ["standard_linear_channel_survey", "Linear channel, survey gradient (RC Astro)"],
      ["standard_linear_channel_survey_siril", "Linear channel, survey gradient (Siril)"],
      ["standard_linear_colour", "Linear colour (RC Astro)"],
      ["standard_linear_colour_siril", "Linear colour (Siril)"],
      ["standard_noise_stars", "Remove noise stars"],
      ["standard_auto_stretch", "Auto stretch"],
    ],
  );
  for (const { name, description, step } of standardWorkflows()) {
    assert.deepEqual(isStepNode.getErrors(step, name), []);
    assert.equal(step.label, name);
    assert.ok(description.length > 40, name);
    assert.ok(step.tool === "tool_app_composite", name);
    const { graph, layout, promoted } = step.params;
    // every step inside is of a tool there is, holds every setting of it and no other, and has its place
    const laidOut = new Set(Object.values(layout.cells).flatMap((column) => Object.values(column ?? {})));
    for (const [id, node] of Object.entries(graph.nodes)) {
      const tool = findTool(node.tool);
      assert.ok(tool && tool.kind !== "composite", `${name}: ${id} is of ${node.tool}`);
      assert.deepEqual(Object.keys(node.params).sort(), Object.keys(tool.fields).sort(), `${name}: ${id}`);
      assert.ok(laidOut.has(id as `node_${string}`), `${name}: ${id} has no place`);
    }
    // every line runs between ports its two steps have
    for (const edge of Object.values(graph.edges)) {
      const from = graph.nodes[edge.from.node];
      const to = graph.nodes[edge.to.node];
      assert.ok(from && to, name);
      assert.ok(
        portsOf(from).outputs.some((port) => port.id === edge.from.port),
        `${name}: ${edge.from.node} has no ${edge.from.port}`,
      );
      assert.ok(
        portsOf(to).inputs.some((port) => port.id === edge.to.port),
        `${name}: ${edge.to.node} has no ${edge.to.port}`,
      );
    }
    // every setting shown on the block is one, and stands for something inside
    assert.equal(promotedSettings(step.params, defaultFilters()).length, promoted.length, name);
  }
});

test("Remove noise stars cleans one or two channels against the reference, each keeping its own filter", () => {
  assert.deepEqual(ports("standard_noise_stars"), {
    inputs: ["Reference (Hα): file", "Channel 1: file", "Channel 2: file"],
    outputs: ["Channel 1 cleaned: file", "Channel 2 cleaned: file"],
  });
  const standard = standardWorkflows().find((workflow) => workflow.id === "standard_noise_stars");
  assert.ok(standard?.step.tool === "tool_app_composite");
  const { graph } = standard.step.params;
  const lines = Object.values(graph.edges).map((edge) => `${edge.from.node}.${edge.from.port} > ${edge.to.node}.${edge.to.port}`);
  // the median where the lone stars are, through the step's mask: what they were found by is beside the image
  const clean: Readonly<Record<string, unknown>> = graph.nodes.node_clean_1?.params ?? {};
  assert.equal(clean["expression"], "I2");
  assert.ok(lines.includes("node_widened_1_2.out_image > node_clean_1.in_mask"));
  assert.ok(lines.includes("node_median_1.out_image > node_clean_1.in_i2"));
  // a lone star of channel 1 is one that neither the reference nor channel 2 (or, without it, nothing) has near
  assert.ok(lines.includes("node_near_r.out_image > node_lone_1.in_i2"));
  assert.ok(lines.includes("node_other_2.out_file > node_lone_1.in_i3"));
  assert.ok(lines.includes("node_near_2.out_image > node_other_2.in_1"));
  assert.ok(lines.includes("node_blank.out_image > node_other_2.in_2"));
  assert.deepEqual(
    promotedSettings(standard.step.params, defaultFilters()).map((setting) => [setting.field.label, setting.value]),
    [
      ["Bright detail (σ above the detail's median)", 3],
      ["Lone star threshold (σ)", 3],
    ],
  );

  // in a workflow: S on channel 1 and O on channel 2 come out as S and O, not as everything the block reads
  const filters = defaultFilters();
  const select = findTool("tool_app_select");
  assert.ok(select && select.kind !== "composite");
  const channel = (filter: string) => ({ tool: select.id, params: { ...defaultParams(select), filter } });
  const nodes = { node_h: channel("H"), node_s: channel("S"), node_o: channel("O"), node_block: standard.step };
  const edges = {
    edge_1: { from: { node: "node_h", port: "out_files" }, to: { node: "node_block", port: "in_reference" } },
    edge_2: { from: { node: "node_s", port: "out_files" }, to: { node: "node_block", port: "in_channel_1" } },
    edge_3: { from: { node: "node_o", port: "out_files" }, to: { node: "node_block", port: "in_channel_2" } },
  };
  const said = carried({ nodes, edges } as unknown as Parameters<typeof carried>[0], filters);
  assert.deepEqual(said.output("node_block", "out_cleaned_1"), ["S"]);
  assert.deepEqual(said.output("node_block", "out_cleaned_2"), ["O"]);
});

test("the standard workflows are built once, when first asked for", () => {
  const first = standardWorkflows();
  assert.equal(standardWorkflows(), first);
  assert.equal(standardWorkflows()[0]?.step, first[0]?.step);
  assert.equal(unavailableStandardWorkflows(), unavailableStandardWorkflows());
  assert.deepEqual(
    first.map((workflow) => workflow.id).filter((id) => !id.startsWith("standard_")),
    [],
  );
});

test("Auto stretch is Siril's autostretch of the image, as one step", () => {
  assert.deepEqual(ports("standard_auto_stretch"), { inputs: ["Image: file"], outputs: ["Stretched: file"] });
  const standard = standardWorkflows().find((workflow) => workflow.id === "standard_auto_stretch");
  assert.ok(standard?.step.tool === "tool_app_composite");
  const { graph, layout, promoted } = standard.step.params;
  // settings not mentioned in the description are at the tool's defaults
  assert.deepEqual(graph.nodes.node_stretched, {
    tool: "tool_siril_autostretch",
    label: "Stretched",
    params: { linked: true, shadowsClip: -2.8, targetBackground: 0.25, starsLuminance: false, invertMask: false },
  });
  assert.deepEqual(graph.nodes.node_display_image, { tool: "tool_app_displayimage", params: { live: false } });
  assert.deepEqual(
    Object.values(graph.edges).map((edge) => `${edge.from.node}.${edge.from.port} > ${edge.to.node}.${edge.to.port}`),
    [
      "node_image.out_value > node_stretched.in_image",
      "node_stretched.out_image > node_stretched_image.in_value",
      "node_stretched.out_image > node_display_image.in_image", // shown on the block when it has run
    ],
  );
  assert.deepEqual(layout, {
    columns: ["col_1", "col_2", "col_3"],
    // every step as many rows tall as it needs where it is (span.ts); the Output and the display step show the
    // picture of the image they are brought
    rows: ["row_1", "row_2", "row_3", "row_4", "row_5", "row_6", "row_7", "row_8", "row_9", "row_10"],
    cells: {
      col_1: { row_1: "node_image" },
      col_2: { row_1: "node_stretched" },
      col_3: { row_1: "node_stretched_image", row_6: "node_display_image" },
    },
    spans: { node_image: 2, node_stretched: 6, node_stretched_image: 5, node_display_image: 5 },
  });
  assert.deepEqual(promoted, [
    { label: "Shadows clipping (sigma)", targets: [{ node: "node_stretched", field: "shadowsClip" }] },
    { label: "Target background", targets: [{ node: "node_stretched", field: "targetBackground" }] },
    { label: "One stretch for all channels", targets: [{ node: "node_stretched", field: "linked" }] },
  ]);
});

test("Common crop crops each of up to eight images to what all of them cover", () => {
  const slots = [1, 2, 3, 4, 5, 6, 7, 8];
  assert.deepEqual(ports("standard_common_crop"), {
    inputs: slots.map((slot) => `Image ${slot}: file`),
    outputs: slots.map((slot) => `Cropped ${slot}: file`),
  });
  const standard = standardWorkflows().find((workflow) => workflow.id === "standard_common_crop");
  assert.ok(standard?.step.tool === "tool_app_composite");
  const { graph } = standard.step.params;
  const into = (node: string, port: string) =>
    Object.values(graph.edges)
      .filter((edge) => edge.to.node === node && edge.to.port === port)
      .map((edge) => edge.from.node);
  for (const slot of slots) {
    assert.deepEqual(into(`node_crop_${slot}`, "in_image"), [`node_image_${slot}`]);
    assert.deepEqual(
      into(`node_crop_${slot}`, "in_others"),
      slots.filter((other) => other !== slot).map((other) => `node_image_${other}`),
    );
    assert.deepEqual(into(`node_trim_${slot}`, "in_image"), [`node_crop_${slot}`]);
    assert.deepEqual(into(`node_cropped_${slot}`, "in_value"), [`node_trim_${slot}`]);
  }
  // one setting for all the crops, which have to agree to give the same box
  assert.deepEqual(
    promotedSettings(standard.step.params).map((setting) => `${setting.field.label} = ${JSON.stringify(setting.value)}`),
    [
      "Only what every sub covers = true",
      "Minimum coverage of a row or column = 0.95",
      "Extra margin (px) = 8",
      "Crop: left margin = 0",
      "Crop: top margin = 0",
      "Crop: right margin = 0",
      "Crop: bottom margin = 0",
      'Crop: margins are = "RelativeMargins"',
    ],
  );
  // and the crop by hand is one setting for all of them too: each control stands for every image's crop
  for (const setting of standard.step.params.promoted.slice(3))
    assert.deepEqual(
      setting.targets.map((target) => target.node),
      slots.map((slot) => `node_trim_${slot}`),
    );
});

/**
 * "By the filter": a narrowband filter is held against its own line of NSNS, a broadband one against the DSS2
 * plates of its colour, and with no filter chosen the survey blocks' NSNS Hα.
 */
test("a survey block's filter chooses the survey: an NSNS line for narrowband, the DSS2 plates for broadband", () => {
  const of = (name: string): string => {
    const filter = defaultFilters().find((one) => one.name === name);
    assert.ok(filter, name);
    return surveyOfFilter(filter.wavelength, filter.bandwidth, filter.narrowband);
  };
  assert.deepEqual(["H", "O", "S", "R", "G", "B", "L"].map(of), [
    "nsns_halpha",
    "nsns_oiii",
    "nsns_sii",
    "dss2red",
    "dss2",
    "dss2blue",
    "dss2",
  ]);
  // (a 7 nm Hα filter that also takes [NII] is still Hα's; Hβ, which NSNS has not, is the blue plates')
  assert.equal(surveyOfFilter(656.3, 7, true), "nsns_halpha");
  assert.equal(surveyOfFilter(486.1, 7, true), "dss2blue");
  assert.equal(surveyOfFilter(0, 0, false), "nsns_halpha");
  assert.equal(surveyOf({ survey: "dss2red", filterWavelength: 500.7, filterBandwidth: 3, filterNarrowband: true }), "dss2red");
  assert.equal(surveyOf({ survey: "filter", filterWavelength: 500.7, filterBandwidth: 3, filterNarrowband: true }), "nsns_oiii");
});

test("Auto crop's Only what every sub covers, on as before it was a setting, leaves a step keyed as it was", () => {
  const before = { coverage: 0.95, margin: 8, threshold: 0 };
  assert.deepEqual(keyedParams("tool_app_autocrop", { ...before, everySub: true }), before);
  const off = { ...before, everySub: false };
  assert.equal(keyedParams("tool_app_autocrop", off), off);
});
