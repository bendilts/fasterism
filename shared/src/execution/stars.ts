// Whether the images on a line still have their stars, as far as the workflow itself says: as linearity.ts
// follows linear and stretched, this follows an image with its stars and the starless image of a star removal.
//
//   stars     what a stack gives (the lights' stars are in it), and the stars a star removal separates;
//   starless  the starless image of a star removal, and what is made of starless images alone;
//   unknown   what nothing says: files from a folder, and what is made of images of both kinds or of unknown kind.
//
// A star removal says it of each of its outputs; Blend images puts stars back (stars on any of its images make
// the blend one with stars, starless on all of them a starless one); a stretch given the stars of its image
// (tool/stretchstars.ts) passes on what its image brings on its image and what its stars bring on its stars;
// every other tool passes on what all its images bring (its masks left out), if they agree.
//
// A tool may be meant for a starless image on an input (`EXPECTS_STARLESS`): a line known to bring an image with
// its stars there is a warning, said on the line and on the step, never refused (Flatten large scales: a blur of
// an image with its stars spreads each bright star into a disc, a dark hole round it once taken out).
//
// This works on the steps that do something, composites taken apart (plan.ts).
import type { FlatSource, FlatStep } from "./plan.ts";
import type { KindWarning } from "./linearity.ts";
import { STARS_IN, STARS_OUT, stretchesStars } from "../tool/stretchstars.ts";

export type Starriness = "stars" | "starless" | "unknown";

/** What each output of a star removal gives. */
const REMOVERS: Readonly<Record<string, Readonly<Record<string, Starriness>>>> = {
  tool_siril_starnet: { out_image: "starless", out_stars: "stars", out_stars_screen: "stars" },
  tool_app_starxterminator: { out_image: "starless", out_stars: "stars" },
  // (its image is the stars made smaller, put back)
  tool_app_reducestars: { out_image: "stars", out_starless: "starless", out_stars: "stars", out_stars_reduced: "stars" },
};

/** The tools whose result has the stars of the frames they were made of. */
const STACKS: ReadonlySet<string> = new Set(["tool_app_stack"]);

/** The tools that put stars back: what they give has stars if any image they blend has. */
const BLENDS: ReadonlySet<string> = new Set(["tool_app_blend"]);

/** The inputs a tool is meant to be given a starless image on. */
const EXPECTS_STARLESS: Readonly<Record<string, readonly string[]>> = {
  tool_app_flatten: ["in_image"],
};

/** Whether a tool has anything to say of the stars of the image on any of its inputs. */
export function caresAboutStars(toolId: string): boolean {
  return Object.hasOwn(EXPECTS_STARLESS, toolId);
}

const isMaskPort = (port: string): boolean => port.includes("mask");

/** What an output of a step gives, stars or starless, as far as the workflow says (each output worked out once). */
export function starrinessOf(steps: ReadonlyMap<string, FlatStep>): (source: FlatSource) => Starriness {
  const known = new Map<string, Starriness>();
  const of = (source: FlatSource): Starriness => {
    const key = `${source.step}.${source.port}`;
    const seen = known.get(key);
    if (seen !== undefined) return seen;
    known.set(key, "unknown"); // (no loops in a workflow; and none here either way)
    const step = steps.get(source.step);
    const found = step ? gives(step, source.port, of) : "unknown";
    known.set(key, found);
    return found;
  };
  return of;
}

function gives(step: FlatStep, port: string, of: (source: FlatSource) => Starriness): Starriness {
  const tool = step.tool.id;
  const removed = Object.hasOwn(REMOVERS, tool) ? REMOVERS[tool] : undefined;
  if (removed) return (Object.hasOwn(removed, port) ? removed[port] : undefined) ?? "unknown";
  if (STACKS.has(tool)) return "stars";
  // (a stretch given the stars of its image gives each what arrived for it: tool/stretchstars.ts)
  const carried = stretchesStars(tool) && Object.hasOwn(step.inputs, STARS_IN) && (step.inputs[STARS_IN]?.length ?? 0) > 0;
  const arriving = Object.entries(step.inputs)
    .filter(([input]) => !isMaskPort(input) && (!carried || (input === STARS_IN) === (port === STARS_OUT)))
    .flatMap(([, sources]) => sources.map(of));
  if (arriving.length === 0) return "unknown";
  if (BLENDS.has(tool)) {
    if (arriving.includes("stars")) return "stars";
    return arriving.every((kind) => kind === "starless") ? "starless" : "unknown";
  }
  const [first] = arriving;
  return first !== undefined && arriving.every((kind) => kind === first) ? first : "unknown";
}

/** Every input in `steps` meant for a starless image that a line known to bring one with its stars ends on. */
export function starWarnings(steps: ReadonlyMap<string, FlatStep>): KindWarning[] {
  const of = starrinessOf(steps);
  const warnings: KindWarning[] = [];
  for (const step of steps.values()) {
    const ports = Object.hasOwn(EXPECTS_STARLESS, step.tool.id) ? EXPECTS_STARLESS[step.tool.id] : undefined;
    for (const port of ports ?? []) {
      const sources = (step.inputs[port] ?? []).filter((source) => of(source) === "stars");
      if (sources.length === 0) continue;
      const label = step.tool.inputs.find((input) => input.id === port)?.label ?? port;
      const names = [...new Set(sources.map((source) => `“${steps.get(source.step)?.label ?? source.step}”`))].join(" and ");
      warnings.push({
        step: step.id,
        port,
        sources,
        message:
          `“${label}” of ${step.tool.name} is meant for a starless image, and ${names} gives one with its stars: ` +
          "put it after a star removal (on its starless image), or each bright star leaves a dark hole round it",
      });
    }
  }
  return warnings;
}
