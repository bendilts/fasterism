import type { ToolAbout, ToolHelp } from "../help.ts";
import { BACKGROUND_TOLERANCE, limitMagnitude, NEEDS_SOLUTION } from "../common/photometry.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Sets the white balance of a colour image from its stars: their colours in the image are held against their colours in a catalogue, and the three channels are scaled until the two agree. The sky is made neutral with it.",
    "On a linear image, after Background extraction and before the stretch. It is for true-colour data: red, green and blue filters, or a colour camera. The status line gives the three factors and the stars they came from.",
    NEEDS_SOLUTION,
    "! Stretched data gives wrong colours. A light pollution filter, or a camera without an infrared block, takes the result off; so do gradients left in the image.",
    "**Instead:** Spectrophotometric colour calibration, which goes by the spectra of the stars and the curves of your own sensor and filters, and can do narrowband.",
  ],
};

export const HELP: ToolHelp = {
  catalogue: {
    title: "Star catalogue",
    text: [
      "Where the colours of the stars are taken from.",
      "Online, NOMAD and APASS come from a catalogue service (VizieR), and the spectra of Spectrophotometric colour calibration from the Gaia archive: when one is out of reach the other may still work. An installed catalogue needs neither.",
    ],
    options: {
      auto: "Siril's own choice: NOMAD, from a copy installed for Siril if there is one, online otherwise.",
      nomad:
        "NOMAD, fetched online whatever is installed. It gives a star's colour as an index (B−V), from which its temperature is estimated.",
      apass: "APASS, fetched online: a photometric survey, colours as an index likewise.",
      gaia: "Gaia DR3, fetched online. It gives each star's temperature outright, which Siril's documentation finds the more accurate.",
      localgaia: "Gaia DR3 from the extract installed for Siril: no internet needed. It fails where that is not installed.",
    },
  },
  limitMagnitude: limitMagnitude(
    "Siril's documentation wants hundreds of stars for a sound result, as many are thrown out along the way (saturated, off their place, too faint). Raise the limit if the log shows too few left.",
  ),
  ...BACKGROUND_TOLERANCE,
};
