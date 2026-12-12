// The runner of every tool: what executes a step of that tool (engine.ts calls it when the step is not cached).
//
// Tools that only choose among files (Files, Select by header, Match calibration frames, Pick one frame by
// position, Coalesce) run here in Node. Everything that touches pixels is a job for the worker (worker.ts): the
// runner says which of its operations and with what. A step that is Siril commands (shared/src/tool/siril.ts)
// is the one operation "siril", given the commands its settings make (sirilscript.ts).
import { readFileSync } from "node:fs";
import { readdir, stat, writeFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, join } from "node:path";
import type { FlatSource, FlatStep } from "@fasterism/shared/execution/plan";
import { duration, writeup, WRITEUP_FILE_NAME } from "@fasterism/shared/execution/writeup";
import { keyedParams } from "@fasterism/shared/execution/fingerprint";
import { WRITEUP_DEFAULTS, type WriteupDefaults } from "@fasterism/shared/settings";
import { isStepResults } from "@fasterism/shared/execution/results";
import { isChannelStatistics, type ChannelStatistics } from "@fasterism/shared/picture/values";
import { MASK_PORT, maskInverted } from "@fasterism/shared/tool/mask";
import {
  AUTO_CROP,
  BLEND,
  BLURX,
  CALIBRATE,
  COALESCE_FILE,
  COALESCE_FILESET,
  CURVES,
  FILES,
  JPEG,
  TIFF,
  LIGHTNESS_MASK,
  SKY_MATCHING,
  BACKGROUND_MASK,
  BACKGROUND_MODEL,
  SURVEY_GRADIENT,
  surveyOf,
  LINEAR_FIT,
  BRING_TO_LEVEL,
  COLORIZE,
  FLATTEN,
  MATCH_CALIBRATION,
  NEUTRALIZE,
  NOISEX,
  PICK,
  REDUCE_STARS,
  reducesWithStarX,
  REGISTER,
  MEASURE_PSF,
  SELECT,
  SELECT_SUBFRAMES,
  STACK,
  STARX,
  WRITE_UP,
} from "@fasterism/shared/tool/custom";
import type { SirilTool } from "@fasterism/shared/tool/definition";
import { pickByName } from "@fasterism/shared/tool/pick";
import { RC_ASTRO_PRODUCTS, rcAstroArguments, starXSeparationArguments } from "@fasterism/shared/tool/rcastro";
import { curvesScript } from "@fasterism/shared/tool/curvesscript";
import { needsStatistics, sirilScript, starnetScript, type ScriptContext, type SirilScript } from "@fasterism/shared/tool/sirilscript";
import { STARS_IN } from "@fasterism/shared/tool/stretchstars";
import { STARNET } from "@fasterism/shared/tool/siril";
import { isArray, isBoolean, isNumber, isObject, isString, assertValid, type Validator } from "@fasterism/shared/validator";
import { ENGINE_DIRECTORY, type Produced, type RunContext, type Runner } from "./engine.ts";
import { canonical, mapLimited, type FileRef, type Keywords } from "./files.ts";
import { subframeSelection } from "./subframes.ts";
import type { WorkerJob } from "./worker.ts";

/** What a Files step lists: the image formats Siril opens. */
const IMAGE_EXTENSIONS = new Set([
  ".fit",
  ".fits",
  ".fts",
  ".tif",
  ".tiff",
  ".png",
  ".jpg",
  ".jpeg",
  ".cr2",
  ".cr3",
  ".nef",
  ".arw",
  ".dng",
]);

/** A file name pattern with * ? and {a,b}, matched against the whole name without regard to case. */
export function globToRegExp(glob: string): RegExp {
  const pattern = glob
    .replace(/[.+^$()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".")
    .replace(/\{([^}]*)\}/g, (_, alternatives: string) => `(${alternatives.split(",").join("|")})`);
  return new RegExp(`^${pattern}$`, "i");
}

