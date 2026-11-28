import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Takes from a library of calibration frames those that fit the frames to calibrate: the same camera, gain, offset and binning, a sensor temperature within the tolerance and, for darks, the same exposure.",
    "Connect the frames to calibrate and, on Library, a Files step on your darks, bias or flats; what comes out goes on to make the master. One library then serves every session. A fallback type covers flats that have no dark-flats: the bias is taken instead.",
    "! The frames to calibrate are judged by one of them alone: give it one session's frames, of one exposure and one camera setup.",
    "**Instead:** Select by header, to name the exposure, gain or other values yourself.",
  ],
};

export const HELP: ToolHelp = {
  imageType: {
    text: [
      "Which kind of calibration frame to take from the library (by IMAGETYP). Every frame taken must also have the camera settings of the frames to calibrate: GAIN, OFFSET, XBINNING and INSTRUME, where the frames have them, and a sensor temperature within the tolerance.",
      "The frames to calibrate are judged by the first of them: feed it one session's frames from one camera setup.",
    ],
    options: {
      Dark: "Darks, matched on exposure too (with Match exposure on).",
      Bias: "Bias frames. Exposure is never matched for bias.",
      Flat: "Flats from a library, matched by camera settings. Turn Match exposure off: flats rarely share the exposure of the lights.",
    },
  },
  matchExposure: {
    text: [
      "Takes only frames whose EXPTIME is within the tolerance of the frames'. Keep it on for darks, which have to match the exposure. Ignored for bias.",
    ],
  },
  exposureTol: {
    title: "Exposure tolerance (fraction of the exposure)",
    text: [
      "How far the exposure may differ, as a fraction of the frames' exposure: 0.05 with 300 s subs takes darks from 285 to 315 s. For exposures under a second, it is that fraction of one second.",
    ],
  },
  tempTol: {
    title: "Temperature tolerance (°C)",
    text: [
      "How far the sensor temperature (CCD-TEMP) of a calibration frame may be from the frames'. Dark current changes with temperature, so a dark from a warmer or colder sensor does not subtract cleanly. With a regulated cooled camera a couple of degrees is plenty.",
      "Frames without CCD-TEMP are not judged on temperature.",
    ],
  },
  fallbackImageType: {
    text: [
      "What to take when no frame of Image type fits: the same camera settings and temperature, exposure ignored. The usual case: calibrating flats with Image type Dark (dark-flats of the flats' exposure) and Bias as the fallback when the library has no such darks.",
    ],
    options: {
      None: "No fallback: nothing fitting gives an empty set (the step says what the library has).",
      Dark: "Darks with the same camera settings and temperature, whatever their exposure.",
      Bias: "Bias frames with the same camera settings and temperature: what flats are calibrated with when they have no dark-flats.",
      Flat: "Flats with the same camera settings and temperature.",
    },
  },
};
