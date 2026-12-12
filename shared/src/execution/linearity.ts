// Whether the images on a line are still linear or have been stretched, as far as the workflow itself says.
//
// An image file does not say which it is, and it matters: a tool made for stretched images does the wrong
// thing to a linear one (an LRGB combination takes its L image for a perceptual lightness; curves are drawn for an
// image as it is seen), and the other way round (deconvolution, colour calibration). So it is worked out from
// the steps. Each tool either gives one kind whatever it was fed, or passes on what arrived:
//
//   linear     what calibration and integration give;
//   stretched  what a stretch gives, and what the tools that need stretched images give;
//   unknown    what nothing says: files from a folder (unless their step says what they are), Pixel math,
//              and whatever is made from images of both kinds or of unknown kind.
//
// What a tool gives may also follow its settings, where they make it no stretch at all: a histogram
// transformation that moves only the clipping points (midtones at 0.5) is a linear transformation of the
// pixels, and leaves a linear image linear.
//
// A tool may need one kind on an input (`needs`). A line that brings the other kind there, known to be the
// other kind, is a mistake: it cannot be drawn, and where the workflow has come to hold one anyway (a stretch
// taken out upstream) its step says so and is not generated. What is unknown is let through.
//
// A tool may also be meant for one kind by convention only (`expects`): it works on the other, but is not
// what it was made for, or what its makers advise (unsharp masking on a linear image). A line that brings
// the other kind there is a warning: drawn, said on the line and on the step, never refused and never in
// the way of a generation.
//
// And a tool that works on both may have a setting that must say which arrives (`follows`: StarNet's
// "Linear image"). A line drawn into such an input sets it to what the line brings (following.ts); where it
// says the other all the same (the setting changed by hand, a stretch taken out upstream), the step says so
// beside the setting, with a button that sets it.
//
// This works on the steps that do something, composites taken apart (plan.ts), so that a line through the
// port of a composite carries what its ends say.
import {
  BLURX,
  CALIBRATE,
  COALESCE_FILE,
  COALESCE_FILESET,
  COLORIZE,
  CURVES,
  FILES,
  LIGHTNESS_MASK,
  SKY_MATCHING,
  BACKGROUND_MASK,
  BACKGROUND_MODEL,
  SURVEY_GRADIENT,
  LINEAR_FIT,
  MEASURE_PSF,
  NEUTRALIZE,
  REDUCE_STARS,
  reducesWithStarX,
  REGISTER,
  SELECT_SUBFRAMES,
  STACK,
  STARX,
} from "../tool/custom.ts";
import { curvesSettingsOf, isIdentityCurve } from "../tool/curves.ts";
import { ghsSettingsOf, keepsLinearity } from "../tool/ghs.ts";
import { mtfSettingsOf, type MtfLevels } from "../tool/mtf.ts";
import { isMaskOrMap } from "../tool/outputs.ts";
import type { FlatSource, FlatStep } from "./plan.ts";

export type Linearity = "linear" | "stretched" | "unknown";
type Known = Exclude<Linearity, "unknown">;

/** The values of the Files step's setting that says what its files are. */
export const LINEARITY_SETTING = "linearity";

/** What a rule that follows the settings is told of a step: its settings, and which of its inputs have a line. */
export interface StepSettings {
  readonly params: Readonly<Record<string, unknown>>;
  readonly connected: ReadonlySet<string>;
}

/**
 * A setting of a tool that must say which kind of image arrives on `port`: the value it is to have for each
 * kind (a kind not here may have any), and why, in words that follow "…, and Linear is on: ".
 */
export interface FollowingSetting {
  readonly field: string;
  readonly port: string;
  readonly values: Readonly<Partial<Record<Known, unknown>>>;
  readonly why: Readonly<Partial<Record<Known, string>>>;
  /** Given, the settings of a step the rule holds for; it holds for every step without. */
  readonly applies?: (params: Readonly<Record<string, unknown>>) => boolean;
}

