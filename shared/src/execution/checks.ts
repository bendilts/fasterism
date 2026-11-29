// The checks of a generated workflow (docs/checks.md): the quality checks of the assistant's skill
// (.claude/skills/fasterism-workflows/SKILL.md, "Quality checks, phase by phase") that numbers alone can make, made
// by the app itself on what the last run of each step gave, with a fix offered where one is a change the app can
// make: settings found for the stretch (../picture/stretchguess.ts), Background neutralization put in before it,
// the standard block Remove noise stars put in before a combination.
//
// Everything is read from what the engine keeps beside every picture (../picture/values.ts), through `read`: nothing
// is run here. What a step gave is found by the step's last attempt as the workflow is now (its fingerprint), so a
// step changed since it was generated has nothing to check, and the run check says so first.
//
// The steps are found by what they are, not by where a builder put them, so that a workflow made by hand is
// checked as one built by "Start from your frames" is:
//   the stretch     a Generalised hyperbolic stretch (not a black point) that a linear image arrives at; with the
//                   black point pass that feeds it, if there is one, and the hyperbolic pass that its result goes
//                   on to, if there is one (the contrast pass)
//   the colour      the linear image that goes into the stretch, before any star removal on the way
//   the masters     what goes into a channel combination, or for an image of one channel the linear image
//   noise stars     each linear match whose result goes into a channel combination, against its reference
//   the final       what goes into each JPEG
import { linearityOn, type Linearity } from "./linearity.ts";
import type { FlatSource, FlatStep } from "./plan.ts";
import type { StepRecord } from "../generation.ts";
import { blockMedians, BLOWN, SKY_RANGE, skyAndSubject, SUBJECT_RANGE, TINT, TRACE, shareAtZero, shareFrom } from "../picture/health.ts";
import { noiseStarsIn, noiseStarTiles } from "../picture/noisestars.ts";
import type { RegionRectangle } from "../picture/regionstatistics.ts";
import { guessStretch, predictStretch, type Predicted } from "../picture/stretchguess.ts";
import type { PictureHistogram, PictureStatistics, PictureValues } from "../picture/values.ts";
import { COLORIZE, JPEG } from "../tool/custom.ts";
import { ghsSettingsOf, isIdentity, type GhsSettings } from "../tool/ghs.ts";

/** What is kept beside one picture: all a check reads of an image. */
export interface Measured {
  readonly statistics: PictureStatistics;
  readonly histogram: PictureHistogram;
  readonly values: PictureValues;
}

export const CHECK_PHASES = ["run", "masters", "noise", "colour", "stretch", "final"] as const;
export type CheckPhase = (typeof CHECK_PHASES)[number];
export const PHASE_TITLES: Readonly<Record<CheckPhase, string>> = {
  run: "The run",
  masters: "Each master's background",
  noise: "Noise stars",
  colour: "The colour, still linear",
  stretch: "The stretch",
  final: "The final image",
};

/** A master's background whose darker half spans this many of its noise, or more, is uneven; half of that is worth a note. */
export const UNEVEN = 1;
/** A share of a channel blown or crushed beyond this is a problem; between a trace (health.ts TRACE) and this, a note. */
export const DAMAGE = 0.01;
/** Lone stars per megapixel from which a channel has noise stars worth taking out, and from which they are worth a note. */
export const NOISE_STARS = 15;
export const SOME_NOISE_STARS = 10;

/** What each phase's check looks at and the bands it judges by, in words: what the panel shows under the phase. */
export const PHASE_ABOUT: Readonly<Record<CheckPhase, string>> = {
  run: "Every step that leads to a JPEG has to have been generated as the workflow is now: a step that failed, or changed since it was generated, leaves nothing to measure after it.",
  masters:
    "How flat each linear master's background is, before anything is stretched. The image is cut into blocks (12 across), each the median of its pixels so that stars drop out; the darkest tenth is the sky. The darker half of the blocks, less the sky, should all be about the same: their spread is measured in units of the image's noise. Under 0.5: even. 0.5 to 1: nearly even, a note. 1 or more: a gradient left in, which a stretch shows as a slope, a band or a lifted corner. A frame filled with nebulosity reads high without any gradient, as its darker half is nebula.",
  noise:
    "Specks of one channel that look like stars and are not: noise and hot pixels that sharpening and denoising made star-sized. Real stars are in every channel, so on three full-size tiles of each matched channel the compact bright points that the reference (Hα) has nothing at are counted, a megapixel. Under 10: few, nothing to do. 10 to 15: some, a note. 15 or more: many, which a hard stretch shows as small stars of the channel's colour.",
  colour:
    "The colour of the sky (the darkest tenth of the blocks) of the linear colour image that goes into the stretch. Its three channels should be within 5 % of their mean; more is a tint, which the stretch magnifies into a coloured background.",
  stretch:
    "What the stretch makes of the image (the starless one, where the stars are taken out first). Blown (at 0.99 or above) and crushed (at 0), counting only what the stretch itself made so: up to 0.1 % of a channel is fine, to 1 % a note, beyond that a problem. The sky (the darkest tenth of the blocks) is aimed at 0.06 to 0.12: dark, and not black. The brightest twentieth of the blocks at 0.3 to 0.8: well up, and not white. The sky's channels within 5 % of their mean. Outside these is a note: the look is partly taste.",
  final:
    "The image the JPEG is made of, stars and all, by the same measures as the stretch: here star cores at white are as they should be, so blown is only ever a note; crushed beyond 1 % is a problem. Notes say where the sky or the brightest parts sit outside the usual ranges, or a tinted sky (not for one channel shown in a colour).",
};

