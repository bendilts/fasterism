"""A mask: where it is white the step's result is kept, where it is black the image stays as it arrived; and a
constant share of the result kept, for an effect Siril applies in full whatever it is told."""

import numpy as np

import fitsio
from context import JobError


def weights(mask, inverted):
    """The mask as one channel of weights in [0, 1]."""
    grey = mask.mean(axis=0) if mask.shape[0] > 1 else mask[0]
    grey = np.clip(grey, 0.0, 1.0)
    return 1.0 - grey if inverted else grey


def through_mask(context, result_path, weight=None, masked=True):
    """Blends the result in `result_path` with the image that arrived on in_image: through the mask on in_mask
    (where `masked` and one arrives), and by `weight`, the share of the result kept everywhere (a script's
    `weight`: shared/src/tool/sirilscript.ts), multiplied with the mask's where there is one. With neither,
    the result is left as it is."""
    masked = masked and context.has("in_mask")
    if not masked and weight is None:
        return
    source = context.files(context.options.get("maskSource") or "in_image")
    if not source:
        return
    original, _ = fitsio.read(source[0]["path"])
    result, header = fitsio.read(result_path)
    if original.shape[1:] != result.shape[1:]:
        raise JobError("a mask cannot be used on a step that changes the size of the image")
    if original.shape[0] != result.shape[0]:
        original = np.repeat(original[:1], result.shape[0], axis=0) if original.shape[0] == 1 else original.mean(axis=0, keepdims=True)
    if masked:
        mask, _ = fitsio.read(context.path("in_mask"))
        if mask.shape[1:] != result.shape[1:]:
            raise JobError(
                f"the mask is {mask.shape[2]} × {mask.shape[1]} pixels and the image {result.shape[2]} × {result.shape[1]}: they must be of one size"
            )
        w = weights(mask, bool(context.job.get("maskInverted")))
        if weight is not None:
            w = w * np.float32(weight)
    else:
        w = np.float32(weight)
    fitsio.write(result_path, result * w + original * (np.float32(1.0) - w), header)
