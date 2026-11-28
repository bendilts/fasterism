// Siril's PixelMath language, as Siril 1.4.4 reads it: what the Pixel math step (siril.ts, PM; Siril's `pm`)
// is given, read here for the editor (what is wrong, where), for the commands the step becomes
// (sirilscript.ts) and for the step's live picture (sirilpm-evaluate.ts, which works an expression out as
// Siril does). Siril's own reader is a version of tinyexpr; what is here follows it step by step, with its
// oddities, which shared/test/sirilpm.test.ts and the fixtures measured on Siril
// (web/src/app/workflow/steps/pixelmath/pixelmath.siril.ts) pin:
//
//   - Every space and line break is taken out of an expression first (`1 2` is 12, `sqrt I1` is the name
//     `sqrtI1`). Names are case-sensitive, and the functions are all in small letters.
//   - The parameters (`factor=0.8, k=0.2`) are put into the expressions as text, after the spaces are gone:
//     a name is replaced where an operator, a bracket, a comma or an end is on each side of it, and the value
//     goes in as it is written, so `f=1+1` makes `2*f` into `2*1+1`.
//   - A statistic of an image (`med(I1)`) is put into the expression as text too, before it is read, with the
//     six significant digits of C's `%g`, and for each channel the value of that channel. Siril looks for
//     `name(name)` from the start of the expression and stops at the first one that is not a statistic, so in
//     `sqrt(I1)*med(I1)` the median is never put in and the expression fails (`sqrt((I1))` is no such pair).
//     A statistic of something that is no image (`mean(2)`) is 0. `w` and `h` are `width` and `height`.
//   - Precedence, lowest first: `,` (the value of the right), `&&` and `||` (one level), the comparisons (one
//     level, `1<2<3` is `(1<2)<3`), `+ -` and `~` (`x~y` is 1 − x), `* / %`, `^` (from the left: `2^3^2` is
//     64), and in front of a value `- + ~ !`, which bind tighter than `^` (`-2^2` is 4) and are read as Siril
//     reads them: `-` and `~` before any `!` flip a sign each (`-~x` is x, `~~x` is x), and `~` alone is 1 − x;
//     after the first `!` only further `!` count (`!-x` is !x, `~!x` is −!x).
//   - A function of one argument takes the value right after it without brackets (`sqrt.25` is 0.5), and in
//     brackets a list (`sqrt(I1,0.25)` is 0.5); functions of more take exactly as many, with commas.
//     `atanh` takes two (Siril's table says so), of which the first is used; `e` and `pi` take none.
//   - Numbers are C's: `1e-1`, `.5`, `5.`, and `0x10`.
//
// Results are worked out in double precision and stored as 32-bit floats (sirilpm-evaluate.ts).
import { isBoolean, isNumber, isString } from "../validator.ts";

// ---- The settings ----

/** The settings of a Pixel math step. */
export interface PmSettings {
  /** The expression of every channel (Siril's "RGB/K"), while `singleExpression` is on. */
  readonly expression: string;
  readonly singleExpression: boolean;
  /** One for each channel, while it is off. */
  readonly expressionRed: string;
  readonly expressionGreen: string;
  readonly expressionBlue: string;
  /** Siril's comma-separated `name=value` list, put into the expressions as text. */
  readonly parameters: string;
  readonly rescale: boolean;
  readonly rescaleLow: number;
  readonly rescaleHigh: number;
}

/** The settings that hold an expression, in the order they are shown. */
export const EXPRESSION_FIELDS = ["expression", "expressionRed", "expressionGreen", "expressionBlue"] as const;
export type ExpressionField = (typeof EXPRESSION_FIELDS)[number];
/** The expression of each channel of a result, while the single expression is off. */
export const CHANNEL_FIELDS = ["expressionRed", "expressionGreen", "expressionBlue"] as const;

const text = (value: unknown): string => (isString(value) ? value : "");
const flag = (value: unknown, fallback: boolean): boolean => (isBoolean(value) ? value : fallback);
const num = (value: unknown, fallback: number): number => (isNumber(value) && Number.isFinite(value) ? value : fallback);