/** What is known of one tool. */
export interface Rule {
  /**
   * What the tool's outputs are: one kind always; or what its setting `setting` says; or what a function of
   * its settings and of what arrives on its main input says; or (the default) what arrives there. A tool has
   * one answer for all its outputs.
   */
  readonly gives?: Linearity | { readonly setting: string } | ((step: StepSettings, arriving: Linearity) => Linearity);
  /** By input port id: the kind the tool is made for there. The other kind is refused. */
  readonly needs?: Readonly<Record<string, Known>>;
  /** By input port id: the kind the tool is meant for there by convention. The other kind is a warning. */
  readonly expects?: Readonly<Record<string, Known>>;
  /** Settings that must say which kind arrives. */
  readonly follows?: readonly FollowingSetting[];
}

const siril = (command: string): string => `tool_siril_${command}`;
const LINEAR: Rule = { gives: "linear" };
const STRETCHED: Rule = { gives: "stretched" };
const NEEDS_LINEAR: Rule = { needs: { in_image: "linear" } };
const NEEDS_STRETCHED: Rule = { gives: "stretched", needs: { in_image: "stretched" } };
/** The colour calibrations: the background reference is measured as the image is, and must be linear too. */
const EXPECTS_STRETCHED: Rule = { expects: { in_image: "stretched" } };
/** What a tool that makes a mask gives: a mask is used as it is, and looked at as it is, not as light. */
const MASK: Rule = { gives: "stretched" };

/** A stretch that, at some settings, is none: what arrives passes on unless `stretches` says the settings do stretch. */
const stretchUnless =
  (stretches: (step: StepSettings) => boolean) =>
  (step: StepSettings, arriving: Linearity): Linearity =>
    stretches(step) ? "stretched" : arriving;

/**
 * Whether a histogram transformation bends the pixels: a midtones balance other than 0.5. The clipping points
 * alone are a linear transformation of each channel (mtf.ts).
 */
export function histogramStretches(params: Readonly<Record<string, unknown>>): boolean {
  return levelsStretch(mtfSettingsOf(params));
}

/** The same of the levels themselves (mtf.ts): what the histogram step's live picture goes by. */
export function levelsStretch(levels: MtfLevels): boolean {
  return levels.mid !== 0.5;
}

/**
 * What is known of the tools, by tool id. A tool that is not here passes on what arrives and needs nothing.
 * (A tool's card says which kind of image it is made for too: knowledge/tools/<command or tool id>.md, `stage`.)
 */
