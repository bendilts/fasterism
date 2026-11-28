// A real preview: the operation of a step run on a part of the image arriving at it, for looking at what its
// settings do without generating the step. These are the shapes that cross the API (/api/previews...); which
// tools have one, and how, is tool/realpreview.ts.
import {
  isArray,
  isBoolean,
  isEqual,
  isInteger,
  isNonEmptyString,
  isNullable,
  isNumber,
  isObject,
  isOption,
  isSome,
  isString,
  refine,
  type ValidatedType,
} from "./validator.ts";
import { isNodeId } from "./workflow/ids.ts";
import { isWorkflow } from "./workflow/workflow.ts";

/**
 * What of the image is previewed (the two forms of tool/realpreview.ts): a rectangle of it at full resolution,
 * its edges in pixels of the image (what lies outside the image is left off); or all of it, reduced by a whole
 * factor so that its longest side is at most `size` pixels.
 */
export const isPreviewRegion = isSome(
  refine(isObject({ kind: isEqual("crop"), left: isInteger, top: isInteger, right: isInteger, bottom: isInteger }), (box, path) =>
    box.right > box.left && box.bottom > box.top && box.left >= 0 && box.top >= 0 ? [] : [`${path} is not a rectangle`],
  ),
  refine(isObject({ kind: isEqual("reduced"), size: isInteger }), (region, path) =>
    region.size >= 16 && region.size <= 8192 ? [] : [`${path}.size is not between 16 and 8192`],
  ),
);
export type PreviewRegion = ValidatedType<typeof isPreviewRegion>;

/**
 * POST /api/previews: run the operation of one step of this workflow on a part of the image arriving at it.
 * `target` is the step's path; the step must be one whose tool has a real preview (tool/realpreview.ts), and
 * what it reads must have been generated as it is now: nothing is generated for a preview (409 otherwise, in
 * words). The workflow travels with the request, as for a generation.
 *
 * `session` says whose preview it is (one per step body on screen): a later request of the same session
 * abandons an earlier one that the worker has not started on, and is answered after one it has. `frame`, for a
 * tool previewed on one frame of a set: the content hash of the frame (default: the first of the set).
 *
 * Answers with RealPreview once it is done, which may be a while; at once if the same preview was made before.
 */
export const isRealPreviewRequest = isObject({
  workflow: isWorkflow,
  target: isArray(isNodeId),
  region: isPreviewRegion,
  session: isNonEmptyString,
  frame: isOption(isString),
});
export type RealPreviewRequest = ValidatedType<typeof isRealPreviewRequest>;

/** One picture of a preview: "before" (what arrives), "after" (what the step gives), or one more that the tool's entry names. */
export const isRealPreviewPicture = isObject({
  name: isString,
  label: isString,
  /** Where it is to be had, a JPEG. It never changes. */
  url: isString,
  /**
   * Where its real values are, for a tool whose entry says `values` (tool/realpreview.ts): the image of the
   * picture before any stretch, as 32-bit floats (picture/values.ts decodeValues), reduced to at most
   * VALUES_SIZE pixels on its longest side. It never changes either.
   */
  values: isOption(isString),
});
export type RealPreviewPicture = ValidatedType<typeof isRealPreviewPicture>;

export const isRealPreviewDone = isObject({
  status: isEqual("done"),
  /** What identifies the preview: the image, the part of it, the settings and the tool. The same again is the same id. */
  id: isString,
  /** "before" first, then "after", then any others. All are of the same part of the image and the same size. */
  pictures: isArray(isRealPreviewPicture),
  /** The size of the pictures, in pixels. */
  width: isNumber,
  height: isNumber,
  /** The size of the image itself. */
  imageWidth: isNumber,
  imageHeight: isNumber,
  /** By how much the image was reduced: 1 for a crop. */
  factor: isNumber,
  /** The image arriving was taken to be linear: "before" is shown with a screen stretch, and so is what is shown like it. */
  linear: isBoolean,
  /** One line the step's operation says about its result on the part previewed, if it says one. */
  message: isNullable(isString),
  /** It was made before, and only found again. */
  cached: isBoolean,
});
export type RealPreviewDone = ValidatedType<typeof isRealPreviewDone>;

/** What POST /api/previews answers: the preview, or that a later request of its session took its place before it was started. */
export const isRealPreview = isSome(isRealPreviewDone, isObject({ status: isEqual("abandoned") }));
export type RealPreview = ValidatedType<typeof isRealPreview>;

/**
 * POST /api/previews/abandon: nobody is waiting for the previews of this session any more (its step is no longer
 * looked at). One that the worker has not started on is dropped; one it is working on is finished, and kept,
 * for going back to. With `stop` it is stopped (its processes are killed): for a preview that takes too long.
 * Answers with `{}`.
 */
export const isAbandonPreviewRequest = isObject({ session: isNonEmptyString, stop: isOption(isBoolean) });
export type AbandonPreviewRequest = ValidatedType<typeof isAbandonPreviewRequest>;

/** Where a picture of the preview with this id is to be had. */
export function realPreviewPictureUrl(id: string, name: string): string {
  return `/api/previews/${encodeURIComponent(id)}/${encodeURIComponent(name)}.jpg`;
}

/** Where the real values of a picture of the preview with this id are (`values` of its entry). */
export function realPreviewValuesUrl(id: string, name: string): string {
  return `/api/previews/${encodeURIComponent(id)}/${encodeURIComponent(name)}.values`;
}
