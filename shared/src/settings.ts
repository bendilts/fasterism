// The app's settings: one versioned JSON document. (Where it is stored is the server's business:
// server/src/settingsfile.ts.)
//
// Changing the shape: keep `isSettingsV<n>` for the old shape, add the new one, point `isSettings` and
// SETTINGS_VERSION at it, and add `<n>: upgradeFrom(isSettingsV<n>, (old) => ({ ...new shape... }))` to
// `upgrades` below. Old settings files are then upgraded as they are read (see versioned.ts).
import { defaultFilters, isUserFilters, isUserSensor, NO_SENSOR, type UserSensor } from "./filters.ts";
import {
  assertValid,
  isBoolean,
  isEqual,
  isNonEmptyString,
  isNullable,
  isNumber,
  isObject,
  isSome,
  isString,
  refine,
  type ValidatedType,
} from "./validator.ts";
import { COMPOSITE } from "./tool/custom.ts";
import { defaultParams } from "./tool/definition.ts";
import { findTool } from "./tool/registry.ts";
import { upgradeDocument, upgradeFrom, type VersionedFormat } from "./versioned.ts";
import type { NewStep } from "./workflow/edit.ts";
import { isStepNode, type ReadonlyStepNode } from "./workflow/graph.ts";

export const SETTINGS_FORMAT = "fasterism/settings";
export const SETTINGS_VERSION = 2;

const isPositive = refine(isNumber, (value, path) => (value > 0 ? [] : [`${path} is not above 0 (got ${value})`]));

/** The most steps that can be set to run at once (Settings["siril"]["parallel"]). */
export const MAX_PARALLEL = 8;

const isParallel = refine(isNumber, (value, path) =>
  Number.isInteger(value) && value >= 1 && value <= MAX_PARALLEL
    ? []
    : [`${path} is not a whole number from 1 to ${MAX_PARALLEL} (got ${value})`],
);

const isCacheLimits = isObject({ maxSizeGB: isPositive, maxAgeDays: isPositive });

/**
 * How the images that steps give are stored in the cache (docs/engine.md, "Compact image files"): "original" as
 * they are written, 32-bit floats uncompressed; "compact" tile-compressed, as Siril's `setcompress 1 -type=rice
 * 64` stores them, in about a quarter of the room and not bit for bit the same. Steps write them plain either
 * way: compact, the server compresses them in the background while nothing is being generated.
 */
export const IMAGE_FILES = ["original", "compact"] as const;
export type ImageFiles = (typeof IMAGE_FILES)[number];
export const isImageFiles = isSome(isEqual("original"), isEqual("compact"));
/** What the cache stores images as where nothing says otherwise: in a new installation and in settings from before there was a choice. */
export const DEFAULT_IMAGE_FILES: ImageFiles = "compact";

const isSettingsV1 = isObject({
  format: isEqual(SETTINGS_FORMAT),
  version: isEqual(1),
  homeDirectory: isNullable(isNonEmptyString),
  writeup: isObject({ telescope: isString, mount: isString, notes: isString }),
  filters: isUserFilters,
  cache: isCacheLimits,
  sensor: isUserSensor,
  siril: isObject({
    /** Where Siril is: its command line program, the application or the folder it is installed in; null for where its installer puts it. */
    path: isNullable(isNonEmptyString),
    /** How many steps run side by side. */
    parallel: isParallel,
  }),
  claude: isObject({ enabled: isBoolean }),
  setup: isObject({ filtersChosen: isBoolean, claudeChosen: isBoolean }),
});

export const DEFAULT_CACHE_LIMITS = { maxSizeGB: 100, maxAgeDays: 7 } as const satisfies ValidatedType<typeof isCacheLimits>;

/** Version 2: the cache says how it stores images (`cache.imageFiles`). */
const isSettingsV2 = isObject({
  format: isEqual(SETTINGS_FORMAT),
  version: isEqual(2),
  homeDirectory: isNullable(isNonEmptyString),
  writeup: isObject({ telescope: isString, mount: isString, notes: isString }),
  filters: isUserFilters,
  cache: isObject({ maxSizeGB: isPositive, maxAgeDays: isPositive, imageFiles: isImageFiles }),
  sensor: isUserSensor,
  siril: isObject({
    /** Where Siril is: its command line program, the application or the folder it is installed in; null for where its installer puts it. */
    path: isNullable(isNonEmptyString),
    /** How many steps run side by side. */
    parallel: isParallel,
  }),
  claude: isObject({ enabled: isBoolean }),
  setup: isObject({ filtersChosen: isBoolean, claudeChosen: isBoolean }),
});

/** Settings of the current version. */
export const isSettings = isSettingsV2;
export type Settings = ValidatedType<typeof isSettings>;

/** The settings of a Write-up step that the app's settings give a default for. */
export const WRITEUP_DEFAULTS = ["telescope", "mount", "notes"] as const satisfies readonly (keyof Settings["writeup"])[];
/** What a Write-up step whose own line is empty says instead. */
export type WriteupDefaults = Settings["writeup"];

