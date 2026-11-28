// What Siril's `pm` makes of images, worked out here as Siril works it out (the language: sirilpm.ts): for the
// Pixel math step's live picture in the editor (on the workers, by its kernel; the GPU has its own translation,
// web/src/app/workflow/steps/pixelmath/pixelmath-gpu.ts), and for what is said of the step before it is run.
//
// How Siril computes, and so how this does:
//
//   - Each sample of an image is read as the 32-bit float it is, the expression is worked out in double
//     precision with C's functions, and the result is stored as a 32-bit float. A channel of the result is the
//     expression with the statistics of that channel put in (sirilpm.ts), each image read at the same pixel in
//     the same channel (an image of one channel in a colour result: its one channel for each).
//   - x/0 is 1 (tinyexpr's division), x%0 is NaN (C's fmod); iif(c, a, b) is a where c > 0 (not where c is not
//     0); min and max are C macros, so max(x, NaN) is NaN and max(NaN, x) is x; mtf(m, x) is the curve with
//     nothing held (x below 0 or above 1 gives what the formula gives); fac and ncr work on whole numbers
//     (fac(2.5) is 2), NaN below 0, an infinity past 64 bits; pow is C's (pow(1, NaN) is 1).
//   - "Rescale" (`-rescale low high`) maps the result from its least to its greatest sample, over all channels,
//     onto low … high, in 32-bit floats, after the whole result is worked out.
//     (Siril's least and greatest skip what is no number only by chance: its C macros take a NaN and lose it
//     again at the next sample, on several threads. Here they are of the numbers; with NaN in a rescaled result
//     Siril's differs, which the live picture says.)
//   - What the step then gives is what the app reads of the file Siril writes (server/worker/fitsio.py,
//     server/src/engine/pixels/fits.ts): a sample that is no number, or infinite, is 0; and a result whose
//     greatest sample is above 2 is taken to be in camera units and divided by 65535, all of it. Siril itself
//     keeps both in the file: a step of Siril after this one reads them as they are.
//
// These are pinned against what Siril 1.4.4 gave: web/src/app/workflow/steps/pixelmath/pixelmath.siril.ts.
import {
  CHANNEL_FIELDS,
  expressionsOf,
  imagesOf,
  parseParameters,
  parsePm,
  pmImage,
  spanOf,
  STATISTIC_NAMES,
  withParameters,
  withStatistics,
  type ExpressionField,
  type PmNode,
  type PmSettings,
  type PmStatistic,
  type Problem,
  type StatisticUse,
  type Traced,
} from "./sirilpm.ts";

const f = Math.fround;

// ---- C's arithmetic ----

const U32_MAX = 4294967295;
const U64_MAX = (1n << 64n) - 1n;

/** C's pow, where it differs from JavaScript's: 1 to any power, and −1 to an infinite one, are 1. */
export function cPow(x: number, y: number): number {
  if (x === 1 || y === 0) return 1;
  if (x === -1 && !Number.isFinite(y) && !Number.isNaN(y)) return 1;
  return x ** y;
}

/** (unsigned int) of a double, as the hardware Siril runs on does it: a NaN is 0. */
const unsigned = (x: number): bigint => (Number.isNaN(x) ? 0n : BigInt(Math.trunc(x)));

/** tinyexpr's fac: of the whole part, NaN below 0, an infinity where 64 bits do not hold it. */
export function cFac(a: number): number {
  if (a < 0) return Number.NaN;
  if (a > U32_MAX) return Number.POSITIVE_INFINITY;
  const n = unsigned(a);
  let result = 1n;
  for (let i = 1n; i <= n; i++) {
    if (i > U64_MAX / result) return Number.POSITIVE_INFINITY;
    result *= i;
  }
  return Number(result);
}

/** tinyexpr's ncr: combinations of whole numbers, NaN where there are none, an infinity past 64 bits. */
export function cNcr(n: number, r: number): number {
  if (n < 0 || r < 0 || n < r) return Number.NaN;
  if (n > U32_MAX || r > U32_MAX) return Number.POSITIVE_INFINITY;
  const un = unsigned(n);
  let ur = unsigned(r);
  if (ur > un / 2n) ur = un - ur;
  let result = 1n;
  for (let i = 1n; i <= ur; i++) {
    if (result > U64_MAX / (un - ur + i)) return Number.POSITIVE_INFINITY;
    result *= un - ur + i;
    result /= i;
  }
  return Number(result);
}