/** The step's settings, checked: they were when the workflow was, but a runner reads them as what its tool says they are. */
function settings<T>(context: { readonly params: Readonly<Record<string, unknown>>; readonly step: FlatStep }, validator: Validator<T>): T {
  assertValid(validator, context.params, `the settings of ${context.step.label}`);
  return context.params;
}

/** A folder setting: absolute, or inside the home directory. */
function resolveFolder(home: string, path: string): string {
  return isAbsolute(path) ? path : join(home, path);
}

/** The image files of a folder, by path, in the order of their names; with `recursive`, those of the folders in it too. Undefined if there is no such folder. */
export async function listImages(directory: string, recursive: boolean, name: RegExp): Promise<string[] | undefined> {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return undefined;
  }
  const found: string[] = [];
  for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (entry.name.startsWith(".")) continue; // hidden, and the engine's own directory
    const path = join(directory, entry.name);
    const isDirectory =
      entry.isDirectory() ||
      (entry.isSymbolicLink() &&
        (await stat(path).then(
          (s) => s.isDirectory(),
          () => false,
        )));
    if (isDirectory) {
      if (recursive) found.push(...((await listImages(path, true, name)) ?? []));
    } else if (IMAGE_EXTENSIONS.has(extname(entry.name).toLowerCase()) && name.test(entry.name)) {
      found.push(path);
    }
  }
  return found;
}

const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

const files: Runner = {
  // what it gives is whatever is in the folder now, so it is read every time (hashing is remembered per file)
  cached: false,
  async run(context) {
    const { path, glob, recursive } = settings(context, isObject({ path: isString, glob: isString, recursive: isBoolean }));
    const directory = resolveFolder(context.home, path);
    const found = await listImages(directory, recursive, globToRegExp(glob.trim() === "" ? "*" : glob.trim()));
    // a folder that is not there is a folder with nothing in it: the calibration library of someone who has none
    if (!found) return { outputs: { out_files: [] }, message: `No such folder: ${directory}` };
    return { outputs: { out_files: found }, message: plural(found.length, "file") };
  },
};

/** Whether a header value is what was asked for: text without regard to case or surrounding spaces, numbers by value. */
function keywordEquals(have: string | number | boolean | undefined, want: string): boolean {
  if (have === undefined) return false;
  if (typeof have === "number") return have === Number(want);
  if (typeof have === "boolean") return have === /^(t|true)$/i.test(want.trim());
  return have.trim().toLowerCase() === want.trim().toLowerCase();
}

/** IMAGETYP as cameras write it ("Light", "LIGHT", "Light Frame") → "light". */
const frameType = (value: string | number | boolean | undefined): string =>
  String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s*frames?$/, "");

async function withKeywords(context: RunContext, port: string): Promise<{ file: FileRef; keywords: Keywords }[]> {
  return mapLimited(
    context.inputs[port] ?? [],
    8,
    async (file) => ({ file, keywords: await context.index.keywords(file) }),
    context.signal,
  );
}

/** The values a keyword has in a set, for saying what there was when nothing matched. */
function seen(frames: readonly { keywords: Keywords }[], keyword: string): string {
  const values = [...new Set(frames.map((frame) => frame.keywords[keyword]).filter((value) => value !== undefined))].slice(0, 8);
  return values.length > 0 ? values.join(", ") : "none";
}

const select: Runner = {
  async run(context) {
    const { imageType, filter, where } = settings(
      context,
      isObject({ imageType: isString, filter: isString, where: isArray(isObject({ keyword: isString, value: isString })) }),
    );
    const all = await withKeywords(context, "in_files");
    const chosen = all.filter(
      ({ keywords }) =>
        (imageType.trim() === "" || frameType(keywords["IMAGETYP"]) === frameType(imageType)) &&
        (filter.trim() === "" || keywordEquals(keywords["FILTER"], filter)) &&
        where.every((row) => row.keyword.trim() === "" || keywordEquals(keywords[row.keyword.trim().toUpperCase()], row.value)),
    );
    let message = `${chosen.length} of ${plural(all.length, "file")}`;
    if (chosen.length === 0 && all.length > 0) message += ` (they have IMAGETYP ${seen(all, "IMAGETYP")}; FILTER ${seen(all, "FILTER")})`;
    return { outputs: { out_files: chosen.map(({ file }) => file) }, message };
  },
};

