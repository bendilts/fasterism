// The revision of how this app runs each tool: the number to raise whenever a change to the app would make a
// tool give different output from the same inputs and settings. A change to the worker's operation for a tool
// (server/worker/ops*.py, or server/src/engine/pixels/ for what is done in Node), to a runner
// (server/src/engine/runners.ts), to the commands the settings of a Siril tool make
// (shared/src/tool/sirilscript.ts), to what a custom tool computes (shared/src/execution/writeup.ts for the
// Write-up, say).
//
// It is part of the cache key of every step of the tool (server/src/engine/engine.ts), of the fingerprint that
// says whether a step is generated as it is now (shared/src/execution/fingerprint.ts) and of the key of its
// real previews (server/src/engine/realpreview.ts). So raising it makes every step of that tool run again on
// its next generation, and only those (a step after one gives the same files runs only if they changed).
//
// A tool that is not listed has no revision, and its keys are what they were before revisions existed: the
// first entry for a tool is 1. Raise it once per change that is released, not per edit while working on it.
//
// A tool's own `version` (in siril.ts or custom.ts) does the same job as this and stays in the key as it is, so
// as not to empty the cache; new changes are recorded here, for every tool alike.
//
// Not for changes of settings or wiring: those change the keys by themselves. Not for a change that only fixes
// what is shown (a status line, a picture): a step generated again by hand (the editor's "Run again") is enough.

/** By tool id. */
// Each entry says, above it, what each raise was for: `// 2: the stars are screened back, not added`.
export const TOOL_REVISIONS: Readonly<Record<string, number>> = {
  // 1: StarNet through StarNet.py, the script StarNet's authors keep for Siril, not Siril's own `starnet`
  tool_siril_starnet: 1,
  // 1: StarNet through StarNet.py, at a stride of 512
  // 2: the narrowed stars come out too, on a port of their own (Reduced stars); StarXTerminator may separate
  // them
  tool_app_reducestars: 2,
  // 1: a neutral type's amount below 1 blends Siril's result with the image that arrived (it was applied in full)
  tool_siril_rmgreen: 1,
  // 1: the eccentricity limit never drops more than half the set (below the set's median it is the median)
  tool_app_subframes: 1,
  // 1: the reference whose sky is given to all is the frame whose sky differs least from the median of all the
  // frames' skies, measured so that the first guess cancels out (it was chosen against a median that kept its sky)
  // 2: only a frame that covers as much of the image as any is chosen (a turned frame's sky was continued past its edge)
  tool_app_skymatch: 2,
  // 1: the master comes with a sidecar saying the rectangle every frame stacked covers, which Auto crop crops to
  tool_app_stack: 1,
  // 1: stars carried through the stretches stay the stars' line, a part is one line, a composite of Pixel math
  // and its helpers is said by its name, a reference by its channel, the weighting once, no turns of the picture
  // 2: stretches in a row said once, the survey not named, stars taken from one channel a line of their own,
  // a channel extraction for Pixel math not said
  tool_app_writeup: 2,
};

/**
 * The tool's revision as a part of a key: `{ revision }` for a tool that has one, nothing at all for one that
 * has not (so its keys stay what they were). `revisions` is for tests.
 */
export function revisionPart(toolId: string, revisions: Readonly<Record<string, number>> = TOOL_REVISIONS): { revision?: number } {
  const revision = Object.hasOwn(revisions, toolId) ? revisions[toolId] : undefined;
  return revision === undefined ? {} : { revision };
}
