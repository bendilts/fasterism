import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Gives the saturated stars of the image a profile again: the flat top of each is rebuilt from a fit to the flanks that did not saturate, and the image is then scaled so that nothing is above 1.",
    "On a linear image, before a deconvolution or a stretch that would show flat white star cores. It has no settings: Siril detects the stars itself.",
    "! Where a rebuilt peak passes 1, the whole image is scaled down by one factor to make room for it: everything gets dimmer, which a stretch takes back. On a stretched image the fit means nothing.",
    "**Instead:** nothing else here does this. Shorter exposures, or a lower gain, keep stars from saturating in the first place.",
  ],
};

export const HELP: ToolHelp = {};