/** The camera settings that calibration frames have to share with the frames they calibrate. */
const CAMERA_KEYWORDS = ["GAIN", "OFFSET", "XBINNING", "INSTRUME"];

const matchCalibration: Runner = {
  async run(context) {
    const s = settings(
      context,
      isObject({ imageType: isString, matchExposure: isBoolean, exposureTol: isNumber, tempTol: isNumber, fallbackImageType: isString }),
    );
    const frames = await withKeywords(context, "in_frames");
    const library = await withKeywords(context, "in_library");
    const reference = frames[0]?.keywords ?? {};
    const sameCamera = (keywords: Keywords): boolean =>
      CAMERA_KEYWORDS.every((key) => reference[key] === undefined || keywordEquals(keywords[key], String(reference[key])));
    const near = (keywords: Keywords, key: string, tolerance: number): boolean => {
      const want = Number(reference[key]);
      if (reference[key] === undefined || Number.isNaN(want)) return true;
      return Math.abs(Number(keywords[key]) - want) <= tolerance;
    };
    const exposure = Number(reference["EXPTIME"]);
    const matching = (type: string, withExposure: boolean): FileRef[] =>
      library
        .filter(
          ({ keywords }) =>
            frameType(keywords["IMAGETYP"]) === frameType(type) &&
            sameCamera(keywords) &&
            near(keywords, "CCD-TEMP", s.tempTol) &&
            (!withExposure || near(keywords, "EXPTIME", s.exposureTol * Math.max(1, Number.isNaN(exposure) ? 1 : exposure))),
        )
        .map(({ file }) => file);

    let chosen = matching(s.imageType, s.matchExposure && frameType(s.imageType) !== "bias");
    let message = `${plural(chosen.length, `${s.imageType} frame`)} of ${library.length} in the library`;
    if (chosen.length === 0 && s.fallbackImageType !== "None") {
      // the bias for flats that have no darks of their own: the same camera settings, whatever the exposure
      chosen = matching(s.fallbackImageType, false);
      message = `No ${s.imageType} frames fit; ${plural(chosen.length, `${s.fallbackImageType} frame`)} instead`;
    }
    if (chosen.length === 0 && library.length > 0) {
      message = `No ${s.imageType} frames fit (the library has IMAGETYP ${seen(library, "IMAGETYP")}; EXPTIME ${seen(library, "EXPTIME")}; CCD-TEMP ${seen(library, "CCD-TEMP")})`;
    }
    return { outputs: { out_files: chosen }, message };
  },
};

/** The first input, from the top, on which anything arrives. */
function coalesce(output: string): Runner {
  return {
    run(context): Promise<Produced> {
      for (const port of context.step.tool.inputs) {
        const arriving = context.inputs[port.id];
        if (arriving && arriving.length > 0) return Promise.resolve({ outputs: { [output]: arriving }, message: port.label });
      }
      return Promise.resolve({ outputs: {}, message: "Nothing arrives on any input" });
    },
  };
}

/** A name for a job's files and windows, from the step's own name: letters, digits and underscores. */
export function jobName(step: FlatStep): string {
  const own = step.label.split(" › ").at(-1) ?? "";
  const name = own
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return (name === "" || /^[0-9]/.test(name) ? `step_${name}` : name).slice(0, 48);
}

/**
 * What a job of the worker says of the mask beside its settings: `maskInverted` when the step's "Invert mask"
 * is on (tool/mask.ts), and nothing otherwise. The worker then uses the mask on in_mask the other way round.
 */
export function maskJob(params: Readonly<Record<string, unknown>>): { maskInverted?: true } {
  return maskInverted(params) ? { maskInverted: true } : {};
}

