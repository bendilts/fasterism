import assert from "node:assert/strict";
import { test } from "node:test";
import { keyedParams } from "../src/execution/fingerprint.ts";
import { PICK } from "../src/tool/custom.ts";
import { frameStem, isFrame, pickByName } from "../src/tool/pick.ts";

const named = (...names: string[]) => names.map((name) => ({ name }));

test("a frame is its name with or without its extension and what the steps before add after a _", () => {
  assert.equal(frameStem("Light_0005_c_cc.fit"), "Light_0005_c_cc");
  assert.equal(frameStem("Light_0005"), "Light_0005");
  assert.ok(isFrame("Light_0005_c_cc_r.fit", "Light_0005"));
  assert.ok(isFrame("Light_0005.fits", "Light_0005_c_cc"));
  assert.ok(isFrame("Light_0005_c.fit", "Light_0005_c.fit"));
  assert.ok(!isFrame("Light_00050_c.fit", "Light_0005"));
  assert.ok(!isFrame("Light_0006_c.fit", "Light_0005"));
  assert.ok(!isFrame("Light_0005.fit", ""));
});

test("picking by name: the one of exactly that name, else the only one that matches, else an error", () => {
  const files = named("Light_0001_c_cc_r.fit", "Light_0002_c_cc_r.fit", "Light_00020_c_cc_r.fit");
  assert.deepEqual(pickByName(files, "Light_0002"), { file: files[1] });
  assert.deepEqual(pickByName(files, " Light_0002_c_cc.fit "), { file: files[1] });
  assert.match(String(Object.values(pickByName(files, "Light_0009"))[0]), /Light_0009 is not among the 3 frames arriving/);
  assert.match(String(Object.values(pickByName(named("a.fit"), "b"))[0]), /among the 1 frame arriving/);
  assert.match(String(Object.values(pickByName(files, ""))[0]), /No frame is named/);
  // the one of exactly that name wins over those it is the start of
  const both = named("Light_0002.fit", "Light_0002_r.fit");
  assert.deepEqual(pickByName(both, "Light_0002"), { file: both[0] });
  // two that match as well as each other
  assert.match(String(Object.values(pickByName(named("L_1_a.fit", "L_1_b.fit"), "L_1"))[0]), /More than one frame arriving is L_1/);
});

test("the frame named is part of what identifies a Pick step, empty or not", () => {
  const unnamed = { by: "index", frame: "", index: 3, sample: 12 };
  assert.equal(keyedParams(PICK.id, unnamed), unnamed);
  const named = { ...unnamed, by: "name", frame: "Light_0002" };
  assert.equal(keyedParams(PICK.id, named), named);
});