/** The function of each name, as Siril computes it. */
export const PM_CALLS: Readonly<Record<string, (...args: number[]) => number>> = {
  abs: Math.abs,
  acos: Math.acos,
  acosh: Math.acosh,
  asin: Math.asin,
  asinh: Math.asinh,
  atan: Math.atan,
  atan2: Math.atan2,
  atanh: Math.atanh,
  ceil: Math.ceil,
  cos: Math.cos,
  cosh: Math.cosh,
  e: () => Math.E,
  exp: Math.exp,
  fac: cFac,
  floor: Math.floor,
  iif: (a = 0, b = 0, c = 0) => (a > 0 ? b : c),
  ln: Math.log,
  log: Math.log10,
  log10: Math.log10,
  log2: Math.log2,
  // (C macros: a NaN as the second is the answer, as the first it is not)
  max: (a = 0, b = 0) => (a > b ? a : b),
  min: (a = 0, b = 0) => (a < b ? a : b),
  mtf: (m = 0, x = 0) => ((m - 1) * x) / ((2 * m - 1) * x - m),
  ncr: cNcr,
  npr: (n = 0, r = 0) => cNcr(n, r) * cFac(r),
  pi: () => Math.PI,
  pow: cPow,
  sign: (x = 0) => (x > 0 ? 1 : x < 0 ? -1 : 0),
  sin: Math.sin,
  sinh: Math.sinh,
  sqrt: Math.sqrt,
  tan: Math.tan,
  tanh: Math.tanh,
  trunc: Math.trunc,
};

const truth = (value: boolean): number => (value ? 1 : 0);

export const PM_OPERATORS: Readonly<Record<string, (x: number, y: number) => number>> = {
  ",": (_, y) => y,
  "&&": (x, y) => truth(x !== 0 && y !== 0),
  "||": (x, y) => truth(x !== 0 || y !== 0),
  "<": (x, y) => truth(x < y),
  "<=": (x, y) => truth(x <= y),
  ">": (x, y) => truth(x > y),
  ">=": (x, y) => truth(x >= y),
  "==": (x, y) => truth(x === y),
  "!=": (x, y) => truth(x !== y),
  "+": (x, y) => x + y,
  "-": (x, y) => x - y,
  // (tinyexpr's inversion called with two values: 1 − the first)
  "~": (x) => 1 - x,
  "*": (x, y) => x * y,
  "/": (x, y) => (y === 0 ? 1 : x / y),
  "%": (x, y) => x % y,
  "^": cPow,
};

export const PM_PREFIXES: Readonly<Record<string, (x: number) => number>> = {
  negate: (x) => -x,
  inverse: (x) => 1 - x,
  not: (x) => truth(x === 0),
  notnot: (x) => truth(x !== 0),
  negateNot: (x) => -truth(x === 0),
  negateNotnot: (x) => -truth(x !== 0),
};

/** The value of a tree with nothing of an image in it, as tinyexpr works it out when it reads it; undefined otherwise. */
export function constantOf(node: PmNode): number | undefined {
  switch (node.kind) {
    case "number":
      return node.value;
    case "image":
      return undefined;
    case "prefix": {
      const operand = constantOf(node.operand);
      return operand === undefined ? undefined : (PM_PREFIXES[node.operator] ?? ((x: number) => x))(operand);
    }
    case "binary": {
      const left = constantOf(node.left);
      const right = constantOf(node.right);
      return left === undefined || right === undefined ? undefined : (PM_OPERATORS[node.operator] ?? (() => 0))(left, right);
    }
    case "call": {
      const args = node.args.map(constantOf);
      if (args.some((arg) => arg === undefined)) return undefined;
      return (PM_CALLS[node.name] ?? (() => 0))(...args.map((arg) => arg ?? 0));
    }
  }
}

/** A channel's expression as a function of the samples of its images at a pixel (in the order of `images`). */
export type CompiledPm = (samples: Float64Array) => number;