/** A change the app can make that answers a finding. */
export type CheckFix =
  /** Generate every step that leads to a result. */
  | { readonly kind: "generate"; readonly label: string }
  /** Set these settings of these steps (each by its flat id: composite ids and its own, joined by "/"), as one edit. */
  | {
      readonly kind: "settings";
      readonly label: string;
      readonly changes: readonly { readonly step: string; readonly params: Readonly<Record<string, unknown>> }[];
      /** What the change is expected to give, in words. */
      readonly expect: string;
    }
  /** Put a Background neutralization step on the line into `step`'s `port`. */
  | { readonly kind: "neutralize"; readonly label: string; readonly step: string; readonly port: string }
  /**
   * Put the standard block Remove noise stars between the matched channels and the combination: `combination` is the
   * Channel combination step, `channels` the linear match steps whose results go into it (one or two), each by flat id.
   */
  | { readonly kind: "noiseStars"; readonly label: string; readonly combination: string; readonly channels: readonly string[] };

export interface CheckFinding {
  readonly phase: CheckPhase;
  /** `pass`: the check holds. `note`: outside what is usual, maybe taste. `problem`: the check fails. */
  readonly level: "pass" | "note" | "problem";
  readonly title: string;
  /** What was measured and what it means, in a sentence or two, with the numbers and the band they are in. */
  readonly detail: string;
  /** The step it is about, by flat id, to be shown. */
  readonly step?: string;
  readonly fix?: CheckFix;
  /** The numbers it is judged by, each against its bands: what the panel draws as a coloured bar with a pointer. */
  readonly gauges?: readonly Gauge[];
}

/**
 * One number of a check against the bands it is judged by: from `from`, each band up to its `to`, in order, at the
 * level a value in it is. The last band's `to` is only where the bar ends: a value beyond it is shown at the end.
 */
export interface Gauge {
  readonly label: string;
  readonly value: number;
  /** The value as the finding says it ("0.24 × noise", "1.2 %"). */
  readonly shown: string;
  readonly from: number;
  readonly bands: readonly { readonly to: number; readonly level: CheckFinding["level"] }[];
}

/**
 * Where on its bar a gauge's pointer is, from 0 to 1: every band is as wide as every other (the bands of blown
 * pixels are 0.1 % and 1 % wide, of the sky some hundredths: each is to be seen), the value placed in a straight
 * line within its band.
 */
export function gaugePosition(gauge: Gauge): number {
  const count = gauge.bands.length;
  if (count === 0) return 0;
  let low = gauge.from;
  for (let at = 0; at < count; at++) {
    const high = gauge.bands[at]?.to ?? low;
    if (gauge.value <= high || at === count - 1) {
      const within = high > low ? (gauge.value - low) / (high - low) : 1;
      return Math.min(1, Math.max(0, (at + Math.min(1, Math.max(0, within))) / count));
    }
    low = high;
  }
  return 1;
}