const RULES: Readonly<Record<string, Rule>> = {
  [FILES.id]: { gives: { setting: LINEARITY_SETTING } },
  [MEASURE_PSF.id]: { gives: "unknown", expects: { in_image: "linear" } },
  [LIGHTNESS_MASK.id]: MASK,
  [BACKGROUND_MASK.id]: { ...MASK, expects: { in_image: "linear" } },
  // (a model of the sky taken out by subtraction is right only while the image is light as it was recorded)
  [BACKGROUND_MODEL.id]: { expects: { in_image: "linear" } },
  [SURVEY_GRADIENT.id]: { expects: { in_image: "linear", in_reference: "linear" } },
  // (a straight line between two images is what they share only while both are light as it was recorded)
  [LINEAR_FIT.id]: { expects: { in_image: "linear", in_reference: "linear" } },
  // (an offset of each channel makes the sky grey only while the sky is light as it was recorded)
  [NEUTRALIZE.id]: { expects: { in_image: "linear" } },
  [REDUCE_STARS.id]: {
    follows: [
      {
        field: "linear",
        port: "in_image",
        values: { linear: true, stretched: false },
        why: {
          linear: "the stars are looked for in it as if it were stretched, and StarNet finds few of them in a linear image",
          stretched: "StarNet would stretch it once more before looking for the stars",
        },
        // (StarXTerminator takes an image of either kind as it is, and the setting is not shown)
        applies: (params) => !reducesWithStarX(params),
      },
    ],
  },

  // preprocessing: what calibration and stacking give is linear
  [CALIBRATE.id]: LINEAR,
  [STACK.id]: LINEAR,
  [REGISTER.id]: { expects: { in_frames: "linear", in_reference: "linear" } },
  [SKY_MATCHING.id]: { expects: { in_frames: "linear", in_reference: "linear" } },
  [SELECT_SUBFRAMES.id]: { expects: { in_frames: "linear" } },
  [siril("find_cosme")]: { expects: { in_image: "linear" } },

  // the stretches. One that only moves the black point (or does nothing at all) leaves a linear image linear.
  [siril("mtf")]: { gives: stretchUnless(({ params }) => histogramStretches(params)) },
  [siril("asinh")]: { gives: stretchUnless(({ params }) => (params["stretch"] ?? 1) !== 0) },
  [siril("autostretch")]: STRETCHED,
  [siril("autoghs")]: STRETCHED,
  [siril("ght")]: {
    gives: ({ params }, arriving) => {
      const settings = ghsSettingsOf(params);
      if (keepsLinearity(settings)) return arriving;
      // (the inverse of a stretch may bring a stretched image back to linear, or not: nothing says)
      return settings.inverse && arriving === "stretched" ? "unknown" : "stretched";
    },
  },

  // made for images as they are seen
  [CURVES.id]: {
    ...NEEDS_STRETCHED,
    gives: stretchUnless(({ params }) => !isIdentityCurve(curvesSettingsOf(params).points)),
  },
  [siril("clahe")]: NEEDS_STRETCHED,
  [siril("lrgb")]: {
    gives: "stretched",
    needs: { in_l: "stretched", in_r: "stretched", in_g: "stretched", in_b: "stretched", in_rgb: "stretched" },
  },
  [siril("satu")]: EXPECTS_STRETCHED,
  [COLORIZE.id]: { gives: "stretched", expects: { in_image: "stretched" } },
  [siril("unsharp")]: EXPECTS_STRETCHED,
  [siril("wavelet")]: EXPECTS_STRETCHED,

  // made for linear images
  [BLURX.id]: NEEDS_LINEAR,
  [siril("rl")]: { expects: { in_image: "linear" } },
  [siril("pcc")]: NEEDS_LINEAR,
  [siril("spcc")]: NEEDS_LINEAR,
  [siril("subsky")]: { expects: { in_image: "linear" } },
  [siril("linear_match")]: { expects: { in_image: "linear", in_reference: "linear" } },

  // StarNet works on a stretched image, and stretches a linear one for itself when it is told to
  [siril("starnet")]: {
    follows: [
      {
        field: "stretch",
        port: "in_image",
        values: { linear: true, stretched: false },
        why: {
          linear: "StarNet looks for the stars in it as if it were stretched, and finds few of them",
          stretched: "StarNet would stretch it once more before looking for the stars",
        },
      },
    ],
  },
  // "Unscreen" makes the stars image that is screened back onto the starless one: for stretched images only
  [STARX.id]: {
    follows: [
      {
        field: "unscreen",
        port: "in_image",
        values: { linear: false },
        why: { linear: "a screen blend is for stretched images, and the stars of a linear one are added back as they are" },
      },
    ],
  },

  // anything at all
  [siril("pm")]: { gives: "unknown" },
};

/** The tools whose result is a mask: 0–1 data and no picture of the sky. */
const MASK_MAKERS: ReadonlySet<string> = new Set([LIGHTNESS_MASK.id, BACKGROUND_MASK.id]);

/** Whether a step of this tool gives a mask: black and white by its nature, which is no damage (picture/health.ts). */
export function makesMask(toolId: string): boolean {
  return MASK_MAKERS.has(toolId);
}