/** The settings from a step's `params`: what is missing or of another kind is the tool's default. */
export function pmSettingsOf(params: Readonly<Record<string, unknown>>): PmSettings {
  return {
    // (the tool's default: the image as it came)
    expression: isString(params["expression"]) ? params["expression"] : "I1",
    singleExpression: flag(params["singleExpression"], true),
    expressionRed: text(params["expressionRed"]),
    expressionGreen: text(params["expressionGreen"]),
    expressionBlue: text(params["expressionBlue"]),
    parameters: text(params["parameters"]),
    rescale: flag(params["rescale"], false),
    rescaleLow: num(params["rescaleLow"], 0),
    rescaleHigh: num(params["rescaleHigh"], 1),
  };
}

/** The expressions a step works out: one, or one for each of red, green and blue. */
export function expressionsOf(settings: PmSettings): readonly { readonly field: ExpressionField; readonly source: string }[] {
  return settings.singleExpression
    ? [{ field: "expression", source: settings.expression }]
    : CHANNEL_FIELDS.map((field) => ({ field, source: settings[field] }));
}

// ---- The images ----

/** The most images an expression can name: Siril's dialog has ten. */
export const MOST_IMAGES = 10;

/** An image an expression names: I1 is the image the step works on (`in_image`), I2 … I10 arrive on ports of their own. */
export interface PmImagePort {
  readonly name: string;
  readonly port: string;
}

export const PM_IMAGES: readonly PmImagePort[] = Array.from({ length: MOST_IMAGES }, (_, index) => ({
  name: `I${index + 1}`,
  port: index === 0 ? "in_image" : `in_i${index + 1}`,
}));

const IMAGE_BY_NAME: ReadonlyMap<string, PmImagePort> = new Map(PM_IMAGES.map((image) => [image.name, image]));

/** The image an identifier names, if it is one of I1 … I10. */
export function pmImage(name: string): PmImagePort | undefined {
  return IMAGE_BY_NAME.get(name);
}

// ---- What is wrong ----

/** Something said of a text, by offsets into it. */
export interface Problem {
  readonly start: number;
  readonly end: number;
  readonly message: string;
  readonly severity: "error" | "warning";
}

/** The line and column (from 1) of an offset of a text. */
export function lineColumn(source: string, offset: number): { readonly line: number; readonly column: number } {
  const before = source.slice(0, Math.max(0, offset));
  const lines = before.split("\n");
  return { line: lines.length, column: (lines.at(-1)?.length ?? 0) + 1 };
}

/** A problem as it is said under its box: with its line and column where the text has several lines. */
export function describeProblem(source: string, problem: Problem): string {
  if (!source.includes("\n")) return problem.message;
  const { line, column } = lineColumn(source, problem.start);
  return `Line ${line}, column ${column}: ${problem.message}`;
}

// ---- Text that remembers where it was typed ----

/**
 * A text worked on before it is read (spaces taken out, parameters and statistics put in), with, for each of its
 * characters, the span of the typed text it came from: what is wrong is said where it was typed.
 */
export interface Traced {
  readonly text: string;
  readonly from: readonly (readonly [number, number])[];
}

/** What C's isspace takes for a space (GLib's g_ascii_isspace, which Siril takes them out with). */
const SPACE = /[ \t\n\v\f\r]/;

/** The typed text without its spaces, as Siril reads an expression or the parameters. */
export function withoutSpaces(source: string): Traced {
  let out = "";
  const from: (readonly [number, number])[] = [];
  for (let i = 0; i < source.length; i++) {
    const char = source.charAt(i);
    if (SPACE.test(char)) continue;
    out += char;
    from.push([i, i + 1]);
  }
  return { text: out, from };
}

/** The span of the typed text that characters `start` to `end` of a traced text came from. */
export function spanOf(traced: Traced, start: number, end: number): readonly [number, number] {
  const last = traced.from.at(-1);
  const at = (index: number): readonly [number, number] => traced.from[index] ?? [last?.[1] ?? 0, last?.[1] ?? 0];
  const first = at(start);
  const final = at(Math.max(start, end - 1));
  return [first[0], Math.max(first[1], final[1])];
}