/** The bands the checks judge by, as gauges draw them (the same numbers as the judgements below). */
const SPREAD_BANDS: Gauge["bands"] = [
  { to: UNEVEN / 2, level: "pass" },
  { to: UNEVEN, level: "note" },
  { to: 2 * UNEVEN, level: "problem" },
];
const NOISE_STAR_BANDS: Gauge["bands"] = [
  { to: SOME_NOISE_STARS, level: "pass" },
  { to: NOISE_STARS, level: "note" },
  { to: 2 * NOISE_STARS, level: "problem" },
];
const TINT_BANDS = (beyond: CheckFinding["level"]): Gauge["bands"] => [
  { to: TINT, level: "pass" },
  { to: 4 * TINT, level: beyond },
];
const DAMAGE_BANDS = (beyond: CheckFinding["level"]): Gauge["bands"] => [
  { to: TRACE, level: "pass" },
  { to: DAMAGE, level: "note" },
  { to: 5 * DAMAGE, level: beyond },
];
/** The sky is dark under this (a note): SKY_RANGE's low end less a hundredth, which a stretch may well land a little under. */
const SKY_DARK = SKY_RANGE[0] - 0.01;
const SKY_BANDS: Gauge["bands"] = [
  { to: SKY_DARK, level: "note" },
  { to: SKY_RANGE[1], level: "pass" },
  { to: 0.3, level: "note" },
];
/** The brightest parts are very bright over this (a note). */
const SUBJECT_BRIGHT = SUBJECT_RANGE[1] + 0.1;
const SUBJECT_BANDS: Gauge["bands"] = [
  { to: SUBJECT_RANGE[0], level: "note" },
  { to: SUBJECT_BRIGHT, level: "pass" },
  { to: 1, level: "note" },
];

export interface CheckInput {
  readonly steps: ReadonlyMap<string, FlatStep>;
  readonly kinds: ReadonlyMap<string, Linearity>;
  /** The last attempt at each step as it is now, by flat id. */
  readonly attempts: ReadonlyMap<string, StepRecord>;
  /** What is kept beside the picture of an image, by its hash; undefined where it is not (made before these were kept). */
  readonly read: (hash: string) => Promise<Measured | undefined>;
  /**
   * The size of the image a picture is of, and a rectangle of it at full size: what the noise star check reads. Without
   * them that check is not made (it reads a few megapixels of two images, and is the slow one).
   */
  readonly size?: (hash: string) => Promise<{ readonly width: number; readonly height: number } | undefined>;
  readonly region?: (hash: string, box: RegionRectangle) => Promise<PictureValues | undefined>;
}

const GHS = "tool_siril_ght";
const STAR_REMOVERS: Readonly<Record<string, string>> = {
  tool_siril_starnet: "out_image",
  tool_app_reducestars: "out_starless",
  tool_app_starxterminator: "out_image",
};
const COMBINATIONS = ["tool_siril_rgbcomp"];
const LINEAR_MATCHES = ["tool_app_linearfit", "tool_siril_linear_match"];
/** What a step of the standard block (or a composite of the user's of that name) is called after it: the block is there. */
const NOISE_STARS_BLOCK = "Remove noise stars";

const NAMES: Readonly<Record<number, readonly string[]>> = { 1: ["K"], 3: ["R", "G", "B"] };
const level = (value: number): string => (value === 0 ? "0" : value < 0.01 ? value.toPrecision(2) : value.toFixed(3));
const levels = (values: readonly number[]): string =>
  values.length === 1 ? level(values[0] ?? 0) : values.map((value, at) => `${NAMES[values.length]?.[at] ?? at} ${level(value)}`).join(", ");
const percent = (share: number): string =>
  share === 0 ? "0 %" : share < 0.0001 ? "under 0.01 %" : `${(share * 100).toFixed(share < 0.01 ? 2 : 1)} %`;
/** A share as a gauge shows it, short enough for its column: "<0.01 %". */
const shortPercent = (share: number): string => (share > 0 && share < 0.0001 ? "<0.01 %" : percent(share));
const mean = (values: readonly number[]): number =>
  values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;

/** How far the sky's channels are from their mean, as a share of it; 0 for one channel. The worst channel, by name. */
function tintOf(sky: readonly number[]): { readonly share: number; readonly channel: string } {
  if (sky.length !== 3) return { share: 0, channel: "" };
  const average = mean(sky);
  if (!(average > 0)) return { share: 0, channel: "" };
  let worst = 0;
  sky.forEach((value, at) => {
    if (Math.abs(value - average) > Math.abs((sky[worst] ?? 0) - average)) worst = at;
  });
  const off = ((sky[worst] ?? 0) - average) / average;
  return { share: Math.abs(off), channel: `${NAMES[3]?.[worst] ?? ""} ${off > 0 ? "+" : "−"}${Math.abs(off * 100).toFixed(1)} %` };
}

