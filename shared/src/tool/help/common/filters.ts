// Help shared by the filters that mix their result with the image as it was (Denoise, Median filter,
// Edge-preserving filter): Siril's modulation, which the steps call Amount.
import type { FieldHelp } from "../help.ts";

/** "Amount": how much of the filtered image is taken. `what` is the filter's result in words ("the denoised image"). */
export function amount(what: string): FieldHelp {
  return {
    title: "Amount (modulation)",
    text: [
      `How much of ${what} is taken: the result is this share of it and the rest of the image as it arrived. 1 is the filter in full, 0 no filter at all.`,
      "Lower it when the result looks too smooth, to give some of the image's grain back.",
      "> A mask on the step's Mask port does the same place by place: the filter in full where the mask is white, none where it is black.",
    ],
  };
}