/** Makes a tree a function of the samples of `images` at a pixel. */
export function compilePm(node: PmNode, images: readonly string[]): CompiledPm {
  const walk = (at: PmNode): CompiledPm => {
    const constant = constantOf(at);
    if (constant !== undefined) return () => constant;
    switch (at.kind) {
      case "number": {
        const value = at.value;
        return () => value;
      }
      case "image": {
        const index = images.indexOf(at.name);
        return (samples) => samples[index] ?? 0;
      }
      case "prefix": {
        const operand = walk(at.operand);
        const operation = PM_PREFIXES[at.operator] ?? ((x: number) => x);
        return (samples) => operation(operand(samples));
      }
      case "binary": {
        const left = walk(at.left);
        const right = walk(at.right);
        const operation = PM_OPERATORS[at.operator] ?? (() => 0);
        return (samples) => operation(left(samples), right(samples));
      }
      case "call": {
        const operation = PM_CALLS[at.name] ?? (() => 0);
        const args = at.args.map(walk);
        const [a, b, c] = args;
        if (args.length === 1 && a) return (samples) => operation(a(samples));
        if (args.length === 2 && a && b) return (samples) => operation(a(samples), b(samples));
        if (args.length === 3 && a && b && c) return (samples) => operation(a(samples), b(samples), c(samples));
        return () => operation();
      }
    }
  };
  return walk(node);
}

// ---- A step's plan ----

/** What is known of an image an expression names: how many channels it has, and its size where known. */
export interface PmImageInfo {
  readonly channels: number;
  readonly width?: number;
  readonly height?: number;
}

/** A statistic of one channel of an image, as Siril puts it in (sirilpm-statistics.ts); undefined where there is none. */
export type StatisticOf = (image: string, channel: number, statistic: PmStatistic) => number | undefined;

/** The channel of an image of `count` channels that a result's channel reads: its own, or the only one. */
export const channelOf = (channel: number, count: number): number => (count >= 3 ? channel : 0);

/** What a channel of the result is worked out with. */
export interface PlannedChannel {
  readonly run: CompiledPm;
  /** The tree, for the GPU: the expression with the statistics of this channel in it. */
  readonly node: PmNode;
}

/** Where "Rescale" maps the result onto. */
export interface Rescale {
  readonly low: number;
  readonly high: number;
}

export type PmPlan =
  | {
      readonly ok: true;
      /** The images read, in the order the compiled functions take their samples. */
      readonly images: readonly string[];
      /** One for each channel of the result: 1 (grey) or 3. */
      readonly channels: readonly PlannedChannel[];
      /** Where the result is mapped onto by "Rescale", if it is. */
      readonly rescale: Rescale | undefined;
    }
  | { readonly ok: false; readonly reason: string };

/** The channels of the result: 3 with one expression for each, or where any image named has colour; 1 otherwise. */
export function resultChannels(settings: PmSettings, images: Readonly<Record<string, PmImageInfo>>, named: readonly string[]): number {
  if (!settings.singleExpression) return 3;
  return named.some((name) => (images[name]?.channels ?? 1) >= 3) ? 3 : 1;
}

/** Every image an expression names (in its text, statistics included), once its parameters are in. */
export function namedImages(settings: PmSettings): string[] {
  const { parameters } = parseParameters(settings.parameters);
  const out: string[] = [];
  for (const { source } of expressionsOf(settings)) {
    const text = withParameters(source, parameters).text;
    for (const match of text.matchAll(/[A-Za-z][A-Za-z0-9_]*/g)) if (pmImage(match[0]) && !out.includes(match[0])) out.push(match[0]);
  }
  return out;
}

/** The statistics the expressions put in (of the images they name), each once: what has to be worked out before a plan. */
export function statisticsUsed(settings: PmSettings): StatisticUse[] {
  const { parameters } = parseParameters(settings.parameters);
  const out: StatisticUse[] = [];
  for (const { source } of expressionsOf(settings)) {
    const { used } = withStatistics(withParameters(source, parameters), () => 1);
    for (const use of used) if (!out.some((one) => one.image === use.image && one.statistic === use.statistic)) out.push(use);
  }
  return out;
}

/**
 * How the step's result is worked out from images of these channels, with these statistics; or why it cannot be
 * (the reason the editor says, the one the step would fail with).
 */