/** How uneven a linear image's background is: the span of the darker half of its blocks less the sky, in units of the noise, the worst channel. */
export function unevenness(measured: Measured): number {
  const blocks = blockMedians(measured.values);
  const { sky } = skyAndSubject(blocks);
  let worst = 0;
  blocks.channels.forEach((grid, at) => {
    const noise = (measured.statistics.channels[at]?.mad ?? 0) * 1.4826;
    if (!(noise > 0)) return;
    const sorted = grid.map((value) => (value - (sky[at] ?? 0)) / noise).sort((a, b) => a - b);
    const half = sorted.slice(0, Math.max(1, Math.ceil(sorted.length / 2)));
    worst = Math.max(worst, (half.at(-1) ?? 0) - (half[0] ?? 0));
  });
  return worst;
}

/** A stretch found in the workflow: the pass that stretches a linear image, the black point before it and the contrast pass after it. */
interface StretchChain {
  readonly main: FlatStep;
  readonly blackPoint: FlatStep | undefined;
  readonly contrast: FlatStep | undefined;
  /** The linear image the stretch is of, before any star removal on the way to it. */
  readonly linear: FlatSource | undefined;
  /** Where Background neutralization would go: the input that linear image arrives on. */
  readonly into: { readonly step: string; readonly port: string } | undefined;
}

const sourcesOn = (step: FlatStep | undefined, port: string): readonly FlatSource[] =>
  step && Object.hasOwn(step.inputs, port) ? (step.inputs[port] ?? []) : [];
const onlySource = (step: FlatStep | undefined, port: string): FlatSource | undefined => {
  const sources = sourcesOn(step, port);
  return sources.length === 1 ? sources[0] : undefined;
};

/**
 * Whether what an output gives is linear: as the workflow says (linearity.ts), or, where it cannot say (a step of
 * another maker's program, a composite of the user's), as its last run said, by its picture having had to be
 * stretched for the screen.
 */
function isLinear(input: Pick<CheckInput, "steps" | "kinds" | "attempts">, source: FlatSource): boolean {
  const said = linearityOn(input.steps, input.kinds, source);
  if (said !== "unknown") return said === "linear";
  return input.attempts.get(source.step)?.stretched?.includes(source.port) === true;
}

/** The steps that lead to these, they among them, by flat id. */
function behind(steps: ReadonlyMap<string, FlatStep>, ends: readonly FlatStep[]): Set<string> {
  const seen = new Set<string>();
  const queue = ends.map((step) => step.id);
  while (queue.length > 0) {
    const id = queue.pop() ?? "";
    if (seen.has(id)) continue;
    seen.add(id);
    for (const sources of Object.values(steps.get(id)?.inputs ?? {})) for (const source of sources) queue.push(source.step);
  }
  return seen;
}

function stretchChains(input: Pick<CheckInput, "steps" | "kinds" | "attempts">): StretchChain[] {
  const { steps } = input;
  const all = [...steps.values()];
  const readers = (source: FlatSource): FlatStep[] =>
    all.filter((step) => sourcesOn(step, "in_image").some((from) => from.step === source.step && from.port === source.port));
  return all.flatMap((main): StretchChain[] => {
    if (main.node.tool !== GHS) return [];
    const settings = ghsSettingsOf(main.node.params);
    const arriving = onlySource(main, "in_image");
    if (settings.stretch === "linstretch" || !arriving || !isLinear(input, arriving)) return [];
    const before = steps.get(arriving.step);
    const blackPoint = before?.node.tool === GHS && ghsSettingsOf(before.node.params).stretch === "linstretch" ? before : undefined;
    const next = readers({ step: main.id, port: "out_image" });
    const contrast =
      next.length === 1 && next[0]?.node.tool === GHS && ghsSettingsOf(next[0].node.params).stretch !== "linstretch" ? next[0] : undefined;
    // back from the first pass through a star removal, to the linear image with its stars
    const first = blackPoint ?? main;
    const into = onlySource(first, "in_image");
    const remover = into ? steps.get(into.step) : undefined;
    const behindRemover = remover && STAR_REMOVERS[remover.node.tool] === into?.port ? onlySource(remover, "in_image") : undefined;
    return [
      {
        main,
        blackPoint,
        contrast,
        linear: behindRemover ?? into,
        into: behindRemover && remover ? { step: remover.id, port: "in_image" } : into ? { step: first.id, port: "in_image" } : undefined,
      },
    ];
  });
}