/** The rules by tool id, for the tests that hold them against the tools of this build. */
export const LINEARITY_RULES: Readonly<Record<string, Rule>> = RULES;

const ruleOf = (step: FlatStep): Rule => ruleFor(step.tool.id);
const ruleFor = (toolId: string): Rule => (Object.hasOwn(RULES, toolId) ? (RULES[toolId] ?? {}) : {});

/** Which of a step's inputs have a line. */
const connectedOf = (step: FlatStep): ReadonlySet<string> =>
  new Set(Object.entries(step.inputs).flatMap(([port, sources]) => (sources.length > 0 ? [port] : [])));

/** Inputs that go into a step without being what it works on: they say nothing of what comes out. */
const BESIDE = /^in_(mask|reference|master)/;
/**
 * The input a tool works on, where it has one of these: the first that it has. (A step run over a set on its
 * image, workflow/kinds.ts, works on each of its frames: what they are is what it passes on.)
 */
const MAIN = ["in_image", "in_frames", "in_files"];

/**
 * The inputs whose images a tool passes on: the one it works on, or for a tool that puts several together
 * (a combination, a blend, a coalesce) all of them.
 */
function passedOn(step: FlatStep): string[] {
  const ids = step.tool.inputs.map((port) => port.id as string);
  const main = MAIN.find((id) => ids.includes(id));
  if (main !== undefined && step.tool.id !== COALESCE_FILE.id && step.tool.id !== COALESCE_FILESET.id) return [main];
  return ids.filter((id) => !BESIDE.test(id));
}

/** Of several: what they all are, if they are all the same. */
function together(kinds: readonly Linearity[]): Linearity {
  const [first] = kinds;
  return first !== undefined && kinds.every((kind) => kind === first) ? first : "unknown";
}

/**
 * What one output of a step gives, the step giving `step` on its others: an extra output that is a mask or a map
 * (tool/outputs.ts, `kind: "unknown"`: no picture of the sky) is of no kind; the stars of a star remover, a
 * gradient model, a CFA image are of the kind of the result.
 */
function ofOutput(steps: ReadonlyMap<string, FlatStep>, source: FlatSource, step: Linearity): Linearity {
  const tool = steps.get(source.step)?.tool;
  if (tool === undefined) return step;
  return isMaskOrMap(tool.id, source.port) ? "unknown" : step;
}

/** What arrives from one output, `kinds` being what `linearities` says of the steps (of their results). */
export function linearityOn(steps: ReadonlyMap<string, FlatStep>, kinds: ReadonlyMap<string, Linearity>, source: FlatSource): Linearity {
  return ofOutput(steps, source, kinds.get(source.step) ?? "unknown");
}

/**
 * What the picture of one output is to be made as (server/src/engine/previews.ts): linear, stretched for the
 * screen if it is dark; stretched, shown as it is; unknown, as its median and what arrived say. It is what
 * `linearityOn` says, the workflow's own word on the step coming first (a Files step's "linear or stretched", a
 * stretch), except of a mask or a map (tool/outputs.ts, `kind: "unknown"`): 0–1 data and not light, shown as it
 * is, as a stretched image is, whatever the step's image is. The stars of a star remover and a gradient model
 * follow the image.
 */
export function pictureKindOn(steps: ReadonlyMap<string, FlatStep>, kinds: ReadonlyMap<string, Linearity>, source: FlatSource): Linearity {
  const tool = steps.get(source.step)?.tool;
  return tool !== undefined && isMaskOrMap(tool.id, source.port) ? "stretched" : linearityOn(steps, kinds, source);
}

const isKind = (value: unknown): value is Linearity => value === "linear" || value === "stretched" || value === "unknown";