export function pmPlan(settings: PmSettings, images: Readonly<Record<string, PmImageInfo>>, statistic: StatisticOf): PmPlan {
  const { parameters, problems } = parseParameters(settings.parameters);
  if (problems.length > 0) return { ok: false, reason: "The parameters have an error." };
  const named = namedImages(settings);
  const missing = named.find((name) => images[name] === undefined);
  if (missing !== undefined) return { ok: false, reason: `Nothing is connected to ${missing}.` };
  const count = resultChannels(settings, images, named);
  const order: string[] = [];
  const channels: PlannedChannel[] = [];
  for (let channel = 0; channel < count; channel++) {
    const source = settings.singleExpression ? settings.expression : settings[CHANNEL_FIELDS[channel] ?? "expressionRed"];
    const traced = withParameters(source, parameters);
    const put = withStatistics(traced, (use) => statistic(use.image, channelOf(channel, images[use.image]?.channels ?? 1), use.statistic));
    if (put.unavailable)
      return {
        ok: false,
        reason: `Siril has no statistics of an image with no sample but 0: ${put.unavailable.call} makes the step fail.`,
      };
    const parsed = parsePm(put.traced.text, (name) => images[name] !== undefined);
    if ("error" in parsed) return { ok: false, reason: "An expression has an error." };
    for (const name of imagesOf(parsed.node)) if (!order.includes(name)) order.push(name);
    channels.push({ node: parsed.node, run: () => 0 });
  }
  if (named.length === 0) return { ok: false, reason: "The expressions name no image." };
  return {
    ok: true,
    images: order,
    channels: channels.map((planned) => ({ node: planned.node, run: compilePm(planned.node, order) })),
    rescale: settings.rescale ? { low: settings.rescaleLow, high: settings.rescaleHigh } : undefined,
  };
}

// ---- Working out, and what is made of the result ----

/** What a first pass over the raw result found: what "Rescale" maps from, and what says whether the app divides it. */
export interface PmExtent {
  /** The least and greatest sample that is a number (an infinity included). */
  readonly least: number;
  readonly most: number;
  /** The greatest finite sample, 0 if none is above 0: above 2, the app divides the result by 65535. */
  readonly largestFinite: number;
}

/** The extent of nothing yet: what an extent is grown from. */
export const NO_EXTENT: PmExtent = { least: Number.POSITIVE_INFINITY, most: Number.NEGATIVE_INFINITY, largestFinite: 0 };

/** The extent with one more raw sample. */
export function grown(extent: { least: number; most: number; largestFinite: number }, value: number): void {
  if (Number.isNaN(value)) return;
  if (value < extent.least) extent.least = value;
  if (value > extent.most) extent.most = value;
  if (value > extent.largestFinite && value !== Number.POSITIVE_INFINITY) extent.largestFinite = value;
}

/** What the app reads of a stored sample, once Siril's rescale is done: a value, 0 for what is no finite number, divided where it is. */
export function finished(raw: number, rescale: Rescale | undefined, extent: PmExtent): number {
  let value = raw;
  if (rescale) {
    // Siril's, in floats: ((high − low) · (v − least)) / (most − least) + low
    const range = f(f(rescale.high) - f(rescale.low));
    value = f(f(f(range * f(value - f(extent.least))) / f(f(extent.most) - f(extent.least))) + f(rescale.low));
  }
  if (!Number.isFinite(value)) return 0;
  return !rescale && extent.largestFinite > 2 ? f(value / 65535) : value;
}

/** An image at its full size, by name: its channels, each `width × height` samples. */
export interface PmImageValues {
  readonly channels: readonly Float32Array[];
}

/** What a whole result came to: its channels, and what was found on the way. */
export interface PmResult {
  readonly channels: Float32Array[];
  readonly extent: PmExtent;
  /** Samples that came out as no number or infinite (the app reads them as 0). */
  readonly notFinite: number;
}

/** The raw sample of channel `channel` at pixel `i`: the expression, stored as a 32-bit float. */
function rawSample(
  plan: Extract<PmPlan, { ok: true }>,
  images: readonly PmImageValues[],
  channel: number,
  i: number,
  samples: Float64Array,
): number {
  for (let k = 0; k < images.length; k++) {
    const image = images[k];
    samples[k] = image?.channels[channelOf(channel, image.channels.length)]?.[i] ?? 0;
  }
  return f((plan.channels[channel]?.run ?? (() => 0))(samples));
}