/** Every check of the workflow that can be made, in the order of the phases. */
export async function checkWorkflow(input: CheckInput): Promise<CheckFinding[]> {
  const { steps, attempts } = input;
  const findings: CheckFinding[] = [];
  const all = [...steps.values()];
  const label = (id: string): string => steps.get(id)?.label ?? id;
  const imageOf = (source: FlatSource | undefined): string | undefined =>
    source === undefined ? undefined : attempts.get(source.step)?.images?.[source.port];
  const memo = new Map<string, Promise<Measured | undefined>>();
  const read = (hash: string | undefined): Promise<Measured | undefined> => {
    if (hash === undefined) return Promise.resolve(undefined);
    let found = memo.get(hash);
    if (!found) memo.set(hash, (found = input.read(hash).catch(() => undefined)));
    return found;
  };

  // ---- the run: everything generated as it is now, nothing failed
  const jpegs = all.filter((step) => step.node.tool === JPEG.id);
  // (what leads to no result, as the slots of Common crop that nothing comes into, is never run: not missing)
  const needed = jpegs.length > 0 ? behind(steps, jpegs) : new Set(steps.keys());
  const missing = all.filter((step) => needed.has(step.id) && !attempts.has(step.id));
  const failed = all.filter((step) => attempts.get(step.id)?.status === "error");
  for (const step of failed)
    findings.push({
      phase: "run",
      level: "problem",
      title: `${step.label} failed`,
      detail: attempts.get(step.id)?.message ?? "It failed, and said nothing of why: its log may.",
      step: step.id,
    });
  if (missing.length > 0)
    findings.push({
      phase: "run",
      level: "problem",
      title: "Not generated as it is now",
      detail: `${missing.length === 1 ? "1 step has" : `${missing.length} steps have`} not been generated since ${missing.length === 1 ? "it" : "they"} or what comes before changed, so what ${missing.length === 1 ? "it gives" : "they give"} cannot be checked: ${missing
        .slice(0, 3)
        .map((step) => step.label)
        .join(", ")}${missing.length > 3 ? ", …" : ""}.`,
      fix: { kind: "generate", label: "Generate everything" },
    });
  if (jpegs.length === 0)
    findings.push({
      phase: "run",
      level: "note",
      title: "No JPEG step",
      detail: "The final image is the one a JPEG step is given: without one, it is not checked.",
    });
  if (failed.length === 0 && missing.length === 0)
    findings.push({
      phase: "run",
      level: "pass",
      title: "Everything generated",
      detail: `All ${all.length} steps were generated as they are now.`,
    });

  const chains = stretchChains(input);

  // ---- each master's background: even, within a fraction of the noise
  const masters = new Map<string, FlatSource>();
  for (const step of all)
    if (COMBINATIONS.includes(step.node.tool))
      for (const port of ["in_r", "in_g", "in_b"]) {
        const source = onlySource(step, port);
        if (source) masters.set(`${source.step}.${source.port}`, source);
      }
  if (masters.size === 0)
    for (const chain of chains) if (chain.linear) masters.set(`${chain.linear.step}.${chain.linear.port}`, chain.linear);
  for (const source of masters.values()) {
    const measured = await read(imageOf(source));
    if (!measured) continue;
    const span = unevenness(measured);
    const name = label(source.step);
    const spread: Gauge = { label: "Background spread", value: span, shown: `${span.toFixed(2)} × noise`, from: 0, bands: SPREAD_BANDS };
    findings.push({
      gauges: [spread],
      ...(span >= UNEVEN
        ? {
            phase: "masters",
            level: "problem",
            title: `${name}: an uneven background`,
            detail: `A gradient left in, which the stretch will show as a slope or a lifted corner. If the frame is mostly nebulosity, that may be the nebula: the survey gradient blocks tell the two apart. Otherwise put Starless gradient removal before its linear block, or change that block's background model.`,
            step: source.step,
          }
        : {
            phase: "masters",
            level: span >= UNEVEN / 2 ? "note" : "pass",
            title: `${name}: ${span >= UNEVEN / 2 ? "nearly even" : "even"}`,
            detail: span >= UNEVEN / 2 ? "A trace of gradient, or faint nebulosity in the darker half: worth a look at the picture." : "",
            step: source.step,
          }),
    });
  }

  // ---- noise stars: lone points of a matched channel that its reference has nothing at
  const cleaned = all.some((step) => step.label.startsWith(`${NOISE_STARS_BLOCK} ›`));
  if (input.size && input.region && !cleaned)
    for (const combination of all.filter((step) => COMBINATIONS.includes(step.node.tool))) {
      const matched = [
        ...new Set(
          ["in_r", "in_g", "in_b"].flatMap((port) => {
            const source = onlySource(combination, port);
            return source && LINEAR_MATCHES.includes(steps.get(source.step)?.node.tool ?? "") ? [source.step] : [];
          }),
        ),
      ];
      const counted: { step: string; lone: number; peaks: number; perMegapixel: number }[] = [];
      for (const id of matched) {
        const channel = imageOf({ step: id, port: "out_image" });
        const reference = imageOf(onlySource(steps.get(id), "in_reference"));
        const size = channel === undefined ? undefined : await input.size(channel).catch(() => undefined);
        if (channel === undefined || reference === undefined || !size) continue;
        let peaks = 0;
        let lone = 0;
        let pixels = 0;
        for (const box of noiseStarTiles(size.width, size.height)) {
          const [own, theirs] = await Promise.all(
            [input.region(channel, box), input.region(reference, box)].map((made) => made.catch(() => undefined)),
          );
          if (!own || !theirs) continue;
          const found = noiseStarsIn(own, theirs);
          peaks += found.peaks;
          lone += found.lone;
          pixels += found.pixels;
        }
        if (pixels > 0) counted.push({ step: id, lone, peaks, perMegapixel: (lone / pixels) * 1e6 });
      }
      const many = counted.filter(({ perMegapixel }) => perMegapixel >= NOISE_STARS);
      const fix: CheckFix | undefined =
        matched.length > 0 && matched.length <= 2 && !combination.id.includes("/") && matched.every((id) => !id.includes("/"))
          ? { kind: "noiseStars", label: "Put Remove noise stars before the combination", combination: combination.id, channels: matched }
          : undefined;
      for (const { step, lone, peaks, perMegapixel } of counted) {
        const found = perMegapixel >= NOISE_STARS ? "problem" : perMegapixel >= SOME_NOISE_STARS ? "note" : "pass";
        findings.push({
          phase: "noise",
          level: found,
          title: `${label(step)}: ${found === "pass" ? "few noise stars" : `${Math.round(perMegapixel)} noise stars a megapixel`}`,
          detail:
            `Of ${peaks} star-like points sampled, ${lone} have nothing at them in the reference: ${Math.round(perMegapixel)} a megapixel. ` +
            (found === "pass"
              ? "Real stars are in every channel; these few are not worth a step."
              : "Specks of noise that sharpening and denoising made star-sized: a hard stretch shows them as small stars of this channel's colour. Remove noise stars takes them out, and keeps the real stars."),
          step,
          gauges: [
            {
              label: "Lone stars",
              value: perMegapixel,
              shown: `${Math.round(perMegapixel)} a megapixel`,
              from: 0,
              bands: NOISE_STAR_BANDS,
            },
          ],
          ...(found !== "pass" && fix && many.length > 0 ? { fix } : {}),
        });
      }
    }

  // ---- the colour, still linear: a neutral sky
  const linears = new Map<string, { source: FlatSource; into: StretchChain["into"] }>();
  for (const chain of chains)
    if (chain.linear) linears.set(`${chain.linear.step}.${chain.linear.port}`, { source: chain.linear, into: chain.into });
  for (const { source, into } of linears.values()) {
    const measured = await read(imageOf(source));
    if (!measured || measured.values.channels.length !== 3) continue;
    const { sky } = skyAndSubject(blockMedians(measured.values));
    const tint = tintOf(sky);
    const name = label(source.step);
    const tinted: Gauge = { label: "Sky tint", value: tint.share, shown: shortPercent(tint.share), from: 0, bands: TINT_BANDS("problem") };
    findings.push({
      gauges: [tinted],
      ...(tint.share > TINT
        ? {
            phase: "colour",
            level: "problem",
            title: `${name}: a tinted sky`,
            detail: `The sky's channels are ${levels(sky)}: ${tint.channel} of their mean. A stretch magnifies that into a coloured background. Background neutralization before the stretch evens them.`,
            step: source.step,
            ...(into
              ? {
                  fix: {
                    kind: "neutralize" as const,
                    label: "Put Background neutralization before the stretch",
                    step: into.step,
                    port: into.port,
                  },
                }
              : {}),
          }
        : {
            phase: "colour",
            level: "pass",
            title: `${name}: a neutral sky`,
            detail: `The sky's channels are ${levels(sky)}.`,
            step: source.step,
          }),
    });
  }

  // ---- the stretch: nothing blown or crushed by it, the sky dark and the subject well up
  for (const chain of chains) {
    const end = chain.contrast ?? chain.main;
    const arriving = onlySource(chain.main, "in_image");
    const [before, after] = await Promise.all([read(imageOf(arriving)), read(imageOf({ step: end.id, port: "out_image" }))]);
    if (!after) continue;
    const said = judgeStretched(after, before);
    // a contrast pass left doing nothing: the stretch before it does all the work, and is set as if alone
    const idle = chain.contrast !== undefined && isIdentity(ghsSettingsOf(chain.contrast.node.params));
    const both = idle && before ? guessFor(chain, before, true, arriving) : undefined;
    const guess = !idle && before ? guessFor(chain, before, false, arriving) : undefined;
    findings.push({
      phase: "stretch",
      level: said.problems.length > 0 ? "problem" : said.notes.length > 0 ? "note" : "pass",
      title: `${label(end.id)}: ${said.problems.length > 0 ? said.problems.join(", ") : said.notes.length > 0 ? said.notes.join(", ") : "within the targets"}`,
      detail: said.detail,
      step: end.id,
      gauges: said.gauges,
      // (a tinted sky is no fault of the stretch: uneven-sky, "One tint everywhere")
      ...(guess && (said.problems.length > 0 || said.notes.some((note) => note !== "sky tinted")) ? { fix: guess } : {}),
    });
    if (idle && chain.contrast)
      findings.push({
        phase: "stretch",
        level: "note",
        title: `${label(chain.contrast.id)}: the contrast pass does nothing`,
        detail:
          "Its strength is 0, so the stretch before it does all the work, and whatever lifts the faint parts takes the bright ones up with it. " +
          "Guessing the two together sets the first to leave the brightest parts room, and the contrast pass to give the subject its depth in that room.",
        step: chain.contrast.id,
        ...(both ? { fix: both } : {}),
      });
  }

  // ---- the final image: the same, with the stars back (their cores may be white)
  for (const jpeg of jpegs) {
    const source = onlySource(jpeg, "in_image");
    const measured = await read(imageOf(source));
    if (!measured || !source) continue;
    // (an image of one channel shown in a colour has a coloured sky on purpose)
    const colourized = [...behind(steps, [jpeg])].some((id) => steps.get(id)?.node.tool === COLORIZE.id);
    const said = judgeStretched(measured, undefined, true, colourized);
    findings.push({
      phase: "final",
      level: said.problems.length > 0 ? "problem" : said.notes.length > 0 ? "note" : "pass",
      title: `${label(source.step)}: ${said.problems.length > 0 ? said.problems.join(", ") : said.notes.length > 0 ? said.notes.join(", ") : "within the targets"}`,
      detail: said.detail,
      step: source.step,
      gauges: said.gauges,
    });
  }
  return findings;
}