/** What every step of `steps` gives on its outputs, by step id. A source that is not among `steps` is unknown. */
export function linearities(steps: ReadonlyMap<string, FlatStep>): Map<string, Linearity> {
  const found = new Map<string, Linearity>();
  const of = (id: string): Linearity => {
    const known = found.get(id);
    if (known !== undefined) return known;
    const step = steps.get(id);
    if (!step) return "unknown";
    found.set(id, "unknown"); // (a workflow has no loops; if one came to be, this ends it)
    const { gives } = ruleOf(step);
    const params: Readonly<Record<string, unknown>> = step.node.params;
    const arriving = (): Linearity =>
      together(passedOn(step).flatMap((port) => (step.inputs[port] ?? []).map((source) => ofOutput(steps, source, of(source.step)))));
    let kind: Linearity;
    if (typeof gives === "string") kind = gives;
    else if (typeof gives === "function") kind = gives({ params, connected: connectedOf(step) }, arriving());
    else if (gives) {
      const said = params[gives.setting];
      kind = isKind(said) ? said : "unknown";
    } else kind = arriving();
    found.set(id, kind);
    return kind;
  };
  for (const id of steps.keys()) of(id);
  return found;
}

/** An input of a step that needs one kind of image and is brought the other. */
/** An input brought an image of a kind its tool is not meant for (stretched or linear; with stars or starless: stars.ts). */
export interface KindWarning {
  /** The id of the flat step, and its input. */
  readonly step: string;
  readonly port: string;
  /** The outputs connected there that are known to be of the other kind. */
  readonly sources: readonly FlatSource[];
  /** In words: what the input takes, and what brings it the other. */
  readonly message: string;
}

export interface LinearityIssue extends KindWarning {
  readonly needs: Known;
}

const A: Readonly<Record<Known, string>> = { linear: "a linear image", stretched: "a stretched image" };
const BEFORE: Readonly<Record<Known, string>> = {
  linear: "it has been stretched before this step",
  stretched: "it has not been stretched yet",
};

/**
 * The inputs in `steps` brought the other kind than `table` says of their tool, in the order of the steps,
 * each said as `verb` ("takes") says.
 */
function wrongKinds(
  steps: ReadonlyMap<string, FlatStep>,
  kinds: ReadonlyMap<string, Linearity>,
  table: (rule: Rule) => Readonly<Record<string, Known>> | undefined,
  verb: string,
): LinearityIssue[] {
  const issues: LinearityIssue[] = [];
  for (const step of steps.values()) {
    const wants = table(ruleOf(step));
    if (!wants) continue;
    for (const port of step.tool.inputs) {
      const wanted = Object.hasOwn(wants, port.id) ? wants[port.id] : undefined;
      if (wanted === undefined) continue;
      const other: Known = wanted === "linear" ? "stretched" : "linear";
      const sources = (step.inputs[port.id] ?? []).filter((source) => linearityOn(steps, kinds, source) === other);
      if (sources.length === 0) continue;
      const names = [...new Set(sources.map((source) => `“${steps.get(source.step)?.label ?? source.step}”`))].join(" and ");
      issues.push({
        step: step.id,
        port: port.id,
        needs: wanted,
        sources,
        message: `“${port.label}” of ${step.tool.name} ${verb} ${A[wanted]}, and ${names} gives ${A[other]}: ${BEFORE[wanted]}`,
      });
    }
  }
  return issues;
}

/** Every input in `steps` that is brought the kind of image its tool is not made for, in the order of the steps. */
export function linearityIssues(
  steps: ReadonlyMap<string, FlatStep>,
  kinds: ReadonlyMap<string, Linearity> = linearities(steps),
): LinearityIssue[] {
  return wrongKinds(steps, kinds, (rule) => rule.needs, "takes");
}

/**
 * Every input in `steps` that is brought the other kind of image than its tool is meant for by convention: a
 * warning, which is said and changes nothing else (`needs` is then the kind it is meant for).
 */
