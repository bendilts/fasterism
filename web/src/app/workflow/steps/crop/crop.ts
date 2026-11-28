// What the settings of the Crop step mean for an image of a given size, and back: the arithmetic of the crop
// step (crop-step.ts), kept apart from what is on the screen. The step's commands are made from the settings
// the same way (shared/src/tool/sirilscript.ts, `crop`), so the rectangle marked here is the one Siril is given.
//
// The step has a margin for each side, and a margin below zero cuts that much away (none above zero is taken:
// Siril's crop cannot add pixels). What a margin is counted in is the `mode`: pixels, or a fraction of the
// image's width or height.

/** The size of an image, in pixels. */
export interface Size {
  readonly width: number;
  readonly height: number;
}

/** The part of an image that is kept: its edges in pixels of the image, from the image's upper left corner. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export type Side = keyof Box;

/** The sides, each with the setting that is its margin. */
export const SIDES = [
  { side: 'left', field: 'leftMargin' },
  { side: 'top', field: 'topMargin' },
  { side: 'right', field: 'rightMargin' },
  { side: 'bottom', field: 'bottomMargin' },
] as const satisfies readonly { readonly side: Side; readonly field: string }[];

export type MarginField = (typeof SIDES)[number]['field'];
export type Margins = Readonly<Record<MarginField, number>>;

type Params = Readonly<Record<string, unknown>>;

const numberOr = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** How many pixels one unit of a margin is, across and down: the image's size where the margins are fractions of it (the tool's default). */
function pixelsPerUnit(params: Params, size: Size): { readonly x: number; readonly y: number } {
  return params['mode'] === 'AbsolutePixels' ? { x: 1, y: 1 } : { x: size.width, y: size.height };
}

/** Whether a side runs across (its margin is counted along the width) or down. */
const across = (side: Side): boolean => side === 'left' || side === 'right';

/** The margins as the settings have them. */
export function marginsOf(params: Params): Margins {
  return {
    leftMargin: numberOr(params['leftMargin'], 0),
    topMargin: numberOr(params['topMargin'], 0),
    rightMargin: numberOr(params['rightMargin'], 0),
    bottomMargin: numberOr(params['bottomMargin'], 0),
  };
}

/**
 * What these settings keep of an image of this size, as far as it is inside the image and at least one pixel
 * each way: a margin above zero counts as none here.
 */
export function cropBox(params: Params, size: Size): Box {
  const scale = pixelsPerUnit(params, size);
  const margins = marginsOf(params);
  const cut = (field: MarginField, per: number, most: number): number => clamp(Math.round(-margins[field] * per), 0, most);
  const left = cut('leftMargin', scale.x, size.width - 1);
  const top = cut('topMargin', scale.y, size.height - 1);
  return {
    left,
    top,
    right: size.width - cut('rightMargin', scale.x, size.width - left - 1),
    bottom: size.height - cut('bottomMargin', scale.y, size.height - top - 1),
  };
}

/**
 * The margins that keep `box` of an image of this size, in the mode the settings are in. A side of the box that
 * is where the settings have it already keeps its margin exactly as it is (a number typed in is not rounded by
 * moving another side); the others are whole pixels, said in the mode's unit.
 */
export function marginsFor(box: Box, params: Params, size: Size): Margins {
  const scale = pixelsPerUnit(params, size);
  const now = cropBox(params, size);
  const margins = { ...marginsOf(params) };
  for (const { side, field } of SIDES) {
    if (box[side] === now[side]) continue;
    const per = across(side) ? scale.x : scale.y;
    const cut = side === 'left' || side === 'top' ? box[side] : (across(side) ? size.width : size.height) - box[side];
    // (`|| 0`: nothing cut away is 0, not -0)
    margins[field] = per === 1 ? -cut || 0 : Number((-cut / per).toFixed(6)) || 0;
  }
  return margins;
}

/** The two ends of a stretch from `a` to `b` in either order, at least one pixel long and within 0 and `most`. */
export function span(a: number, b: number, most: number): readonly [number, number] {
  const low = clamp(Math.min(a, b), 0, most);
  const high = clamp(Math.max(a, b), 0, most);
  if (high - low >= 1) return [low, high];
  return low + 1 <= most ? [low, low + 1] : [most - 1, most];
}

/** `box` moved by so many pixels, as far as it stays inside the image. */
export function moved(box: Box, dx: number, dy: number, size: Size): Box {
  const x = clamp(dx, -box.left, size.width - box.right);
  const y = clamp(dy, -box.top, size.height - box.bottom);
  return { left: box.left + x, top: box.top + y, right: box.right + x, bottom: box.bottom + y };
}

export function sameBox(a: Box, b: Box): boolean {
  return a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom;
}