/** A step done by an operation of the worker. */
function inWorker(
  op: string,
  extra: (context: RunContext) =>
    | {
        options?: Record<string, unknown>;
        params?: Record<string, unknown>;
        /** The files arriving in another order than by hash. */
        inputs?: RunContext["inputs"];
      }
    | Promise<{ options?: Record<string, unknown>; params?: Record<string, unknown>; inputs?: RunContext["inputs"] }> = () => ({}),
): Runner {
  const job = async (context: RunContext): Promise<WorkerJob> => {
    const more = await extra(context);
    return {
      op,
      tool: context.step.tool.id,
      name: jobName(context.step),
      params: more.params ?? context.params,
      inputs: more.inputs ?? context.inputs,
      outDir: context.outDir,
      log: join(dirname(context.outDir), "console.log"), // (where engine.ts stepLog reads it)
      ...(more.options === undefined ? {} : { options: more.options }),
      ...maskJob(context.params),
      // run over a set: the worker does the operation on each of its files (FlatStep.mapped)
      ...(context.step.mapped === undefined ? {} : { map: context.step.mapped }),
    };
  };
  return {
    job,
    async run(context) {
      const result = await context.worker.run(await job(context), context.signal);
      // what the operation measured and handed back (the frames a registration aligned, a stack's rejection,
      // Measure PSF's PSF, Auto crop's rectangle), if it is a step's results
      const results = isStepResults(result.results) ? result.results : undefined;
      return { outputs: result.outputs, message: result.message ?? undefined, ...(results === undefined ? {} : { results }) };
    },
  };
}

const isPickSettings = isObject({ by: isString, index: isNumber, sample: isNumber });
const pickStars = inWorker("pickStars", (context) => ({ options: { sample: settings(context, isPickSettings).sample } }));

const pick: Runner = {
  run(context) {
    const { by, index } = settings(context, isPickSettings);
    if (by === "stars") return pickStars.run(context);
    const arriving = context.inputs["in_files"] ?? [];
    if (by === "name") {
      // (a step saved before the setting existed has none)
      const frame = context.params["frame"];
      const picked = pickByName(arriving, typeof frame === "string" ? frame : "");
      if ("error" in picked) return Promise.reject(new Error(picked.error));
      return Promise.resolve({ outputs: { out_image: [picked.file] }, message: picked.file.name });
    }
    // a set has no order of its own: its positions are those of the files sorted by content hash
    const chosen = arriving[index];
    if (!chosen) return Promise.reject(new Error(`There is no frame at position ${index}: the set has ${plural(arriving.length, "file")}`));
    return Promise.resolve({ outputs: { out_image: [chosen] }, message: chosen.name });
  },
};

/** "0.0.1": the version of this app, from the package.json at the root of the repository (server/src and server/dist are at the same depth). */
function appVersion(): string | undefined {
  try {
    const manifest: unknown = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8"));
    return isObject({ version: isString })(manifest) ? manifest.version : undefined;
  } catch {
    return undefined;
  }
}

/** "Siril + Fasterism 0.0.1": what the images were processed with, as a Write-up says it. */
const VERSION = appVersion();
function software(): string {
  return ["Siril", VERSION === undefined ? "Fasterism" : `Fasterism ${VERSION}`].join(" + ");
}

/** The outputs connected to a Write-up step: what it describes. */
const describedBy = (step: FlatStep): readonly FlatSource[] => step.inputs[WRITE_UP.inputs[0].id] ?? [];

/** The lines of a Write-up step's own that it leaves empty, said instead by the app's settings. */
function writeupDefaultsUsed(context: Pick<RunContext, "params" | "step" | "writeupDefaults">): Partial<WriteupDefaults> {
  const own = settings(context, isObject({ telescope: isString, mount: isString, notes: isString }));
  const used: Partial<Record<keyof WriteupDefaults, string>> = {};
  for (const line of WRITEUP_DEFAULTS) {
    const fallback = context.writeupDefaults?.[line].trim() ?? "";
    if (own[line].trim() === "" && fallback !== "") used[line] = fallback;
  }
  return used;
}