/** `traced` with characters `start` to `end` replaced by `value`, which is taken to come from where they did. */
function replaced(traced: Traced, start: number, end: number, value: string): Traced {
  const span = spanOf(traced, start, end);
  return {
    text: traced.text.slice(0, start) + value + traced.text.slice(end),
    from: [...traced.from.slice(0, start), ...Array.from({ length: value.length }, () => span), ...traced.from.slice(end)],
  };
}

// ---- Parameters ----

/** One `name=value` of the parameters, by offsets into the typed text. */
export interface Parameter {
  readonly name: string;
  readonly value: string;
  /** Where the name was typed, and the value. */
  readonly nameAt: readonly [number, number];
  readonly valueAt: readonly [number, number];
}

/**
 * The parameters as Siril reads them: the spaces taken out, split at the commas, each in two at its one `=`.
 * Siril refuses the whole list if any part is not `name=value` (a comma at the end too).
 */
export function parseParameters(source: string): { readonly parameters: readonly Parameter[]; readonly problems: readonly Problem[] } {
  const traced = withoutSpaces(source);
  if (traced.text === "") return { parameters: [], problems: [] };
  const parameters: Parameter[] = [];
  const problems: Problem[] = [];
  let at = 0;
  for (const part of traced.text.split(",")) {
    const start = at;
    at += part.length + 1;
    const pieces = part.split("=");
    const [where0, where1] = spanOf(traced, start, start + Math.max(1, part.length));
    if (pieces.length !== 2) {
      problems.push({
        start: where0,
        end: where1,
        message:
          part === ""
            ? "An empty parameter: Siril takes `name=value` parts separated by commas, and refuses the list with nothing between two commas or after the last."
            : `“${part}” is no parameter: Siril takes \`name=value\`, with one = in it.`,
        severity: "error",
      });
      continue;
    }
    const [name = "", value = ""] = pieces;
    if (name === "") {
      problems.push({ start: where0, end: where1, message: "A parameter needs a name before its =.", severity: "error" });
      continue;
    }
    parameters.push({
      name,
      value,
      nameAt: spanOf(traced, start, start + name.length),
      valueAt: value === "" ? [where1, where1] : spanOf(traced, start + name.length + 1, start + part.length),
    });
  }
  return { parameters, problems };
}

/** The first characters of Siril's operators, a bracket, a comma: what may stand on each side of a parameter's name. */
const AROUND_A_NAME = new Set(["~", "-", "+", "!", "^", "*", "/", "%", "<", ">", "=", "&", "|", "(", ")", ","]);
const boundary = (char: string | undefined): boolean => char === undefined || char === "" || AROUND_A_NAME.has(char);

/** Every place a parameter's name is replaced by its value, as Siril replaces it (siril_string_replace_parameter). */
function withParameter(traced: Traced, parameter: Parameter): Traced {
  let out = traced;
  let from = 0;
  for (;;) {
    const at = out.text.indexOf(parameter.name, from);
    if (at < 0) break;
    const after = out.text.charAt(at + parameter.name.length);
    const fits = at === 0 ? boundary(after) : boundary(out.text.charAt(at - 1)) && boundary(after);
    if (!fits) {
      from = at + parameter.name.length;
      continue;
    }
    const value = parameter.value;
    // (the value comes from where it was typed in the parameters: what goes wrong in it is said there)
    out = {
      text: out.text.slice(0, at) + value + out.text.slice(at + parameter.name.length),
      from: [
        ...out.from.slice(0, at),
        ...Array.from({ length: value.length }, () => spanOf(out, at, at + parameter.name.length)),
        ...out.from.slice(at + parameter.name.length),
      ],
    };
    from = at + value.length;
  }
  return out;
}

/** An expression as Siril reads it once its parameters are in: the spaces out, then each parameter in turn. */
export function withParameters(source: string, parameters: readonly Parameter[]): Traced {
  let traced = withoutSpaces(source);
  for (const parameter of parameters) traced = withParameter(traced, parameter);
  return traced;
}

/** The parameters whose value is a number: each can be a number of a composite by itself (promoted.ts). */
export function parameterConstants(source: string): { readonly name: string; readonly value: number }[] {
  const { parameters, problems } = parseParameters(source);
  if (problems.length > 0) return [];
  const seen = new Set<string>();
  return parameters.flatMap((parameter) => {
    const value = numberOf(parameter.value);
    if (value === undefined || seen.has(parameter.name)) return [];
    seen.add(parameter.name);
    return [{ name: parameter.name, value }];
  });
}

