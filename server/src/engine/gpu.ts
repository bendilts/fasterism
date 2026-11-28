// The tools that take the graphics processor for themselves (docs/engine.md, "One at a time on the graphics
// processor"): RC Astro's tools and StarNet run a neural network on it, over the whole image, and two of them
// at once compete for its memory where each alone is done in seconds. So of these only one runs at a time,
// whatever the number of steps at once: a step of one of them waits for the other's to end while the slots go
// to other steps (limiter.ts), and a job of one of them, a preview too, waits for its turn in the pool
// (worker.ts).
//
// A tool is listed here when it is known or believed to do so.
import type { WorkerJob } from "./worker.ts";

/** The tools of which one runs at a time: the star removal (StarNet through Siril's script StarNet.py), Separate stars (which runs it the same way) and RC Astro's three. */
const HEAVY_GPU_TOOLS: ReadonlySet<string> = new Set([
  "tool_siril_starnet",
  "tool_app_reducestars",
  "tool_app_blurxterminator",
  "tool_app_noisexterminator",
  "tool_app_starxterminator",
]);

/** What `StepLimiter.acquire` is told of a step that only runs when no other of its kind does. */
export const GPU = "gpu";

/** Whether a step of this tool takes the graphics processor for itself. */
export function heavyGpuTool(tool: string): boolean {
  return HEAVY_GPU_TOOLS.has(tool);
}

/** Whether this job does. */
export function heavyGpuJob(job: Pick<WorkerJob, "tool">): boolean {
  return job.tool !== undefined && HEAVY_GPU_TOOLS.has(job.tool);
}
