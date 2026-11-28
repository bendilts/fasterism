import type { FieldHelp, ToolAbout, ToolHelp } from "../help.ts";

/** How an expression is written, said under the expression of every channel. */
const LANGUAGE: readonly string[] = [
  "- **Images:** `I1` is the image the step works on, `I2` to `I10` the images on those ports. In a colour result each stands for its own channel of the pixel; an image of one channel gives that one to every channel.",
  "- **Operators:** `+ - * / ^` and `%` (remainder); `~x` is 1 − x; `< <= > >= == !=` give 1 or 0; `&&`, `||` and `!` combine them.",
  "- **Functions:** `iif(c, a, b)`, `min(x, y)`, `max(x, y)`, `mtf(m, x)`, `sqrt`, `exp`, `ln`, `log`, `pow(x, y)` and the rest of the list beside the box.",
  "- **Of a whole image:** `med(I1)`, `mean`, `min`, `max`, `sdev`, `mad`, `adev`, `bwmv`, `noise`, `width`, `height`: one number for each channel, worked out before the pixels are.",
];

/** The expression of one channel, while each has its own. */
function channel(name: string): FieldHelp {
  return {
    title: `${name} expression`,
    text: [
      `The formula of the ${name.toLowerCase()} channel of the result, with Use single RGB/K expression off. It is written as the single one is; in it a colour image stands for its ${name.toLowerCase()} channel, and its statistics are those of that channel.`,
      "Each channel's formula must name at least one image, or Siril has no size for it: write `I1*0` for a channel of zeros.",
    ],
  };
}

export const ABOUT: ToolAbout = {
  text: [
    "Siril's PixelMath: every pixel of the result is a formula you write, of up to ten images (I1 to I10) at that pixel.",
    "For what no other step does: images added, subtracted or compared, a palette made of narrowband channels, a mask made from a condition, stars put back on a starless image. The step checks the formula as you type and shows the result live beside it.",
    "! The images must all be of one size. A result above 2 anywhere is taken by the app to be in camera units and divided by 65535, and what is no number (the square root of a negative value) becomes 0: the live picture says so before you generate.",
    "**Instead:** Blend images for weighted sums and screens; Channel combination to put three channels together; Curves for a change of tone.",
  ],
};

export const HELP: ToolHelp = {
  expression: {
    title: "RGB/K expression",
    text: [
      "The formula of the result, worked out for each channel in turn while Use single RGB/K expression is on: `I1 * 0.5 + I2 * 0.5` is the mean of two images.",
      ...LANGUAGE,
      "Spaces and line breaks are left out before Siril reads it, names are case-sensitive, and the functions are written in small letters.",
      "> Stars back onto a starless image: `~(~I1 * ~I2)`. A mask of what is bright: `iif(I1 > med(I1) + 3 * noise(I1), 1, 0)`.",
      "! Siril puts the statistics in as text, from the left, and stops at the first other function written like `sqrt(I1)`: write the statistics first, or `sqrt((I1))`. A comparison inside `iif` chooses its first value where the condition is above 0, and x/0 is 1.",
    ],
  },
  singleExpression: {
    title: "Use single RGB/K expression",
    text: [
      "On, one formula gives the whole result: a grey image from images of one channel, a colour one where any image named has colour.",
      "Off, red, green and blue each have a formula of their own, and the result is a colour image whatever the images are: for a palette, `I2` for red, `0.7*I3 + 0.3*I2` for green, `I3` for blue.",
    ],
  },
  expressionRed: channel("Red"),
  expressionGreen: channel("Green"),
  expressionBlue: channel("Blue"),
  parameters: {
    text: [
      "Names for numbers or pieces of formula, separated by commas: `k=0.35, f=0.8`. Before the formulas are read, each name is replaced by its value, as text.",
      "A name is replaced only where it stands alone, between operators, brackets or commas: `k` in `I1*k`, not in `k2`. The value goes in as it is written, so a value with an operator in it is best put in brackets: `f=(1+I2)`.",
      "> Inside a composite, a parameter whose value is a number can be shown on the composite as a setting of its own, a slider if you give it two ends.",
    ],
  },
  rescale: {
    text: [
      "Maps the whole result, from its darkest to its brightest sample over all channels, onto the range given by Rescale low and Rescale high.",
      "For a formula whose values come out anywhere (a difference, a ratio) that is to be an image again. It spreads by the extremes, so one hot pixel decides the range of all the rest.",
    ],
  },
  rescaleLow: {
    text: ["What the darkest sample of the result becomes with Rescale on, from 0 to 1."],
  },
  rescaleHigh: {
    text: [
      "What the brightest sample of the result becomes with Rescale on, from 0 to 1.",
      "It may be below Rescale low: the result is then turned over, its brightest sample darkest.",
    ],
  },
};