/**
 * The parameters with the value of `name` set to `value`, the rest as it was typed; undefined if `name` is not
 * a parameter whose value is a number.
 */
export function withParameterValue(source: string, name: string, value: number): string | undefined {
  if (!Number.isFinite(value)) return undefined;
  const { parameters, problems } = parseParameters(source);
  if (problems.length > 0) return undefined;
  const parameter = parameters.find((candidate) => candidate.name === name);
  if (!parameter || numberOf(parameter.value) === undefined) return undefined;
  const [start, end] = parameter.valueAt;
  return source.slice(0, start) + plainNumber(value) + source.slice(end);
}

/** A number as it is written into an expression: as many digits as it has, and no exponent (12 decimals at most). */
export function plainNumber(value: number): string {
  if (Number.isInteger(value)) return String(value);
  const fixed = value.toFixed(12).replace(/0+$/, "").replace(/\.$/, "");
  return fixed === "-0" ? "0" : fixed;
}

/** What a whole text is as one of Siril's numbers, if it is one and nothing else. */
export function numberOf(source: string): number | undefined {
  const sign = source.startsWith("-") ? -1 : 1;
  const body = source.startsWith("-") || source.startsWith("+") ? source.slice(1) : source;
  const read = readNumber(body, 0);
  return read !== undefined && read.end === body.length ? sign * read.value : undefined;
}

// ---- Statistics ----

/** A statistic of a whole image, by the name Siril knows it under. */
export type PmStatistic = "mean" | "median" | "min" | "max" | "noise" | "adev" | "bwmv" | "mad" | "sdev" | "width" | "height";

export const STATISTIC_NAMES: Readonly<Record<string, PmStatistic>> = {
  mean: "mean",
  med: "median",
  median: "median",
  min: "min",
  max: "max",
  noise: "noise",
  adev: "adev",
  bwmv: "bwmv",
  mad: "mad",
  mdev: "mad",
  sdev: "sdev",
  width: "width",
  w: "width",
  height: "height",
  h: "height",
};

/** A statistic an expression asks for: of an image (I1 …), by its name in the expression. */
export interface StatisticUse {
  readonly image: string;
  readonly statistic: PmStatistic;
}

/** C's `%g`: six significant digits, an exponent below 1e-4 and from 1e6, no trailing zeros. */
export function formatG(value: number): string {
  if (Number.isNaN(value)) return "nan";
  if (!Number.isFinite(value)) return value > 0 ? "inf" : "-inf";
  if (value === 0) return Object.is(value, -0) ? "-0" : "0";
  const [mantissa = "", exponentText = "0"] = value.toExponential(5).split("e");
  const exponent = Number(exponentText);
  const trim = (digits: string): string => (digits.includes(".") ? digits.replace(/0+$/, "").replace(/\.$/, "") : digits);
  if (exponent < -4 || exponent >= 6) {
    const sign = exponent < 0 ? "-" : "+";
    return `${trim(mantissa)}e${sign}${String(Math.abs(exponent)).padStart(2, "0")}`;
  }
  return trim(value.toFixed(Math.max(0, 5 - exponent)));
}

/** Siril's search for `name(name)` (GRegex `(\w+)\((\w+)\)`, ASCII word characters). */
const NAME_OF_NAME = /([A-Za-z0-9_]+)\(([A-Za-z0-9_]+)\)/;

/** What putting the statistics into an expression came to. */
export interface WithStatistics {
  readonly traced: Traced;
  /** The statistics that were put in. */
  readonly used: readonly StatisticUse[];
  /** Where Siril stopped looking, if it stopped at something that is no statistic: what it found there. */
  readonly stoppedAt?: { readonly call: string; readonly at: number };
  /** Statistics of something that is no image, which Siril takes to be 0. */
  readonly notOfImages: readonly { readonly call: string; readonly at: number }[];
  /** A statistic Siril could not work out (of an image with no sample but 0): it fails. */
  readonly unavailable?: { readonly call: string; readonly at: number };
}