/**
 * The account of the image connected to it (shared/src/execution/writeup.ts), as one JSON file: the text as
 * Markdown and as HTML, and the facts it was made from. It is made here in Node, from the steps upstream and
 * the header keywords of the frames they gave, and needs no worker.
 */
const writeUp: Runner = {
  // The same image is not the same account: that is made of every step upstream, its settings and how it is
  // connected, and of the frames each of them gave (how many were captured, how many registered).
  identity(context) {
    const upstream: unknown[] = [];
    const seen = new Set<string>();
    const visit = (id: string): void => {
      if (seen.has(id)) return;
      seen.add(id);
      const step = context.steps.get(id);
      if (!step) return;
      for (const sources of Object.values(step.inputs)) for (const source of sources) visit(source.step);
      const gave = Object.entries(context.results.get(id) ?? {}).map(([port, files]) => [port, files.map((file) => file.hash)]);
      upstream.push({
        id,
        tool: step.tool.id,
        version: step.tool.version,
        params: keyedParams(step.tool.id, step.node.params),
        inputs: step.inputs,
        gave: Object.fromEntries(gave),
      });
    };
    for (const source of describedBy(context.step)) visit(source.step);
    // (only the settings' lines that the step says: a change to one it has its own for runs nothing again)
    const defaults = writeupDefaultsUsed(context);
    return { title: context.title, software: software(), upstream, ...(Object.keys(defaults).length > 0 ? { defaults } : {}) };
  },
  async run(context) {
    const result = await writeup({
      steps: context.steps,
      targets: describedBy(context.step),
      gave: (source) =>
        mapLimited(context.results.get(source.step)?.[source.port] ?? [], 8, (file) => context.index.keywords(file), context.signal),
      settings: {
        ...settings(context, isObject({ title: isString, telescope: isString, mount: isString, notes: isString })),
        ...writeupDefaultsUsed(context),
      },
      software: software(),
      workflowTitle: context.title,
    });
    const path = join(context.outDir, WRITEUP_FILE_NAME);
    await writeFile(path, JSON.stringify(result, null, 1));
    const { channels, totalSeconds, steps } = result.facts;
    const said = [
      channels.length > 0 ? plural(channels.length, "filter") : "",
      totalSeconds > 0 ? duration(totalSeconds) : "",
      plural(
        steps.reduce((sum, group) => sum + group.phrases.length, 0),
        "processing step",
      ),
    ];
    return { outputs: { [WRITE_UP.outputs[0].id]: [path] }, message: said.filter(Boolean).join(", ") };
  },
};

/** The stride Reduce stars has StarNet work at: the star removal's own default. */
const STARNET_STRIDE = STARNET.fields.stride.default;

/** Where, in the engine's directory, the Survey gradient keeps the cutouts of the surveys it downloaded. */
export const SURVEY_DIRECTORY = "surveys";

/** The ports of the step that a line leaves: what tells a step which of its extra outputs are wanted. */
const read = (context: RunContext): readonly string[] => context.step.read ?? [];

/** One of RC Astro's tools: its product, and the arguments the step's settings become (shared/src/tool/rcastro.ts). */
function rcAstro(toolId: string): Runner {
  return inWorker("rcastro", (context) => ({
    options: {
      product: RC_ASTRO_PRODUCTS[toolId],
      arguments: rcAstroArguments(toolId, context.params, read(context).includes("out_stars")),
    },
  }));
}