const settingsFormat: VersionedFormat<Settings> = {
  format: SETTINGS_FORMAT,
  version: SETTINGS_VERSION,
  isCurrent: isSettings,
  upgrades: {
    1: upgradeFrom(isSettingsV1, (old) => ({ ...old, version: 2, cache: { ...old.cache, imageFiles: DEFAULT_IMAGE_FILES } })),
  },
};

export function defaultSettings(): Settings {
  return {
    format: SETTINGS_FORMAT,
    version: SETTINGS_VERSION,
    homeDirectory: null,
    writeup: { telescope: "", mount: "", notes: "" },
    filters: defaultFilters(),
    cache: { ...DEFAULT_CACHE_LIMITS, imageFiles: DEFAULT_IMAGE_FILES },
    sensor: { ...NO_SENSOR },
    siril: { path: null, parallel: 1 },
    // (off until it is turned on: it needs Claude Code, which a new installation may not have)
    claude: { enabled: false },
    setup: { filtersChosen: false, claudeChosen: false },
  };
}

/** The steps of the setup wizard, in order: what has to be done before anything else of the app can be used. */
export const SETUP_STEPS = ["siril", "home", "filters", "claude"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/**
 * The setup steps not done yet, in order: Siril found (`sirilFound`, which the caller says: nothing in the
 * settings says that its check passed), a home directory, the filters listed (or none, on purpose), and Claude
 * taken or declined. Empty: the app can be used.
 */
export function setupMissing(settings: Settings, sirilFound: boolean): SetupStep[] {
  const done: Record<SetupStep, boolean> = {
    siril: sirilFound,
    home: settings.homeDirectory !== null,
    filters: settings.setup.filtersChosen,
    claude: settings.setup.claudeChosen,
  };
  return SETUP_STEPS.filter((step) => !done[step]);
}

/** The tool whose new steps start with the sensor of the settings, and the settings of it that say the sensor. */
const SENSOR_TOOL = "tool_siril_spcc";

/**
 * A step as it is made new under these settings: a spectrophotometric colour calibration starts with the sensor
 * the settings name (as a mono or a colour sensor, as they say), which is the same for every image the user
 * takes. A ready-made step (a standard workflow, a saved composite) is what it is, but for the calibration steps
 * inside it whose sensor is still the tool's own: those get the settings' too. Any other step, and every one
 * while no sensor is named, is as it is.
 */
export function newStepUnder(settings: Settings, step: NewStep): NewStep {
  const { sensor } = settings;
  if (sensor.spccName === "") return step;
  if (typeof step !== "string") return withSensor(step, sensor);
  const tool = findTool(step);
  if (step !== SENSOR_TOOL || !tool || tool.kind === "composite") return step;
  const made: unknown = { tool: SENSOR_TOOL, params: { ...defaultParams(tool), ...sensorParams(sensor) } };
  return isStepNode(made) ? made : step;
}

/** The settings of a calibration step that say this sensor. */
const sensorParams = ({ spccName, colour }: UserSensor): Record<string, string> => ({
  sensorType: colour ? "osc" : "mono",
  [colour ? "oscSensor" : "monoSensor"]: spccName,
});

/** The step with the sensor in every calibration step of it (itself, or inside it) that still has the tool's own. */
function withSensor(step: ReadonlyStepNode, sensor: UserSensor): ReadonlyStepNode {
  if (step.tool === COMPOSITE.id && "graph" in step.params) {
    const { params } = step;
    const nodes = Object.fromEntries(Object.entries(params.graph.nodes).map(([id, node]) => [id, withSensor(node, sensor)]));
    const before: Readonly<Record<string, ReadonlyStepNode>> = params.graph.nodes;
    if (Object.entries(nodes).every(([id, node]) => node === before[id])) return step;
    const made: unknown = { ...step, params: { ...params, graph: { ...params.graph, nodes } } };
    return isStepNode(made) ? made : step;
  }
  const tool = findTool(step.tool);
  if (step.tool !== SENSOR_TOOL || !tool || tool.kind === "composite") return step;
  const defaults: Readonly<Record<string, unknown>> = defaultParams(tool);
  const params: Readonly<Record<string, unknown>> = step.params;
  const untouched = ["sensorType", "monoSensor", "oscSensor"].every((id) => params[id] === defaults[id]);
  if (!untouched) return step;
  const made: unknown = { ...step, params: { ...step.params, ...sensorParams(sensor) } };
  return isStepNode(made) ? made : step;
}

/** Settings of any version, brought up to the current one. Throws ValidationError if `data` cannot be used. */
export function upgradeSettings(data: unknown, path = "settings"): Settings {
  return upgradeDocument(settingsFormat, data, path);
}

/** Reads the text of a settings file. Throws SyntaxError if it is not JSON, ValidationError if it is not settings. */
export function parseSettings(text: string): Settings {
  const data: unknown = JSON.parse(text);
  return upgradeSettings(data);
}

/** The text of a settings file. Throws ValidationError rather than produce a file that could not be read back. */
export function serializeSettings(settings: Settings): string {
  assertValid(isSettings, settings, "settings");
  return JSON.stringify(settings, null, 2) + "\n";
}