/**
 * The statistics of an expression put into it as text, as Siril puts them in (the header of this file): each
 * `stat(Ik)` is replaced by `value(image, statistic)` written with `%g`, a statistic of something else by 0.
 * `value` answering undefined is a statistic Siril has none of: it stops there, leaving the rest as it is.
 */
export function withStatistics(traced: Traced, value: (use: StatisticUse) => number | undefined): WithStatistics {
  let out = traced;
  const used: StatisticUse[] = [];
  const notOfImages: { call: string; at: number }[] = [];
  for (;;) {
    const match = NAME_OF_NAME.exec(out.text);
    if (!match) return { traced: out, used, notOfImages };
    const [call = "", name = "", of = ""] = match;
    const at = match.index;
    const statistic = Object.hasOwn(STATISTIC_NAMES, name) ? STATISTIC_NAMES[name] : undefined;
    if (statistic === undefined) return { traced: out, used, stoppedAt: { call, at }, notOfImages };
    let number = 0;
    if (pmImage(of) !== undefined) {
      const use = { image: of, statistic };
      const found = value(use);
      if (found === undefined) return { traced: out, used, notOfImages, unavailable: { call, at } };
      used.push(use);
      number = found;
    } else notOfImages.push({ call, at });
    out = replaced(out, at, at + call.length, formatG(number));
  }
}

// ---- Tokens ----

type TokenKind = "number" | "name" | "operator" | "open" | "close" | "comma" | "end" | "error";

interface Token {
  readonly kind: TokenKind;
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly value?: number;
}

const isDigit = (char: string): boolean => char >= "0" && char <= "9";
const isAlpha = (char: string): boolean => (char >= "a" && char <= "z") || (char >= "A" && char <= "Z");
const isHex = (char: string): boolean => isDigit(char) || (char >= "a" && char <= "f") || (char >= "A" && char <= "F");

/** A number as C's strtod reads it from `at` (decimal or hexadecimal), or undefined where it reads none. */
function readNumber(source: string, at: number): { readonly value: number; readonly end: number } | undefined {
  const char = (i: number): string => source.charAt(i);
  if (
    char(at) === "0" &&
    (char(at + 1) === "x" || char(at + 1) === "X") &&
    (isHex(char(at + 2)) || (char(at + 2) === "." && isHex(char(at + 3))))
  ) {
    let i = at + 2;
    let mantissa = 0;
    let scale = 0;
    while (isHex(char(i))) mantissa = mantissa * 16 + parseInt(char(i++), 16);
    if (char(i) === ".") {
      i++;
      while (isHex(char(i))) {
        mantissa = mantissa * 16 + parseInt(char(i++), 16);
        scale -= 4;
      }
    }
    if (
      (char(i) === "p" || char(i) === "P") &&
      (isDigit(char(i + 1)) || ((char(i + 1) === "+" || char(i + 1) === "-") && isDigit(char(i + 2))))
    ) {
      let j = i + 1;
      const negative = char(j) === "-";
      if (char(j) === "+" || char(j) === "-") j++;
      let exponent = 0;
      while (isDigit(char(j))) exponent = exponent * 10 + Number(char(j++));
      scale += negative ? -exponent : exponent;
      i = j;
    }
    return { value: mantissa * 2 ** scale, end: i };
  }
  let i = at;
  let digits = 0;
  while (isDigit(char(i))) {
    i++;
    digits++;
  }
  if (char(i) === ".") {
    i++;
    while (isDigit(char(i))) {
      i++;
      digits++;
    }
  }
  if (digits === 0) return undefined;
  if (
    (char(i) === "e" || char(i) === "E") &&
    (isDigit(char(i + 1)) || ((char(i + 1) === "+" || char(i + 1) === "-") && isDigit(char(i + 2))))
  ) {
    i += 2;
    while (isDigit(char(i))) i++;
  }
  return { value: Number(source.slice(at, i)), end: i };
}

/** The operators tinyexpr reads, longest first. */
const OPERATORS = ["&&", "||", "<=", ">=", "==", "!=", "+", "-", "~", "*", "/", "^", "%", "!", "<", ">"] as const;