/** What a stretched image's numbers say against the targets: its problems and its notes, in a few words each, and the numbers. */
function judgeStretched(
  after: Measured,
  before: Measured | undefined,
  starsIn = false,
  colourized = false,
): { readonly problems: string[]; readonly notes: string[]; readonly detail: string; readonly gauges: Gauge[] } {
  const { channels } = after.histogram;
  const blown = channels.map((counts) => shareFrom(counts, BLOWN));
  const crushed = channels.map(shareAtZero);
  const blownBefore = before?.histogram.channels.map((counts) => shareFrom(counts, BLOWN)) ?? [];
  const crushedBefore = before?.histogram.channels.map(shareAtZero) ?? [];
  const { sky, subject } = skyAndSubject(blockMedians(after.values));
  const problems: string[] = [];
  const notes: string[] = [];
  // (what the step made so: beyond what arrived; of a channel, the worst)
  const made = (shares: readonly number[], was: readonly number[]): number =>
    Math.max(0, ...shares.map((share, at) => share - Math.min(share, was[at] ?? 0)));
  const blownBy = made(blown, blownBefore);
  const crushedBy = made(crushed, crushedBefore);
  // fine up to a trace, a note up to DAMAGE, a problem beyond; with the stars back their cores are white, as they
  // should be: blown is then never more than a note
  if (blownBy > DAMAGE && !starsIn) problems.push(`${percent(blownBy)} blown`);
  else if (blownBy > TRACE) notes.push(`${percent(blownBy)} blown`);
  if (crushedBy > DAMAGE) problems.push(`${percent(crushedBy)} crushed`);
  else if (crushedBy > TRACE) notes.push(`${percent(crushedBy)} crushed`);
  const skyLevel = mean(sky);
  if (skyLevel > SKY_RANGE[1]) notes.push("sky bright");
  else if (skyLevel < SKY_DARK) notes.push("sky dark");
  const tint = tintOf(sky);
  if (tint.share > TINT && !colourized) notes.push("sky tinted");
  const top = Math.max(...subject);
  if (top < SUBJECT_RANGE[0]) notes.push("subject dim");
  else if (top > SUBJECT_BRIGHT) notes.push("subject very bright");
  // (what the gauges do not say: each channel of a colour image, and what arrived blown or black already)
  const totals = { blown: Math.max(...blown), crushed: Math.max(...crushed) };
  const detail = [
    ...(sky.length === 3
      ? [`Sky ${levels(sky)}${tint.share > TINT ? ` (${tint.channel} of the mean)` : ""}; brightest parts ${levels(subject)}.`]
      : []),
    ...(before && (totals.blown > blownBy + 0.00005 || totals.crushed > crushedBy + 0.00005)
      ? [`In all ${percent(totals.blown)} is blown and ${percent(totals.crushed)} at 0, the rest of it arriving so.`]
      : []),
  ].join(" ");
  const gauges: Gauge[] = [
    { label: "Sky", value: skyLevel, shown: level(skyLevel), from: 0, bands: SKY_BANDS },
    { label: "Brightest parts", value: top, shown: level(top), from: 0, bands: SUBJECT_BANDS },
    {
      label: starsIn ? "Blown" : "Blown by the stretch",
      value: blownBy,
      shown: shortPercent(blownBy),
      from: 0,
      bands: DAMAGE_BANDS(starsIn ? "note" : "problem"),
    },
    {
      label: starsIn ? "At 0" : "At 0 by the stretch",
      value: crushedBy,
      shown: shortPercent(crushedBy),
      from: 0,
      bands: DAMAGE_BANDS("problem"),
    },
    ...(sky.length === 3 && !colourized
      ? [{ label: "Sky tint", value: tint.share, shown: shortPercent(tint.share), from: 0, bands: TINT_BANDS("note") }]
      : []),
  ];
  return { problems, notes, detail, gauges };
}