/** The result of a plan on whole images (in the plan's order of images), as the step gives it. */
export function runPm(plan: Extract<PmPlan, { ok: true }>, images: readonly PmImageValues[], pixels: number): PmResult {
  const samples = new Float64Array(images.length);
  const raw = plan.channels.map((_, channel) => {
    const out = new Float32Array(pixels);
    for (let i = 0; i < pixels; i++) out[i] = rawSample(plan, images, channel, i, samples);
    return out;
  });
  const extent = { ...NO_EXTENT };
  let notFinite = 0;
  for (const channel of raw)
    for (let i = 0; i < channel.length; i++) {
      const v = channel[i] ?? 0;
      grown(extent, v);
      if (!Number.isFinite(v)) notFinite++;
    }
  for (const channel of raw) for (let i = 0; i < channel.length; i++) channel[i] = finished(channel[i] ?? 0, plan.rescale, extent);
  return { channels: raw, extent, notFinite };
}

/** The raw samples of a band of a plan's result into `out` (one band of each channel), and their extent. */
export function runPmBand(
  plan: Extract<PmPlan, { ok: true }>,
  images: readonly PmImageValues[],
  out: readonly Float32Array[],
): { readonly extent: PmExtent; readonly notFinite: number } {
  const pixels = out[0]?.length ?? 0;
  const samples = new Float64Array(images.length);
  const extent = { ...NO_EXTENT };
  let notFinite = 0;
  plan.channels.forEach((_, channel) => {
    const into = out[channel];
    if (!into) return;
    for (let i = 0; i < pixels; i++) {
      const v = rawSample(plan, images, channel, i, samples);
      grown(extent, v);
      if (!Number.isFinite(v)) notFinite++;
      into[i] = v;
    }
  });
  return { extent, notFinite };
}

// ---- What is said of a step before it is run ----

/** What is said of each box of a step, by setting id. */
export type PmProblems = Readonly<Record<ExpressionField | "parameters", readonly Problem[]>>;

/** What the editor knows of the step's images: which are connected, and the channels and sizes of those it has pictures of. */
export interface PmCheckContext {
  readonly connected: ReadonlySet<string>;
  readonly images?: Readonly<Record<string, PmImageInfo>>;
}

/** A problem of an expression said where it was typed. */
function at(traced: Traced, start: number, end: number, message: string, severity: Problem["severity"] = "error"): Problem {
  const [from, to] = spanOf(traced, start, end);
  return { start: from, end: to, message, severity };
}

/** What is wrong with one expression, by offsets into what was typed. */
function checkExpression(source: string, settings: PmSettings, context: PmCheckContext): Problem[] {
  if (source.trim() === "")
    return [{ start: 0, end: 0, message: "There is no expression: Siril's pm does not run without one.", severity: "error" }];
  const { parameters } = parseParameters(settings.parameters);
  const traced = withParameters(source, parameters);
  const put = withStatistics(traced, () => 1);
  const problems: Problem[] = put.notOfImages.map((call) =>
    at(traced, call.at, call.at + call.call.length, `${call.call} is not of an image (I1 … I10): Siril takes it as 0.`, "warning"),
  );
  const parsed = parsePm(put.traced.text, (name) => context.connected.has(name));
  if ("error" in parsed) {
    const { error } = parsed;
    const word = put.traced.text.slice(error.start, error.end);
    // a statistic Siril never put in: it stopped at something before it
    const stopped = put.stoppedAt;
    if (stopped && Object.hasOwn(STATISTIC_NAMES, word) && put.traced.text.charAt(error.end) === "(")
      problems.push(
        at(
          put.traced,
          error.start,
          error.end,
          `Siril puts a statistic in only before any other “function(name)”, and ${stopped.call} comes first: write ${word}(…) before it, or write ${stopped.call.replace("(", "((").replace(/\)$/, "))")} in its place.`,
        ),
      );
    else problems.push(at(put.traced, error.start, error.end, error.message));
    return problems;
  }
  const named = [...imagesOf(parsed.node), ...put.used.map((use) => use.image)];
  if (named.length === 0)
    problems.push({
      start: 0,
      end: source.length,
      message: "The expression names no image: Siril's pm needs one to know the size of the result (write I1*0 + 0.5 for an even 0.5).",
      severity: "error",
    });
  return problems;
}