function tokenAt(source: string, at: number): Token {
  const char = source.charAt(at);
  if (at >= source.length) return { kind: "end", start: at, end: at, text: "" };
  if (isDigit(char) || char === ".") {
    const read = readNumber(source, at);
    if (!read) return { kind: "error", start: at, end: at + 1, text: char };
    return { kind: "number", start: at, end: read.end, text: source.slice(at, read.end), value: read.value };
  }
  if (isAlpha(char)) {
    let end = at + 1;
    while (end < source.length && (isAlpha(source.charAt(end)) || isDigit(source.charAt(end)) || source.charAt(end) === "_")) end++;
    return { kind: "name", start: at, end, text: source.slice(at, end) };
  }
  if (char === "(") return { kind: "open", start: at, end: at + 1, text: char };
  if (char === ")") return { kind: "close", start: at, end: at + 1, text: char };
  if (char === ",") return { kind: "comma", start: at, end: at + 1, text: char };
  for (const operator of OPERATORS)
    if (source.startsWith(operator, at)) return { kind: "operator", start: at, end: at + operator.length, text: operator };
  return { kind: "error", start: at, end: at + 1, text: char };
}

/** Every token of a text (its spaces already taken out), the last `end` or the first `error`. */
export function tokens(source: string): Token[] {
  const out: Token[] = [];
  let at = 0;
  for (;;) {
    const token = tokenAt(source, at);
    out.push(token);
    if (token.kind === "end" || token.kind === "error") return out;
    at = token.end;
  }
}

// ---- Functions ----

/** A function of tinyexpr's table, as Siril has it: how many arguments it takes. */
export interface PmFunctionSpec {
  readonly name: string;
  readonly arity: 0 | 1 | 2 | 3;
}

/** Siril's table of functions (atanh takes two: so its table has it). */
export const PM_FUNCTIONS: ReadonlyMap<string, PmFunctionSpec> = new Map(
  (
    [
      ["abs", 1],
      ["acos", 1],
      ["acosh", 1],
      ["asin", 1],
      ["asinh", 1],
      ["atan", 1],
      ["atan2", 2],
      ["atanh", 2],
      ["ceil", 1],
      ["cos", 1],
      ["cosh", 1],
      ["e", 0],
      ["exp", 1],
      ["fac", 1],
      ["floor", 1],
      ["iif", 3],
      ["ln", 1],
      ["log", 1],
      ["log10", 1],
      ["log2", 1],
      ["max", 2],
      ["min", 2],
      ["mtf", 2],
      ["ncr", 2],
      ["npr", 2],
      ["pi", 0],
      ["pow", 2],
      ["sign", 1],
      ["sin", 1],
      ["sinh", 1],
      ["sqrt", 1],
      ["tan", 1],
      ["tanh", 1],
      ["trunc", 1],
    ] as const
  ).map(([name, arity]) => [name, { name, arity }]),
);

// ---- The tree ----

/** How a value is changed by what stands in front of it (tinyexpr's `power`). */
export type PrefixOperator = "negate" | "inverse" | "not" | "notnot" | "negateNot" | "negateNotnot";
export type BinaryOperator = "," | "&&" | "||" | "<" | "<=" | ">" | ">=" | "==" | "!=" | "+" | "-" | "~" | "*" | "/" | "%" | "^";

export type PmNode =
  | { readonly kind: "number"; readonly value: number; readonly start: number; readonly end: number }
  | { readonly kind: "image"; readonly name: string; readonly start: number; readonly end: number }
  | {
      readonly kind: "call";
      readonly name: string;
      readonly args: readonly PmNode[];
      readonly start: number;
      readonly end: number;
    }
  | { readonly kind: "prefix"; readonly operator: PrefixOperator; readonly operand: PmNode; readonly start: number; readonly end: number }
  | {
      readonly kind: "binary";
      readonly operator: BinaryOperator;
      readonly left: PmNode;
      readonly right: PmNode;
      readonly start: number;
      readonly end: number;
    };

/** Where reading stopped, and why. */
export interface ParseError {
  readonly start: number;
  readonly end: number;
  readonly message: string;
}

class Stop extends Error {
  readonly start: number;
  readonly end: number;
  constructor(start: number, end: number, message: string) {
    super(message);
    this.start = start;
    this.end = end;
  }
}

