// What a step gives besides its image, on output ports of their own: the stars a star remover takes out, a
// stack's rejection maps. Such an output is "extra": some are made on every run, as the tool makes them anyway;
// the rest only while a line leaves the port (`FlatStep.read`), since each costs time and a file of the image's
// size. So connecting a port that is made for a line makes the step another step: its fingerprint and its cache
// key name the extras it makes (execution/fingerprint.ts), it is done once more, and both versions stay cached.

export interface ExtraOutput {
  readonly port: `out_${string}`;
  /**
   * What the picture of it is: "image" for something of the kind of the step's result (stars are sky as the
   * image is, and linear while it is), "unknown" for a mask or a map, 0–1 data that is shown as it is.
   */
  readonly kind: "image" | "unknown";
  /** "always": on every run. "read": only while a line leaves the port. */
  readonly made: "always" | "read";
}

/** By tool id. */
export const EXTRA_OUTPUTS: Readonly<Record<string, readonly ExtraOutput[]>> = {
  tool_app_stack: [
    { port: "out_rejection_low", kind: "unknown", made: "read" },
    { port: "out_rejection_high", kind: "unknown", made: "read" },
  ],
  tool_app_starxterminator: [{ port: "out_stars", kind: "image", made: "read" }],
  // (StarNet.py writes each kind of stars image only when it is asked for it: sirilscript.ts)
  tool_siril_starnet: [
    { port: "out_stars", kind: "image", made: "read" },
    { port: "out_stars_screen", kind: "image", made: "read" },
  ],
  tool_app_backgroundmodel: [{ port: "out_model", kind: "image", made: "read" }],
  tool_app_surveygradient: [{ port: "out_model", kind: "image", made: "read" }],
  tool_app_reducestars: [
    { port: "out_starless", kind: "image", made: "always" },
    { port: "out_stars", kind: "image", made: "always" },
    { port: "out_stars_reduced", kind: "image", made: "always" },
  ],
};

/** The extra outputs of a tool; none for most. */
export function extraOutputs(toolId: string): readonly ExtraOutput[] {
  return Object.hasOwn(EXTRA_OUTPUTS, toolId) ? (EXTRA_OUTPUTS[toolId] ?? []) : [];
}

/** Whether this output of the tool is a mask or a map: shown as it is, and of no kind for linearity. */
export function isMaskOrMap(toolId: string, port: string): boolean {
  return extraOutputs(toolId).some((extra) => extra.port === port && extra.kind === "unknown");
}

/** The extra outputs a step of the tool makes when lines leave the ports `read`. */
export function extrasMade(toolId: string, read: readonly string[]): readonly ExtraOutput[] {
  return extraOutputs(toolId).filter((extra) => extra.made === "always" || read.includes(extra.port));
}