/** The guesses made, by the image and the settings they were made for: the checks are made again and again, the guess is the slow part. */
const guesses = new Map<string, CheckFix | undefined>();
const GUESSES_KEPT = 24;

/**
 * The settings the stretch guess finds for a chain, as a fix, with what it expects; undefined where it finds none.
 * `contrastWanted`: the contrast pass is set even where it gains little (the fix of a contrast pass left doing
 * nothing). `source` is where the image arriving came from, by which the guess is remembered.
 */
function guessFor(chain: StretchChain, before: Measured, contrastWanted: boolean, source: FlatSource | undefined): CheckFix | undefined {
  const key = JSON.stringify([source, before.statistics, chain.main.node.params, chain.contrast?.node.params ?? null, contrastWanted]);
  if (guesses.has(key)) return guesses.get(key);
  const fix = makeGuess(chain, before, contrastWanted);
  guesses.set(key, fix);
  if (guesses.size > GUESSES_KEPT) guesses.delete(guesses.keys().next().value ?? "");
  return fix;
}

function makeGuess(chain: StretchChain, before: Measured, contrastWanted: boolean): CheckFix | undefined {
  const arriving = { values: before.values, histogram: before.histogram, channels: before.statistics.channels };
  const stretch: GhsSettings = ghsSettingsOf(chain.main.node.params);
  const contrast = chain.contrast ? ghsSettingsOf(chain.contrast.node.params) : undefined;
  const guess = guessStretch(arriving, stretch, contrast, { contrastWanted });
  if (!guess) return undefined;
  const now: Predicted = predictStretch(arriving, contrast ? [stretch, contrast] : [stretch]);
  const changes: { step: string; params: Record<string, unknown> }[] = [
    {
      step: chain.main.id,
      params: {
        autoStretch: true,
        targetBackground: guess.stretch.targetBackground,
        intensity: guess.stretch.intensity,
        shadowsLinearTo: 0,
        highlightsLinearFrom: 1,
      },
    },
  ];
  if (chain.contrast)
    changes.push({
      step: chain.contrast.id,
      params: guess.contrast ? { stretch: "ght", autoStretch: false, ...guess.contrast } : { strength: 0 },
    });
  const said = (predicted: Predicted): string => `sky ${level(mean(predicted.sky))}, brightest ${level(Math.max(...predicted.subject))}`;
  return {
    kind: "settings",
    label: contrastWanted ? "Guess both stretches" : "Find stretch settings",
    changes,
    expect:
      `Target background ${guess.stretch.targetBackground}, intensity ${guess.stretch.intensity}` +
      (chain.contrast
        ? guess.contrast
          ? `; a contrast pass of strength ${guess.contrast.strength} at ${guess.contrast.symmetryPoint}`
          : "; no contrast pass"
        : "") +
      `: ${said(guess.predicted)}, where it is ${said(now)} now.`,
  };
}
