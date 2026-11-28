import type { ToolAbout, ToolHelp } from "../help.ts";
import { limitMagnitude } from "../common/photometry.ts";

const SIRIL_SOLVER = "For Siril's own solver: not shown while the astrometry.net installed here does the solving.";
const ASTROMETRY_NET = "For astrometry.net only: shown while it does the solving.";

export const ABOUT: ToolAbout = {
  text: [
    "Finds where in the sky the image is, from its stars, and writes that into its header as an astrometric solution: the sky coordinates of every pixel, the image's scale and which way it is turned.",
    "Photometric and Spectrophotometric colour calibration need it. Solve the linear image, with its stars still in it, just before the step that needs the solution. An image that already has one is passed on as it is unless you say otherwise.",
    "It goes by a rough position and the image scale: from the header, as the capture program wrote them, or from the settings here.",
    "! Catalogues are fetched over the internet unless they are installed for Siril. A wrong focal length or pixel size is the commonest reason a solve fails.",
    "**Instead:** nothing else here solves an image. A solution written by the capture program or another solver is used as it is.",
  ],
};

export const HELP: ToolHelp = {
  force: {
    title: "Solve again an image that has a solution",
    text: [
      "Off, an image whose header already holds a solution is passed on untouched. On, it is solved again whatever it holds.",
      "Turn it on when the solution an image came with is doubtful (annotations or a colour calibration that go wrong), or after changing the settings here.",
    ],
  },
  centre: {
    title: "Centre (right ascension, declination)",
    text: [
      "Roughly where the middle of the image is in the sky: right ascension and declination (J2000), as `22:47:42, +58:10:07` (hours and degrees, with colons) or in degrees as `341.93, 58.17`. Empty takes the position from the image's header.",
      "Needed when the header has none, as with frames from a camera that was not told where the telescope points. It only has to be near. The step refuses what it cannot read as two such values, and says how they are written.",
    ],
  },
  focalLength: {
    title: "Focal length (mm)",
    text: [
      "The focal length the image was taken at, with any reducer or Barlow counted in. 0 reads it from the image's header, or else from Siril's own settings.",
      "Set it when the header lacks it or has it wrong (a reducer the capture program did not know of). With the pixel size it gives the image scale, 206.265 × pixel size ÷ focal length in arcseconds per pixel, and a scale far off is the usual reason no solution is found.",
    ],
  },
  pixelSize: {
    title: "Pixel size (µm)",
    text: [
      "The size of the camera's pixels in micrometres. 0 reads it from the image's header, or else from Siril's own settings.",
      "Set it when the header lacks it. For binned frames whose header does not say they are binned, give the size of the binned pixel: twice the sensor's for 2 × 2.",
    ],
  },
  catalogue: {
    title: "Star catalogue",
    text: ["Which catalogue the stars of the image are matched with.", SIRIL_SOLVER],
    options: {
      auto: "Siril chooses: a catalogue installed for it if there is one, or else one that suits the field of view and the limit magnitude, fetched online. Leave it here.",
      tycho2: "Tycho-2: the two and a half million brightest stars. Enough for wide fields.",
      nomad: "NOMAD: about a billion stars, faint ones included.",
      gaia: "Gaia DR3, fetched online: the most precise positions there are.",
      localgaia: "Gaia DR3 from the extract installed for Siril: no internet needed. It fails where that is not installed.",
      ppmxl: "PPMXL: some 900 million stars and galaxies.",
      brightstars: "Stars down to magnitude 6.5 only: for the very widest fields.",
      apass: "APASS: a photometric survey, of more use to the colour calibration than to a solve.",
    },
  },
  limitMagnitude: {
    ...limitMagnitude(
      "It decides how many catalogue stars there are to match. Where no solution is found, a shift either way is worth trying: more stars for a sparse field, fewer for a crowded one.",
    ),
    text: [
      ...limitMagnitude(
        "It decides how many catalogue stars there are to match. Where no solution is found, a shift either way is worth trying: more stars for a sparse field, fewer for a crowded one.",
      ).text,
      SIRIL_SOLVER,
    ],
  },
  noCrop: {
    title: "Wide field: use the whole image",
    text: [
      "For a field wider than 5° Siril looks for stars only in the middle of the image, as the distortion towards the edges of such a field misleads the match. On, it uses the whole image all the same.",
      `Off unless a wide field fails to solve for want of stars in its middle. ${SIRIL_SOLVER}`,
    ],
  },
  sipOrder: {
    title: "Distortion: SIP order",
    text: [
      "The order of the polynomials that describe the distortion of the optics in the solution (the SIP convention), from 1 to 5. 1 is none: a flat field is assumed. 0 leaves the order to Siril's own settings, where it is 3 unless changed.",
      "Higher orders help wide fields, and optics whose stars are visibly out of place towards the corners.",
    ],
  },
  searchRadius: {
    title: "Search round the centre if not found (°)",
    text: [
      "If nothing is found at the centre, the solver searches round it out to this many degrees. −1 leaves the radius to Siril's own settings, and 0 switches the search off.",
      "Siril's own solver searches only with catalogues installed for it; astrometry.net always searches, and cannot be told not to.",
    ],
  },
  downscale: {
    title: "Detect the stars on a reduced image",
    text: [
      "Looks for the stars on a reduced copy of the image: faster on large images, with fewer stars found and a somewhat less precise solution. The image itself keeps its size.",
    ],
  },
  noFlip: {
    title: "Never flip the image",
    text: [
      "Siril turns an image over, top to bottom, when its solution says it is stored upside down. On, it never does.",
      "Leave it on: every step after this one expects the image the way it arrived.",
    ],
  },
  localAstrometryNet: {
    title: "Solve with the astrometry.net installed here",
    text: [
      "Hands the stars to astrometry.net's own solver (`solve-field`) on this computer instead of Siril's. It is sturdier, copes with distortion, and can solve an image of which nothing is known.",
      "! It has to be installed, with index files that suit the field of view, where Siril finds it. The catalogue settings then mean nothing and are not shown.",
    ],
  },
  blindPosition: {
    title: "The position is unknown",
    text: [`Has the whole sky searched, the centre ignored: for an image that could be anywhere. Much slower. ${ASTROMETRY_NET}`],
  },
  blindResolution: {
    title: "The image scale is unknown",
    text: [
      `Has every scale tried, focal length and pixel size ignored: for an image of unknown optics. Slower, and it needs index files for whatever scale the image turns out to have. ${ASTROMETRY_NET}`,
    ],
  },
};
