import assert from "node:assert/strict";
import { test } from "node:test";
import {
  defaultSettings,
  isSettings,
  MAX_PARALLEL,
  newStepUnder,
  parseSettings,
  serializeSettings,
  SETTINGS_VERSION,
  SETUP_STEPS,
  setupMissing,
} from "../src/settings.ts";
import { FILES, WRITE_UP } from "../src/tool/custom.ts";
import { standardWorkflows } from "../src/workflow/standard.ts";
import { isEqual, isNumber, isObject, isString, ValidationError, type ValidatedType } from "../src/validator.ts";
import { upgradeDocument, upgradeFrom, type VersionedFormat } from "../src/versioned.ts";

test("default settings are valid and survive serialize then parse", () => {
  assert.equal(isSettings(defaultSettings()), true);
  const settings = { ...defaultSettings(), homeDirectory: "/astro" };
  assert.deepEqual(parseSettings(serializeSettings(settings)), settings);
  assert.equal(serializeSettings(settings).endsWith("}\n"), true);
});

const errorsOf = (data: unknown): readonly string[] => {
  try {
    parseSettings(JSON.stringify(data));
  } catch (err) {
    if (err instanceof ValidationError) return err.errors;
    throw err;
  }
  return [];
};

test("settings that are not usable are refused with the reason", () => {
  assert.deepEqual(errorsOf({ ...defaultSettings(), homeDirectory: "" }), ["settings.homeDirectory is an empty string"]);
  assert.deepEqual(errorsOf({ ...defaultSettings(), format: "x" }), ['settings.format is not "fasterism/settings" (got "x")']);
  assert.deepEqual(errorsOf({ ...defaultSettings(), version: SETTINGS_VERSION + 1 }), [
    `settings.version is ${SETTINGS_VERSION + 1}, newer than this version of the app understands (${SETTINGS_VERSION})`,
  ]);
  assert.deepEqual(errorsOf({ ...defaultSettings(), version: 0 }), ["settings.version is 0, which is not supported"]);
  assert.throws(() => parseSettings("{"), SyntaxError);
  assert.throws(() => serializeSettings({ ...defaultSettings(), homeDirectory: "" }), ValidationError);
});

test("the settings are of the second version, and every part of them has to be there", () => {
  assert.equal(SETTINGS_VERSION, 2);
  assert.equal(defaultSettings().version, 2);
  const whole: Readonly<Record<string, unknown>> = defaultSettings();
  for (const part of ["homeDirectory", "writeup", "filters", "cache", "sensor", "siril", "claude", "setup"]) {
    const { [part]: _, ...rest } = whole;
    assert.deepEqual(errorsOf(rest), [`settings.${part} is missing`]);
  }
});

test("the cache is kept to 100 GB and 7 days unless the settings say otherwise; a limit must be above 0", () => {
  assert.deepEqual(defaultSettings().cache, { maxSizeGB: 100, maxAgeDays: 7, imageFiles: "compact" });
  assert.deepEqual(
    isSettings.getErrors({ ...defaultSettings(), cache: { maxSizeGB: 0, maxAgeDays: 7, imageFiles: "compact" } }, "settings"),
    ["settings.cache.maxSizeGB is not above 0 (got 0)"],
  );
  assert.deepEqual(
    isSettings.getErrors({ ...defaultSettings(), cache: { maxSizeGB: 1, maxAgeDays: -1, imageFiles: "compact" } }, "settings"),
    ["settings.cache.maxAgeDays is not above 0 (got -1)"],
  );
  assert.equal(isSettings({ ...defaultSettings(), cache: { maxSizeGB: 0.5, maxAgeDays: 30, imageFiles: "original" } }), true);
});