const tokenWord = (token: Token): string =>
  token.kind === "end" ? "the end" : token.kind === "number" ? `the number ${token.text}` : `“${token.text}”`;

/**
 * Reads a text (its spaces, parameters and statistics already in place) as tinyexpr does. `isImage` says which
 * names are images. A name that is neither an image nor a function is an error, as an unknown name is to Siril.
 */
export function parsePm(source: string, isImage: (name: string) => boolean): { readonly node: PmNode } | { readonly error: ParseError } {
  const all = tokens(source);
  let index = 0;
  const peek = (): Token => all[index] ?? { kind: "end", start: source.length, end: source.length, text: "" };
  const next = (): Token => {
    const token = peek();
    if (token.kind !== "end") index++;
    return token;
  };
  const isOperator = (token: Token, ...operators: string[]): boolean => token.kind === "operator" && operators.includes(token.text);
  const fail = (token: Token, message: string): never => {
    throw new Stop(token.start, Math.max(token.end, token.start + 1), message);
  };

  const base = (): PmNode => {
    const token = peek();
    if (token.kind === "error") return fail(token, `Siril cannot read “${token.text}” here.`);
    if (token.kind === "number") {
      next();
      return { kind: "number", value: token.value ?? 0, start: token.start, end: token.end };
    }
    if (token.kind === "name") {
      next();
      if (isImage(token.text)) return { kind: "image", name: token.text, start: token.start, end: token.end };
      const spec = PM_FUNCTIONS.get(token.text);
      if (!spec) {
        if (pmImage(token.text)) return fail(token, `Nothing is connected to ${token.text}: connect an image to its port.`);
        const lower = token.text.toLowerCase();
        if (PM_FUNCTIONS.has(lower) || Object.hasOwn(STATISTIC_NAMES, lower))
          return fail(token, `“${token.text}” is unknown: Siril's names are case-sensitive (${lower}).`);
        if (Object.hasOwn(STATISTIC_NAMES, token.text))
          return fail(token, `${token.text}() is a statistic of an image: it takes an image's name in brackets, ${token.text}(I1).`);
        return fail(token, `“${token.text}” is no image and no function Siril has.`);
      }
      if (spec.arity === 0) {
        // `pi` or `pi()`
        if (peek().kind === "open") {
          next();
          const close = next();
          if (close.kind !== "close") fail(close, `${spec.name} takes nothing in its brackets.`);
          return { kind: "call", name: spec.name, args: [], start: token.start, end: close.end };
        }
        return { kind: "call", name: spec.name, args: [], start: token.start, end: token.end };
      }
      if (spec.arity === 1) {
        // the value right after it (a bracket, a number, an image), as tinyexpr takes it
        if (peek().kind === "end") fail(peek(), `${spec.name} needs a value after it: ${spec.name}(x).`);
        const argument = power();
        return { kind: "call", name: spec.name, args: [argument], start: token.start, end: argument.end };
      }
      const open = next();
      if (open.kind !== "open")
        fail(
          open,
          `${spec.name} takes ${spec.arity} values in brackets: ${spec.name}(${["x", "y", "z"].slice(0, spec.arity).join(", ")}).`,
        );
      const args: PmNode[] = [];
      for (;;) {
        args.push(expression());
        const after = next();
        if (after.kind === "comma" && args.length < spec.arity) continue;
        if (after.kind === "close" && args.length === spec.arity)
          return { kind: "call", name: spec.name, args, start: token.start, end: after.end };
        if (after.kind === "comma" || after.kind === "close")
          return fail(
            after,
            `${spec.name} takes ${spec.arity} values${spec.name === "atanh" ? " in Siril (the second is not used: atanh(x, 0))" : ""}, and is given ${after.kind === "comma" ? "more" : args.length}.`,
          );
        return fail(after, `${tokenWord(after)} cannot follow here: a comma or “)” is missing.`);
      }
    }
    if (token.kind === "open") {
      next();
      const inside = list();
      const close = next();
      if (close.kind !== "close") fail(close, `“(” at ${token.start + 1} is not closed: ${tokenWord(close)} is where “)” should be.`);
      return inside;
    }
    if (token.kind === "close") return fail(token, "“)” with nothing before it to close, or a value missing before it.");
    if (token.kind === "end") return fail(token, "A value is missing at the end.");
    return fail(token, `A value is missing before ${tokenWord(token)}.`);
  };

  // tinyexpr's `power`: what stands in front of a value
  const power = (): PmNode => {
    const start = peek().start;
    let sign = 1;
    let negative = false;
    while (isOperator(peek(), "+", "-", "~")) {
      const operator = next().text;
      if (operator === "-" || operator === "~") sign = -sign;
      if (operator === "-") negative = true;
    }
    let logical = 0;
    while (isOperator(peek(), "+", "-", "!", "~")) {
      if (next().text === "!") logical = logical === 0 ? -1 : -logical;
    }
    const operand = base();
    const wrap = (operator: PrefixOperator): PmNode => ({ kind: "prefix", operator, operand, start, end: operand.end });
    if (sign === 1) return logical === 0 ? operand : wrap(logical === -1 ? "not" : "notnot");
    if (logical === 0) return wrap(negative ? "negate" : "inverse");
    return wrap(logical === -1 ? "negateNot" : "negateNotnot");
  };

  const binary = (operator: BinaryOperator, left: PmNode, right: PmNode): PmNode => ({
    kind: "binary",
    operator,
    left,
    right,
    start: left.start,
    end: right.end,
  });

  const level = (operators: readonly string[], below: () => PmNode) => (): PmNode => {
    let left = below();
    while (peek().kind === "operator" && operators.includes(peek().text)) {
      const operator = next().text as BinaryOperator;
      left = binary(operator, left, below());
    }
    return left;
  };

  const factor = level(["^"], power);
  const term = level(["*", "/", "%"], factor);
  const sum = level(["+", "-", "~"], term);
  const test = level(["<", "<=", ">", ">=", "==", "!="], sum);
  const expression = level(["&&", "||"], test);
  const list = (): PmNode => {
    let left = expression();
    while (peek().kind === "comma") {
      next();
      left = binary(",", left, expression());
    }
    return left;
  };

  try {
    if (source === "") return { error: { start: 0, end: 0, message: "There is no expression." } };
    const node = list();
    const after = peek();
    if (after.kind !== "end") {
      if (after.kind === "close") fail(after, "“)” closes nothing.");
      if (after.kind === "error") fail(after, `Siril cannot read “${after.text}” here.`);
      fail(after, `${tokenWord(after)} cannot follow here: an operator is missing before it.`);
    }
    return { node };
  } catch (error) {
    if (error instanceof Stop) return { error: { start: error.start, end: error.end, message: error.message } };
    throw error;
  }
}