const custom = new Map<string, Runner>([
  [FILES.id, files],
  [SELECT.id, select],
  [MATCH_CALIBRATION.id, matchCalibration],
  [PICK.id, pick],
  [COALESCE_FILE.id, coalesce("out_file")],
  [COALESCE_FILESET.id, coalesce("out_files")],
  [JPEG.id, inWorker("jpeg")],
  [TIFF.id, inWorker("tiff")],
  [CALIBRATE.id, inWorker("calibrate")],
  [REGISTER.id, inWorker("register")],
  [SKY_MATCHING.id, inWorker("skymatch")],
  // (the rejection maps are made only while a line leaves their ports: each is a file of the image's size)
  [STACK.id, inWorker("stack", (context) => ({ options: { read: read(context) } }))],
  [AUTO_CROP.id, inWorker("autocrop")],
  [LIGHTNESS_MASK.id, inWorker("lightnessmask")],
  [BACKGROUND_MASK.id, inWorker("backgroundmask")],
  // (the model is made only while a line leaves its port: a file of the image's size)
  [BACKGROUND_MODEL.id, inWorker("backgroundmodel", (context) => ({ options: { read: read(context) } }))],
  // (the surveys' cutouts are kept in the engine's directory, each field downloaded once: ops_survey.py; "By the
  // filter" is told the survey the filter comes to, surveyOf)
  [
    SURVEY_GRADIENT.id,
    inWorker("surveygradient", (context) => ({
      options: { read: read(context), surveys: join(context.home, ENGINE_DIRECTORY, SURVEY_DIRECTORY) },
      params: { ...context.params, survey: surveyOf(context.params) },
    })),
  ],
  [LINEAR_FIT.id, inWorker("linearfit")],
  [NEUTRALIZE.id, inWorker("neutralize")],
  [BRING_TO_LEVEL.id, inWorker("levelled")],
  [COLORIZE.id, inWorker("colorize")],
  [FLATTEN.id, inWorker("flatten")],
  [BLEND.id, inWorker("blend")],
  // (StarNet, as the star removal runs it: StarNet.py, at the star removal's own stride and with no stars image;
  // or StarXTerminator, where the step is set to it, for its starless image alone)
  [
    REDUCE_STARS.id,
    inWorker("reducestars", (context) => ({
      options: reducesWithStarX(context.params)
        ? { starx: { arguments: starXSeparationArguments() } }
        : {
            starnet: starnetScript({
              linear: context.params["linear"] === true,
              stride: STARNET_STRIDE,
              upsample: false,
              protectHighlights: true,
              stars: [],
            }),
          },
    })),
  ],
  [MEASURE_PSF.id, inWorker("measurepsf")],
  [BLURX.id, rcAstro(BLURX.id)],
  [NOISEX.id, rcAstro(NOISEX.id)],
  [STARX.id, rcAstro(STARX.id)],
  // (Siril's curve as a pm expression: shared/src/tool/curvesscript.ts)
  [CURVES.id, scriptRunner({ script: curvesScript, measured: () => false, oriented: false, givesImage: true })],
  [WRITE_UP.id, writeUp],
  [SELECT_SUBFRAMES.id, subframeSelection(jobName)],
]);

/** The Siril commands whose arguments go by which way up the image is: the worker turns it the right way up for them (server/worker/sirilcli.py). */
const ORIENTED_COMMANDS: ReadonlySet<string> = new Set(["crop", "rotate", "platesolve"]);

const isMeasured = isObject({ channels: isArray(isChannelStatistics) });

/** The size of an image from its header keywords; undefined for a file that has none. */
function imageSize(keywords: Keywords): { width: number; height: number; channels: number } | undefined {
  const width = keywords["NAXIS1"];
  const height = keywords["NAXIS2"];
  if (typeof width !== "number" || typeof height !== "number") return undefined;
  const planes = keywords["NAXIS"] === 3 && typeof keywords["NAXIS3"] === "number" ? keywords["NAXIS3"] : 1;
  return { width, height, channels: Math.min(3, planes) };
}

/**
 * A step that is Siril commands: the commands its settings make for each image that arrives (their size, and
 * their statistics where the settings go by them, differ from frame to frame), run by the worker's "siril".
 */
function sirilRunner(tool: SirilTool): Runner {
  return scriptRunner({
    script: (params, context) => sirilScript(tool, params, context),
    measured: (params) => needsStatistics(tool, params),
    oriented: ORIENTED_COMMANDS.has(tool.command),
    givesImage: tool.outputs.some((port) => port.id === "out_image"),
  });
}

