// Help shared by RC Astro's three tools (BlurXTerminator, NoiseXTerminator, StarXTerminator), which the app
// runs through RC Astro's command line tool: what they need to run at all, and the two settings they share.
import type { FieldHelp, ToolHelp } from "../help.ts";

/** What has to be on the computer for a step of one of the tools to run. */
export const RC_ASTRO_NEEDED =
  "! It is run by RC Astro's command line tool, `rc-astro`, which has to be installed and licensed for this product on this computer (`rc-astro license` activates it with the code from your RC Astro account). The step fails and says which is missing.";

const overlap: FieldHelp = {
  title: "Tile overlap",
  text: [
    "The network works on the image in tiles; this is how much of a tile, as a fraction, is shared with its neighbours and blended.",
    "The default 0.2 is the tool's own. Raise it if the borders of tiles show in the result as a faint grid or a change of texture; more overlap means more tiles and a longer run.",
  ],
};

const device: FieldHelp = {
  title: "Compute device",
  text: ["What the network is run on. A graphics processor is many times faster than the processor."],
  options: {
    auto: "The tool's own choice. Leave it here unless a run fails or is slow.",
    gpu: "The graphics processor.",
    cpu: "The processor: slow. For when a run on the graphics processor fails.",
  },
};

/** The settings every RC Astro tool has. */
export const RC_ASTRO_COMMON: ToolHelp = { overlap, device };