/** Why the images named cannot be worked on together (not of one size), if that is known: the step fails so. */
export function imagesProblem(settings: PmSettings, images: Readonly<Record<string, PmImageInfo>>): string | undefined {
  let size: { name: string; width: number; height: number } | undefined;
  for (const name of namedImages(settings)) {
    const image = images[name];
    if (image?.width === undefined || image.height === undefined) continue;
    if (!size) size = { name, width: image.width, height: image.height };
    else if (image.width !== size.width || image.height !== size.height)
      return `${name} is ${image.width} × ${image.height} pixels and ${size.name} ${size.width} × ${size.height}: Siril works out an expression pixel by pixel, so its images must be of one size.`;
  }
  return undefined;
}

/** Everything the boxes of a step say, as they are checked while typed. */
export function checkPm(settings: PmSettings, context: PmCheckContext): PmProblems {
  const used = new Set(expressionsOf(settings).map((one) => one.field));
  const box = (field: ExpressionField): readonly Problem[] => (used.has(field) ? checkExpression(settings[field], settings, context) : []);
  return {
    expression: box("expression"),
    expressionRed: box("expressionRed"),
    expressionGreen: box("expressionGreen"),
    expressionBlue: box("expressionBlue"),
    parameters: parseParameters(settings.parameters).problems,
  };
}

/** The first error of a step's expressions, in words: what the step fails with, and what sirilScript throws. */
export function pmError(settings: PmSettings, context: PmCheckContext): string | undefined {
  const problems = checkPm(settings, context);
  if (problems.parameters.some((p) => p.severity === "error"))
    return `The parameters have an error: ${problems.parameters[0]?.message ?? ""}`;
  for (const { field } of expressionsOf(settings)) {
    const error = problems[field].find((p) => p.severity === "error");
    if (error) {
      const which = settings.singleExpression ? "The expression" : `The expression of ${field.slice("expression".length).toLowerCase()}`;
      return `${which}: ${error.message.replace(/\.$/, "")}`;
    }
  }
  return context.images ? imagesProblem(settings, context.images) : undefined;
}

// ---- What a live picture is given ----

/** The key a statistic of one channel of an image is kept under in a drawing's settings. */
export const statisticKey = (image: string, channel: number, statistic: PmStatistic): string => `${image}:${channel}:${statistic}`;

/**
 * What a drawing of a Pixel math step's live picture is given (plain data, for the workers): the settings, the
 * images in the order the drawing has them with their channels, and every statistic the expressions put in.
 */
export interface PmDrawing {
  readonly settings: PmSettings;
  /** The images of the drawing, in its order (the first is the one the picture is of). */
  readonly names: readonly string[];
  readonly counts: Readonly<Record<string, number>>;
  /** By statisticKey. */
  readonly statistics: Readonly<Record<string, number>>;
  /** Cut off at black and white, with nothing else of what the app makes of a file: the picture of a blend. */
  readonly clip?: boolean;
  /**
   * Names the expressions use for one channel of an image of the drawing (one of `names`): what a Split before
   * the step gives, drawn live as part of it (the channels of the image arriving at the Split as I1, I2, I3).
   * Each is an image of one channel to the expressions.
   */
  readonly views?: Readonly<Record<string, PmView>>;
}

/** One channel of an image of a drawing, under a name of its own (PmDrawing.views). */
export interface PmView {
  /** The image, by its name in PmDrawing.names. */
  readonly image: string;
  readonly channel: number;
}

/**
 * The channels an image the expressions name is read from in a band of a drawing: the image of that name, or the
 * one channel of an image a view names (PmDrawing.views).
 */
export function drawingImage(drawing: PmDrawing, images: readonly (readonly Float32Array[])[], name: string): readonly Float32Array[] {
  const view = drawing.views && Object.hasOwn(drawing.views, name) ? drawing.views[name] : undefined;
  if (view) {
    const channel = images[drawing.names.indexOf(view.image)]?.[view.channel];
    return channel ? [channel] : [];
  }
  return images[drawing.names.indexOf(name)] ?? [];
}

/** The plan of a drawing. */
export function drawingPlan(drawing: PmDrawing): PmPlan {
  const images = Object.fromEntries([
    ...drawing.names.map((name) => [name, { channels: drawing.counts[name] ?? 1 }] as const),
    ...Object.keys(drawing.views ?? {}).map((name) => [name, { channels: 1 }] as const),
  ]);
  return pmPlan(drawing.settings, images, (image, channel, statistic) => {
    const key = statisticKey(image, channel, statistic);
    return Object.hasOwn(drawing.statistics, key) ? drawing.statistics[key] : undefined;
  });
}