/** The images a tree reads, each once, in the order they are first met. */
export function imagesOf(node: PmNode, into: string[] = []): string[] {
  switch (node.kind) {
    case "image":
      if (!into.includes(node.name)) into.push(node.name);
      break;
    case "call":
      for (const arg of node.args) imagesOf(arg, into);
      break;
    case "prefix":
      imagesOf(node.operand, into);
      break;
    case "binary":
      imagesOf(node.left, into);
      imagesOf(node.right, into);
      break;
    case "number":
      break;
  }
  return into;
}

/** The names of images in an expression's text (I1 … I10 as tokens), each once, in order: the files `pm` loads. */
export function imagesNamed(source: string): string[] {
  const out: string[] = [];
  for (const token of tokens(source)) if (token.kind === "name" && pmImage(token.text) && !out.includes(token.text)) out.push(token.text);
  return out;
}

/**
 * The expression as the command line writes it: each image named as Siril's `pm` takes a file, `$name$`
 * (`file` gives each image's file, I1 → `I1` or `I2_r`). The text is that with its spaces out and its
 * parameters in, so what Siril reads is what was checked.
 */
export function commandExpression(source: string, file: (image: string) => string): string {
  let out = "";
  let at = 0;
  for (const token of tokens(source)) {
    if (token.kind === "end" || token.kind === "error") break;
    out += source.slice(at, token.start);
    out += token.kind === "name" && pmImage(token.text) ? `$${file(token.text)}$` : token.text;
    at = token.end;
  }
  return out + source.slice(at);
}
