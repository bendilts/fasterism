import type { FieldHelp, ToolAbout, ToolHelp } from "../help.ts";

/** One element of the matrix: how much of the channel `from` goes into the new channel `to`. */
function element(to: string, from: string): FieldHelp {
  const own = to === from;
  return {
    title: `${to.charAt(0).toUpperCase()}${to.slice(1)} from ${from}`,
    text: [
      `How much of the ${from} of each pixel goes into its new ${to}. The new ${to} is the sum of the three numbers of this row, each times its channel of the image as it arrived.`,
      own
        ? `1 with the other two of the row at 0 leaves the ${to} channel as it is. Below 1 dims it, above 1 brightens it.`
        : `0 takes none. A small positive number mixes some ${from} in; a negative one takes it away, which is how a camera's matrix makes colours purer.`,
      "! A row that adds up to more than 1 brightens its channel and can take bright pixels past white.",
    ],
  };
}

export const ABOUT: ToolAbout = {
  text: [
    "Mixes the channels: each of red, green and blue becomes a weighted sum of the three, by a matrix of nine numbers, and the result is put through a gamma.",
    "For the colour matrix of a camera (its maker's, or one from a colour target), and for mixing channels by hand: a narrowband palette, a little of one channel into another. As it comes, with 1 on the diagonal and a gamma of 1, it changes nothing.",
    "! Colour images only. Rows that add up to more than 1 push bright pixels past white, and negative numbers can take dark ones below black.",
    "**Instead:** Pixel math for a formula per channel, with other images in it; Blend images to mix whole images; the colour calibration steps for the white balance.",
  ],
};

export const HELP: ToolHelp = {
  m00: element("red", "red"),
  m01: element("red", "green"),
  m02: element("red", "blue"),
  m10: element("green", "red"),
  m11: element("green", "green"),
  m12: element("green", "blue"),
  m20: element("blue", "red"),
  m21: element("blue", "green"),
  m22: element("blue", "blue"),
  gamma: {
    text: [
      "The power the mixed channels are put through: every value becomes itself to the power 1 ÷ gamma. 1 changes nothing; above 1 brightens the midtones (2 takes the square root), below 1 darkens them.",
      "Leave it at 1 on a linear image: a gamma is a stretch.",
      "Siril's own help writes the exponent with a minus sign; this is what version 1.4.4 was seen to do.",
    ],
  },
};