/** How a step's settings become Siril's commands, for `scriptRunner`. */
interface ScriptMaker {
  readonly script: (params: Readonly<Record<string, unknown>>, context: ScriptContext) => SirilScript;
  /** The commands go by the statistics of the image (`needsStatistics`). */
  readonly measured: (params: Readonly<Record<string, unknown>>) => boolean;
  /** They go by which way up the image is. */
  readonly oriented: boolean;
  /** The step has an image of its own on out_image. */
  readonly givesImage: boolean;
}

/** A step that is Siril commands, of a Siril tool or of one of the app's own done by Siril (Curves), run by the worker's "siril". */
function scriptRunner(maker: ScriptMaker): Runner {
  return inWorker("siril", async (context) => {
    const port = context.step.mapped ?? "in_image";
    const frames = context.inputs[port] ?? [];
    // (the stars are of one image: shared/src/tool/stretchstars.ts)
    if (context.step.mapped !== undefined && (context.inputs[STARS_IN]?.length ?? 0) > 0)
      throw new Error(
        "Stars are stretched with the one image they were taken out of: this step is run over a set of images, and cannot take them",
      );
    const connected = new Set(Object.entries(context.inputs).flatMap(([id, arriving]) => (arriving.length > 0 ? [id] : [])));
    const measured = maker.measured(context.params);
    const statisticsOf = async (frame: FileRef): Promise<readonly ChannelStatistics[] | undefined> => {
      if (!measured) return undefined;
      const said = await context.worker.run(
        {
          op: "statistics",
          name: "statistics",
          params: {},
          inputs: { in_image: [frame] },
          outDir: context.outDir,
          log: join(dirname(context.outDir), "console.log"),
        },
        context.signal,
      );
      return isMeasured(said.results) ? said.results.channels : undefined;
    };
    // the size of the image on each other port (the same for every frame): the images of Pixel math
    const others: Record<string, { width: number; height: number; channels: number }> = {};
    for (const [id, arriving] of Object.entries(context.inputs)) {
      const [first] = arriving;
      if (id === port || id === MASK_PORT || first === undefined) continue;
      const size = imageSize(await context.index.keywords(first).catch((): Keywords => ({})));
      if (size) others[id] = size;
    }
    const scriptFor = async (frame: FileRef | undefined): Promise<SirilScript> => {
      const image = frame === undefined ? undefined : imageSize(await context.index.keywords(frame));
      const statistics = frame === undefined ? undefined : await statisticsOf(frame);
      return maker.script(context.params, {
        connected,
        ...(image === undefined ? {} : { image }),
        ...(statistics === undefined ? {} : { statistics }),
        others,
        // (the stars images of a star removal are made only for a line from their port)
        read: new Set(read(context)),
      });
    };
    // (a tool with no image of its own, a channel extraction, gives what its commands leave behind and no result)
    const options = { oriented: maker.oriented, ...(maker.givesImage ? {} : { result: false }) };
    if (frames.length === 0) return { options: { ...options, script: await scriptFor(undefined) } };
    const scripts = await mapLimited(frames, 4, scriptFor, context.signal);
    const [first] = scripts;
    // (the same commands for every image: said once, with what they were worked out from)
    return scripts.every((script) => canonical(script) === canonical(first))
      ? { options: { ...options, script: first, ...(first?.message === undefined ? {} : { message: first.message }) } }
      : { options: { ...options, scripts } };
  });
}

const sirilRunners = new Map<string, Runner>();

/** The runner of the tool a step is of, if the engine has one. */
export function runnerFor(step: FlatStep): Runner | undefined {
  const tool = step.tool;
  if (tool.kind === "custom") return custom.get(tool.id);
  if (tool.kind !== "siril") return undefined;
  let runner = sirilRunners.get(tool.id);
  if (!runner) {
    runner = sirilRunner(tool);
    sirilRunners.set(tool.id, runner);
  }
  return runner;
}