test("the cache stores images compact unless the settings say original, and says one of the two", () => {
  assert.equal(defaultSettings().cache.imageFiles, "compact");
  assert.equal(isSettings({ ...defaultSettings(), cache: { ...defaultSettings().cache, imageFiles: "original" } }), true);
  assert.deepEqual(isSettings.getErrors({ ...defaultSettings(), cache: { maxSizeGB: 100, maxAgeDays: 7 } }, "settings"), [
    "settings.cache.imageFiles is missing",
  ]);
  assert.equal(isSettings({ ...defaultSettings(), cache: { ...defaultSettings().cache, imageFiles: "zip" } }), false);
});

test("settings of the first version are read as of the second, their cache storing images compact", () => {
  const { cache, ...rest } = defaultSettings();
  const first = { ...rest, version: 1, homeDirectory: "/astro", cache: { maxSizeGB: 200, maxAgeDays: 3 } };
  const read = parseSettings(JSON.stringify(first));
  assert.deepEqual(read, { ...defaultSettings(), homeDirectory: "/astro", cache: { ...cache, maxSizeGB: 200, maxAgeDays: 3 } });
  assert.equal(read.version, 2);
});

test("a new step is made as it is asked for, but a spectrophotometric calibration takes the sensor of the settings", () => {
  const settings = {
    ...defaultSettings(),
    writeup: { telescope: "RedCat 51", mount: "", notes: "Bortle 6" },
    sensor: { spccName: "ZWO ASI2600MM", colour: false },
  };
  assert.equal(newStepUnder(settings, WRITE_UP.id), WRITE_UP.id);
  assert.equal(newStepUnder(settings, FILES.id), FILES.id);
  const paramsOf = (step: unknown): Readonly<Record<string, unknown>> => {
    assert.ok(typeof step === "object" && step !== null && "params" in step && typeof step.params === "object" && step.params !== null);
    return { ...step.params };
  };
  const made = paramsOf(newStepUnder(settings, "tool_siril_spcc"));
  assert.equal(made["sensorType"], "mono");
  assert.equal(made["monoSensor"], "ZWO ASI2600MM");
  const colour = paramsOf(newStepUnder({ ...settings, sensor: { spccName: "Canon EOS 6D", colour: true } }, "tool_siril_spcc"));
  assert.equal(colour["sensorType"], "osc");
  assert.equal(colour["oscSensor"], "Canon EOS 6D");
  // without a sensor named, nothing changes
  assert.equal(newStepUnder({ ...settings, sensor: { spccName: "", colour: false } }, "tool_siril_spcc"), "tool_siril_spcc");
});

test("a ready-made step gets the sensor in the calibrations inside it that still have the tool's own, and is otherwise the same", () => {
  const settings = { ...defaultSettings(), sensor: { spccName: "ZWO ASI2600MM", colour: false } };
  const sensors = (step: unknown): unknown[] => {
    const found: unknown[] = [];
    const walk = (node: unknown): void => {
      if (typeof node !== "object" || node === null) return;
      if ("tool" in node && node.tool === "tool_siril_spcc" && "params" in node && typeof node.params === "object" && node.params !== null)
        found.push("monoSensor" in node.params ? node.params.monoSensor : undefined);
      for (const value of Object.values(node)) walk(value);
    };
    walk(step);
    return found;
  };
  for (const standard of standardWorkflows()) {
    const made = newStepUnder(settings, standard.step);
    const inside = sensors(standard.step);
    if (inside.length === 0) assert.equal(made, standard.step, standard.id);
    else
      assert.deepEqual(
        sensors(made),
        inside.map(() => "ZWO ASI2600MM"),
        standard.id,
      );
  }
});

test("a new installation has Siril where its installer puts it and the Claude panel off; a place said is not empty", () => {
  assert.deepEqual(defaultSettings().siril, { path: null, parallel: 1 });
  assert.deepEqual(defaultSettings().claude, { enabled: false });
  assert.ok(isSettings({ ...defaultSettings(), siril: { path: "/opt/siril/bin/siril-cli", parallel: 1 } }));
  assert.deepEqual(isSettings.getErrors({ ...defaultSettings(), siril: { path: "", parallel: 1 } }, "settings"), [
    "settings.siril.path is an empty string",
  ]);
  assert.deepEqual(isSettings.getErrors({ ...defaultSettings(), siril: { path: null } }, "settings"), [
    "settings.siril.parallel is missing",
  ]);
});

