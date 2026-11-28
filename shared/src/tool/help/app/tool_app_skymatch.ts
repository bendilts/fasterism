import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Gives every frame of a registered set the same sky. Between registered frames what differs is the night: a slowly changing glow (twilight, Moon, light pollution) and haze. Each frame is fitted as a factor (its transparency) times the common sky plus a smooth surface (its own glow), and written with the surface taken off and divided by the factor.",
    "Between Register and Stack, wherever the frames do not cover the same area (a field turned between frames, several nights): without it the stack shows seams in the shapes of the frames. They get the sky of the frame on Reference, or else of the frame most like all of them.",
    "Nebulosity is in every frame alike, so it is not in what is fitted. Pixels without data stay 0.",
    "! Stack the frames it gives with Normalization None.",
    "**Instead:** the normalization of Stack is enough when every frame covers the same area under a steady sky.",
  ],
};

export const HELP: ToolHelp = {
  detail: {
    title: "Sky detail (px)",
    text: [
      "How finely the surface taken off each frame can bend: it is a smooth surface with a free value every so many pixels, this many apart.",
      "Smaller follows glows that change over shorter distances (the edge of a passing cloud, a corner lit by a street lamp); larger gives a stiffer surface that only broad gradients move. At the size of the frame or more it is one gentle curve over the whole field. The subject is safe at any value, since it is not in what is fitted.",
      "256 suits most fields. Try 128 if faint bands or the edges of single frames still show after background extraction (a glow that changes quickly, twilight); a larger value if the frames are few and noisy, or the frame given its sky does not cover the whole field.",
    ],
  },
  transparency: {
    title: "Match transparency",
    text: [
      "On, each frame is also divided by how bright it shows the stars and the nebula against the common sky: haze, or a target low in the sky, dims everything in a frame by one factor, which no surface can mend. Off, the factor is 1 and only the surface is taken off.",
      "Keep it on. A frame in which nothing stands out from the noise has no measurable factor: it is matched with 1, and the results say so.",
    ],
  },
  clip: {
    title: "Outlier threshold (sigma)",
    text: [
      "How far, in units of the noise, a place may be from the fit before it is left out of it: stars whose sharpness differs from frame to frame, a satellite or an aircraft, a cosmic ray, hot pixels.",
      "Lower leaves out more and is steadier against trails; higher keeps more of the sky in the fit. 3 suits nearly every set.",
    ],
  },
};
