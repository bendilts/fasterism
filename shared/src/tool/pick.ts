// "Pick one frame" by name: the frame chosen stays the same frame however often what is before the step is
// worked out again. A set has no order of its own (its positions are those of the files sorted by content hash),
// and every new calibration writes new bytes, so a position names another frame after each one; a file name does
// not change: the app's steps give each frame under the name it arrived with, and what a program adds to the
// end of a name (`_c` calibrated, `_cc` cosmetic-corrected, `_r` registered, ...) is told from the name itself.

/** The name of a file without its extension: `Light_0005_c_cc.fit` → `Light_0005_c_cc`. */
export function frameStem(name: string): string {
  return name.replace(/\.[A-Za-z0-9]+$/, "");
}

/**
 * Whether the file `name` is the frame `frame` (a name with or without its extension): the same name, or one of
 * them is the other with more added after a `_` (what a program that worked on the frame adds), so that a frame
 * chosen as it arrived at one place is found before and after such a program too. `_0001` is not `_00010`: what
 * is added starts with `_`.
 */
export function isFrame(name: string, frame: string): boolean {
  const a = frameStem(name);
  const b = frameStem(frame);
  if (a === "" || b === "") return false;
  return a === b || a.startsWith(`${b}_`) || b.startsWith(`${a}_`);
}

/** What `pickByName` found: the one file, or why there is none. */
export type NamedPick<T> = { readonly file: T } | { readonly error: string };

/**
 * The file of `files` that is the frame `frame` (isFrame): the one of exactly that name if there is one, or else
 * the only one that matches. None, or several that are equally good, is an error that says so.
 */
export function pickByName<T extends { readonly name: string }>(files: readonly T[], frame: string): NamedPick<T> {
  const wanted = frameStem(frame.trim());
  if (wanted === "") return { error: "No frame is named: click one of the pictures beside the step, or type its file name" };
  const matching = files.filter((file) => isFrame(file.name, wanted));
  const exact = matching.filter((file) => frameStem(file.name) === wanted);
  if (exact.length === 1 && exact[0]) return { file: exact[0] };
  if (exact.length === 0 && matching.length === 1 && matching[0]) return { file: matching[0] };
  if (matching.length === 0) {
    const count = files.length === 1 ? "the 1 frame" : `the ${files.length} frames`;
    return { error: `${wanted} is not among ${count} arriving (it may have been rejected by a step before this one)` };
  }
  const names = (exact.length > 1 ? exact : matching).map((file) => file.name).join(", ");
  return { error: `More than one frame arriving is ${wanted}: ${names}` };
}