export function linearityWarnings(
  steps: ReadonlyMap<string, FlatStep>,
  kinds: ReadonlyMap<string, Linearity> = linearities(steps),
): LinearityIssue[] {
  return wrongKinds(steps, kinds, (rule) => rule.expects, "is usually given");
}

/** What a tool needs on one of its inputs, if it needs one kind. */
export function neededOn(toolId: string, port: string): Known | undefined {
  const { needs } = ruleFor(toolId);
  return needs && Object.hasOwn(needs, port) ? needs[port] : undefined;
}

/** What a tool is meant for on one of its inputs by convention, if one kind. */
export function expectedOn(toolId: string, port: string): Known | undefined {
  const { expects } = ruleFor(toolId);
  return expects && Object.hasOwn(expects, port) ? expects[port] : undefined;
}

/** Whether a tool has anything to say of the kind of image on any of its inputs: a need, a convention or a setting that follows it. */
export function caresAboutKind(toolId: string): boolean {
  const rule = ruleFor(toolId);
  return rule.needs !== undefined || rule.expects !== undefined || rule.follows !== undefined;
}

/**
 * Whether a tool at these settings leaves a linear image linear: false for a stretch that stretches, true for
 * one whose settings make it none (a Histogram transformation with the midtones at 0.5) and for every tool that
 * passes on what arrives. What a step's live picture goes by to show its result as the engine's picture of it
 * will be: still linear, it gets a screen stretch.
 */
export function keepsLinear(
  toolId: string,
  params: Readonly<Record<string, unknown>>,
  connected: ReadonlySet<string> = new Set(),
): boolean {
  const { gives } = ruleFor(toolId);
  if (gives === undefined) return true;
  if (typeof gives === "function") return gives({ params, connected }, "linear") === "linear";
  return gives === "linear";
}

/** A setting of a step that says the other kind of image arrives than does. */
export interface SettingNote {
  /** The id of the flat step, the setting, and the input it is about. */
  readonly step: string;
  readonly field: string;
  readonly port: string;
  /** What arrives there, and the value the setting is to have for it. */
  readonly arriving: Known;
  readonly value: unknown;
  /** In words: what arrives, what the setting says, and why that is wrong. */
  readonly message: string;
}

const valueText = (value: unknown): string => (value === true ? "on" : value === false ? "off" : JSON.stringify(value));

/**
 * Every setting in `steps` that must say which kind of image arrives and says the other, in the order of the
 * steps. Only where all that arrives on its input is known to be of one kind.
 */
export function settingNotes(
  steps: ReadonlyMap<string, FlatStep>,
  kinds: ReadonlyMap<string, Linearity> = linearities(steps),
): SettingNote[] {
  const notes: SettingNote[] = [];
  for (const step of steps.values()) {
    for (const rule of ruleOf(step).follows ?? []) {
      if (rule.applies && !rule.applies(step.node.params)) continue;
      const sources = step.inputs[rule.port] ?? [];
      const arriving = together(sources.map((source) => linearityOn(steps, kinds, source)));
      if (sources.length === 0 || arriving === "unknown" || !Object.hasOwn(rule.values, arriving)) continue;
      const value = rule.values[arriving];
      const params: Readonly<Record<string, unknown>> = step.node.params;
      const field = Object.hasOwn(step.tool.fields, rule.field) ? step.tool.fields[rule.field] : undefined;
      const now = params[rule.field] ?? field?.default;
      if (now === value || field === undefined) continue;
      const port = step.tool.inputs.find((input) => input.id === rule.port)?.label ?? rule.port;
      notes.push({
        step: step.id,
        field: rule.field,
        port: rule.port,
        arriving,
        value,
        message:
          `${A[arriving][0]?.toUpperCase() ?? ""}${A[arriving].slice(1)} arrives on “${port}”, and ${field.label} is ${valueText(now)}: ` +
          `${rule.why[arriving] ?? ""}. Turn it ${valueText(value)}.`,
      });
    }
  }
  return notes;
}