test("the number of steps that run at once is a whole one from 1 to the most", () => {
  const withParallel = (parallel: number) => ({ ...defaultSettings(), siril: { path: null, parallel } });
  assert.ok(isSettings(withParallel(1)));
  assert.ok(isSettings(withParallel(4)));
  assert.ok(isSettings(withParallel(MAX_PARALLEL)));
  for (const wrong of [0, 1.5, MAX_PARALLEL + 1, -2]) {
    assert.deepEqual(isSettings.getErrors(withParallel(wrong), "settings"), [
      `settings.siril.parallel is not a whole number from 1 to ${MAX_PARALLEL} (got ${wrong})`,
    ]);
  }
});

test("the sensor is what Siril's database calls it and whether it is a colour one; none named to begin with", () => {
  assert.deepEqual(defaultSettings().sensor, { spccName: "", colour: false });
  assert.ok(isSettings({ ...defaultSettings(), sensor: { spccName: "Sony IMX571", colour: true } }));
  assert.deepEqual(isSettings.getErrors({ ...defaultSettings(), sensor: { spccName: "Sony IMX571" } }, "settings"), [
    "settings.sensor.colour is missing",
  ]);
});

test("a new installation has the whole setup to do, in order; each step is done by what it decides", () => {
  assert.deepEqual(SETUP_STEPS, ["siril", "home", "filters", "claude"]);
  assert.deepEqual(setupMissing(defaultSettings(), false), ["siril", "home", "filters", "claude"]);
  assert.deepEqual(setupMissing(defaultSettings(), true), ["home", "filters", "claude"]);
  const done = { ...defaultSettings(), homeDirectory: "/astro", filters: [], setup: { filtersChosen: true, claudeChosen: true } };
  assert.deepEqual(setupMissing(done, true), []);
  assert.deepEqual(setupMissing(done, false), ["siril"]);
  assert.deepEqual(setupMissing({ ...done, homeDirectory: null }, true), ["home"]);
  assert.deepEqual(setupMissing({ ...done, setup: { filtersChosen: false, claudeChosen: true } }, true), ["filters"]);
  assert.deepEqual(setupMissing({ ...done, setup: { filtersChosen: true, claudeChosen: false } }, true), ["claude"]);
});

// A document that has changed shape twice: v1 { name }, v2 { title }, v3 { title, size }.
const isV1 = isObject({ format: isEqual("test/doc"), version: isEqual(1), name: isString });
const isV2 = isObject({ format: isEqual("test/doc"), version: isEqual(2), title: isString });
const isV3 = isObject({ format: isEqual("test/doc"), version: isEqual(3), title: isString, size: isNumber });
const doc: VersionedFormat<ValidatedType<typeof isV3>> = {
  format: "test/doc",
  version: 3,
  isCurrent: isV3,
  upgrades: {
    1: upgradeFrom(isV1, (old) => ({ format: old.format, version: 2, title: old.name })),
    2: upgradeFrom(isV2, (old) => ({ ...old, version: 3, size: old.title.length })),
  },
};

test("an old document is upgraded one version at a time; a current one passes through", () => {
  const current = { format: "test/doc", version: 3, title: "abc", size: 3 };
  assert.deepEqual(upgradeDocument(doc, { format: "test/doc", version: 1, name: "abc" }), current);
  assert.deepEqual(upgradeDocument(doc, { format: "test/doc", version: 2, title: "abc" }), current);
  assert.deepEqual(upgradeDocument(doc, current), current);
});

test("an old document is checked against its own version's shape", () => {
  assert.throws(
    () => upgradeDocument(doc, { format: "test/doc", version: 1, title: "abc" }, "doc"),
    (err) => {
      assert.ok(err instanceof ValidationError);
      assert.deepEqual(err.errors, ["doc.name is missing"]);
      return true;
    },
  );
});
