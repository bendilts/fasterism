// The steps that are Siril commands (tool/siril.ts): the conventions their ports follow, which the engine and
// the editor lean on for every one of them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultParams, isToolDefinition, type InputPort, type OutputPort } from "../src/tool/definition.ts";
import { fieldValidator, type FieldDefinition } from "../src/tool/field.ts";
import { layoutOf } from "../src/tool/layout.ts";
import { INVERT_MASK, MASK_PORT } from "../src/tool/mask.ts";
import { allTools, sirilTools } from "../src/tool/registry.ts";

test("the image the commands are run on arrives on in_image, first, and takes a set; a mask comes last and need not arrive", () => {
  for (const tool of sirilTools()) {
    const inputs: readonly InputPort[] = tool.inputs;
    const ids = inputs.map((port) => port.id as string);
    assert.ok(ids.length > 0, `${tool.id} takes nothing`);
    for (const port of inputs) assert.equal(port.kind, "file", `${tool.id} ${port.id}`);
    const image = inputs.find((port) => port.id === "in_image");
    if (image) {
      assert.equal(ids[0], "in_image", tool.id);
      assert.equal(image.mappable, true, tool.id);
      assert.notEqual(image.optional, true, tool.id);
    } else {
      // a tool that puts several images together works on none of them more than the others: run once
      assert.ok(ids.length > 1, tool.id);
      assert.ok(
        inputs.every((port) => port.mappable !== true),
        tool.id,
      );
    }
    if (ids.includes(MASK_PORT)) {
      assert.equal(ids.at(-1), MASK_PORT, tool.id);
      assert.equal(inputs.at(-1)?.optional, true, tool.id);
      assert.ok(image, `${tool.id} takes a mask and no image`);
    }
  }
  // the tools that put images together: the combinations of channels
  assert.deepEqual(
    sirilTools()
      .filter((tool) => !tool.inputs.some((port) => port.id === "in_image"))
      .map((tool) => tool.command),
    ["rgbcomp", "lrgb", "merge_cfa"],
  );
});

test("what the commands leave loaded leaves on out_image; a tool that makes several images of one has a port for each", () => {
  for (const tool of sirilTools()) {
    const outputs: readonly OutputPort[] = tool.outputs;
    assert.ok(outputs.length > 0, `${tool.id} gives nothing`);
    for (const port of outputs) {
      assert.equal(port.kind, "file", `${tool.id} ${port.id}`);
      assert.notEqual(port.notImage, true, `${tool.id} ${port.id}`);
    }
    assert.equal(new Set(outputs.map((port) => port.label)).size, outputs.length, `${tool.id}: two outputs of one name`);
  }
  // the tools that split an image have no one result
  assert.deepEqual(
    sirilTools()
      .filter((tool) => !tool.outputs.some((port) => port.id === "out_image"))
      .map((tool) => tool.command),
    ["split", "extract_HaOIII", "split_cfa"],
  );
});

test("every tool is a valid definition, with a name of its own and a place in the toolbox", () => {
  const names = allTools().map((tool) => tool.name);
  assert.deepEqual(
    names.filter((name, index) => names.indexOf(name) !== index),
    [],
  );
  for (const tool of allTools()) {
    assert.deepEqual(isToolDefinition.getErrors(tool, tool.id), []);
    assert.ok(tool.categories.length > 0, `${tool.id} is in no category`);
    assert.equal(tool.name, tool.name.trim(), tool.id);
  }
  for (const tool of sirilTools()) {
    // the command is one word of Siril's, as it is typed
    assert.match(tool.command, /^[A-Za-z_]+$/, tool.id);
    assert.ok(Number.isInteger(tool.version) && tool.version >= 1, tool.id);
  }
});

test("the settings a new step of a Siril tool shows each have a label of their own, and every setting a default it accepts", () => {
  for (const tool of sirilTools()) {
    const fields: Readonly<Record<string, FieldDefinition>> = tool.fields;
    // (two settings of one name are never shown together: the sensor of one kind or of the other)
    const labels = layoutOf(tool, defaultParams(tool)).visible.map((entry) => entry.field.label);
    assert.deepEqual(
      labels.filter((label, index) => labels.indexOf(label) !== index),
      [],
      tool.id,
    );
    for (const [id, field] of Object.entries(fields)) {
      assert.deepEqual(fieldValidator(field).getErrors(field.default, `${tool.id}.${id}`), []);
      if (field.type === "enum") {
        const values = field.options.map((option) => option.value);
        assert.equal(new Set(values).size, values.length, `${tool.id}.${id}`);
      }
      if (field.type === "number" && field.min !== undefined && field.max !== undefined)
        assert.ok(field.min < field.max, `${tool.id}.${id}`);
    }
    // "Invert mask" comes last, as the mask does
    if (Object.hasOwn(fields, INVERT_MASK)) assert.equal(Object.keys(fields).at(-1), INVERT_MASK, tool.id);
  }
});
