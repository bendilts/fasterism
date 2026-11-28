// Help shared by the steps that take the stars out of an image (Star removal (StarNet), StarXTerminator,
// Separate stars): how the stars that come out are put back.

/** Putting back stars that are the image minus its starless version. */
export const ADD_STARS_BACK =
  "The stars are the image minus the starless one, so they go back by adding: Blend images as a Weighted sum, weights 1 and 1, Divide off, or `I1 + I2` in Pixel math. A weight below 1 puts them back fainter.";

/** StarNet is a program of its own, run through a script of Siril's. */
export const STARNET_INSTALLED =
  "! StarNet is a separate, free program, run through StarNet.py, its authors' script for Siril: install StarNet's command line version, and turn on Siril's scripts repository (Siril's Preferences › Scripts), which brings the script. Settings › Siril › Check says whether both were found.";
