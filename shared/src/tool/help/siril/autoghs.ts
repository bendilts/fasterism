import type { ToolAbout, ToolHelp } from "../help.ts";
import { HIGHLIGHT_PROTECTION, localIntensity, SHADOW_PROTECTION } from "../common/stretch.ts";

export const ABOUT: ToolAbout = {
  text: [
    "A generalised hyperbolic stretch whose symmetry point Siril finds from the image: so many sigma from the median of each channel. You give the strength and, if you like, the shape.",
    "A first stretch of a linear image that needs no placing by hand and treats stars better than Auto stretch: with its high local intensity and its highlight protection the contrast goes to the faint end and bright stars are held back. Run it after the linear work is done.",
    "! The strength is yours to choose: nothing aims at a target background. A stretch factor that suits one image leaves another too dark or too bright.",
    "**Instead:** Generalised hyperbolic stretch with Automatic stretch on, which finds the stretch factor for a target background too, and draws its curve; Auto stretch for the plain display stretch.",
  ],
};

export const HELP: ToolHelp = {
  stretchFactor: {
    title: "Stretch factor (ln(D + 1))",
    text: [
      "How strong the stretch is, on the scale of the Generalised hyperbolic stretch step (the step hands Siril the D it stands for).",
      "Start from the default and judge by the result: raise it if the subject stays dark, lower it if the sky turns grey and the stars swell. A second, gentler stretch after this one is often better than one very strong one.",
    ],
  },
  shadowsClip: {
    title: "Symmetry point (sigma from the median)",
    text: [
      "Where the stretch is strongest, counted in sigma of the noise from the median of the image: 0 is the median itself, below 0 darker than it, above 0 brighter.",
      "The median of a deep-sky image is close to its sky, so 0 puts the most contrast at the sky's own level. The curve's authors put the point where the sky gives way to the subject: a little above 0 for a galaxy on empty sky, 0 or a little below for a frame full of nebulosity.",
    ],
  },
  linked: {
    title: "One symmetry point for all channels",
    text: [
      "On, the symmetry point is the mean of the three channels' and every channel gets the same curve: the colour balance is kept.",
      "Off, each channel is stretched about its own median, which pulls the channels' skies together and changes the white balance.",
      "! Keep it on after colour calibration.",
    ],
  },
  localIntensity: {
    ...localIntensity("on the curve's scale"),
    text: [
      ...localIntensity("on the curve's scale").text,
      "The default 13 is Siril's own for this command: very tightly gathered on the brightness of the symmetry point.",
    ],
  },
  highlightProtection: {
    ...HIGHLIGHT_PROTECTION,
    text: [
      ...HIGHLIGHT_PROTECTION.text,
      "The default 0.7 is Siril's own for this command: levels above it keep their contrast, which holds the stars.",
    ],
  },
  shadowProtection: SHADOW_PROTECTION,
  clipMode: {
    title: "Above white (clip mode)",
    text: [
      "Handed to Siril as the clipping mode of the stretch.",
      "This command puts each channel through the curve on its own, so no channel ends above white: in Siril 1.4.4 the four choices gave the same image to the last digit. Leave it.",
    ],
  },
};
