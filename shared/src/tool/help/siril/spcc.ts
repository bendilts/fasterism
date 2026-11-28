import type { FieldHelp, ToolAbout, ToolHelp } from "../help.ts";
import { BACKGROUND_TOLERANCE, limitMagnitude, NEEDS_SOLUTION } from "../common/photometry.ts";

const NAMED =
  "The name must be exactly as Siril lists it, capitals and spaces included: Siril passes over a name it does not know without a word, and calibrates without that curve.";

const listed = (list: string): string => `In Siril's console, \`spcc_list ${list}\` prints the names there are.`;

/** A filter of a mono camera. */
function filter(colour: string, list: string): FieldHelp {
  return {
    title: `${colour.charAt(0).toUpperCase()}${colour.slice(1)} filter`,
    text: [
      `The filter through which the ${colour} channel of the image was taken, by its name in Siril's database of filters. The step fails while it is empty.`,
      `${listed(list)} ${NAMED}`,
      "Where your filter is not listed, take the nearest of its kind. Not asked with Narrowband filters on.",
    ],
  };
}

/** The wavelength of a narrowband channel. */
function wavelength(colour: string, example: string): FieldHelp {
  return {
    title: `${colour}: wavelength (nm)`,
    text: [
      `The middle of the passband of the filter that made the ${colour.toLowerCase()} channel, in nanometres. ${example}`,
      "Where two channels hold the same data (the green and blue of an HOO image), give both the same wavelength and bandwidth.",
    ],
  };
}

/** The bandwidth of a narrowband channel. */
function bandwidth(colour: string): FieldHelp {
  return {
    title: `${colour}: bandwidth (nm)`,
    text: [
      `How wide the passband of the ${colour.toLowerCase()} channel's filter is, in nanometres: the figure its maker gives (the width at half its height will do). About 3 for the narrowest mono filters, some tens for the bands of a multi-band filter on a colour camera.`,
    ],
  };
}

export const ABOUT: ToolAbout = {
  text: [
    "Sets the white balance of a colour image from the spectra of its stars (Gaia DR3): from each spectrum and the curves of your sensor and filters it works out how bright the star ought to be in each channel, holds that against the image, and scales the channels to fit. The sky is made neutral with it.",
    "On a linear image, after Background extraction and before the stretch; for LRGB, on the colour alone. Name the sensor and filters as Siril lists them. The status line gives the factors found.",
    NEEDS_SOLUTION,
    "! Stretched data gives wrong colours. With SII, Hα and OIII as red, green and blue the result is honest and therefore green, not the Hubble palette.",
    "**Instead:** Photometric colour calibration, which needs no curves; Linear match and the weights of Channel combination for a narrowband palette by taste.",
  ],
};

export const HELP: ToolHelp = {
  sensorType: {
    title: "Camera",
    text: ["What kind of camera took the image: it decides which sensor and filters are asked for."],
    options: {
      mono: "A mono sensor, with the image's red, green and blue each taken through a filter of its own.",
      osc: "A colour camera, astronomical or DSLR: one sensor, perhaps a filter in front of it, and for a DSLR the low-pass filter it carries.",
    },
  },
  monoSensor: {
    title: "Sensor",
    text: [
      "The mono sensor of the camera, by its name in Siril's database of sensors. The step fails while it is empty. A new step, and a new block or saved composite with this step inside, takes the sensor named in Settings › Filters.",
      `${listed("monosensor")} ${NAMED}`,
      "Where your sensor is not listed, take the nearest relative: sensors of one family have much the same curve.",
    ],
  },
  redFilter: filter("red", "redfilter"),
  greenFilter: filter("green", "greenfilter"),
  blueFilter: filter("blue", "bluefilter"),
  oscSensor: {
    title: "Sensor (colour camera)",
    text: [
      "The colour sensor, or the DSLR, by its name in Siril's database. The step fails while it is empty. A new step takes the sensor named in Settings › Filters where that is a colour sensor.",
      `${listed("oscsensor")} ${NAMED}`,
    ],
  },
  oscFilter: {
    title: "Filter (colour camera)",
    text: [
      "The filter in front of the colour camera, by its name in Siril's database: a UV/IR cut, a light pollution filter. `No filter` where there is none.",
      `${listed("oscfilter")} ${NAMED} Not asked with Narrowband filters on.`,
    ],
  },
  oscLowPassFilter: {
    title: "Low-pass filter of a DSLR",
    text: [
      "For a DSLR: the filter that sits on its sensor, by its name in Siril's database. Empty says the camera has none, which is right for an astronomical colour camera.",
      `${listed("osclpf")} ${NAMED}`,
      "! Siril's documentation has it that the sensor curves of DSLRs include the camera's own filter already: for an unmodified camera choose `Full spectrum`, as the maker's filter chosen here would be counted twice and red come out too weak.",
    ],
  },
  whiteReference: {
    text: [
      "What is to come out white: the spectrum that the calibrated image shows as neutral.",
      "- `Average Spiral Galaxy`, the default, suits most of the sky.",
      "- `Star, type G2(v)` balances for sunlight, the Sun being such a star.",
      `${listed("whiteref")} ${NAMED}`,
    ],
  },
  narrowband: {
    title: "Narrowband filters",
    text: [
      "On, the channels are described by the wavelength and width of their passbands, below, and the named filters are passed over. For narrowband filters on a mono camera and for dual-, tri- and quad-band filters on a colour camera.",
      "! It gives the lines their true strengths against each other. SII is far fainter than Hα, so an SHO image comes out green: that palette is a matter of taste, for Linear match and the weights of Channel combination.",
    ],
  },
  redWavelength: wavelength("Red", "The default 656.28 is Hα; SII is 671.6."),
  redBandwidth: bandwidth("Red"),
  greenWavelength: wavelength("Green", "The default 500.7 is OIII; Hα in green, as in SHO, is 656.28."),
  greenBandwidth: bandwidth("Green"),
  blueWavelength: wavelength("Blue", "The default 500.7 is OIII."),
  blueBandwidth: bandwidth("Blue"),
  catalogue: {
    title: "Gaia DR3 spectra",
    text: ["Where the spectra of the stars are taken from."],
    options: {
      auto: "The extract of Gaia DR3 installed for Siril if there is one, the online archive otherwise.",
      gaia: "The online archive, whatever is installed. The first run on an image takes a few seconds to fetch them; the archive is sometimes down.",
      localgaia: "The installed extract: no internet needed. It fails where that is not installed.",
    },
  },
  limitMagnitude: limitMagnitude(
    "Spectra are there only for the brighter stars of the catalogue (to about magnitude 17.6), so going much deeper adds little.",
  ),
  ...BACKGROUND_TOLERANCE,
  atmosphericCorrection: {
    title: "Correct for the atmosphere",
    text: [
      "Allows for the air scattering blue light more than red on its way down, by how much air the image was taken through (from the frame's header, where it says how high the target stood).",
      "Whether to take the atmosphere's reddening out is a matter of taste. Only this scattering is modelled: not dust and haze, nor what the air absorbs.",
    ],
  },
  observerHeight: {
    title: "Height of the site (m above sea level)",
    text: [
      "How high the telescope stood, in metres: the higher, the less air above it. The default 10 is Siril's. Used with Correct for the atmosphere on.",
    ],
  },
  pressure: {
    title: "Atmospheric pressure at the site (hPa)",
    text: [
      "The air pressure where the telescope stood, as a barometer there reads it: not the pressure reduced to sea level that a weather forecast gives. Used with Correct for the atmosphere on.",
      "The default 1013.25 is the standard pressure at sea level: lower it for a high site.",
    ],
  },
};
