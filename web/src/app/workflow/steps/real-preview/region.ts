// The rectangle of a real preview on the picture of the image arriving: what a drag, a click and the arrow
// keys make of it (region-picker.ts), kept apart from what is on the screen. Everything is in pixels of the
// image itself, and every result is a rectangle that can be previewed (fittedBox).
import { fittedBox, type ImageSize, type PreviewBox } from '@fasterism/shared/tool/realpreview';

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** `box` moved by so many pixels, as far as it stays inside the image. */
export function movedBox(box: PreviewBox, dx: number, dy: number, size: ImageSize): PreviewBox {
  const x = clamp(Math.round(dx), -box.left, size.width - box.right);
  const y = clamp(Math.round(dy), -box.top, size.height - box.bottom);
  return { left: box.left + x, top: box.top + y, right: box.right + x, bottom: box.bottom + y };
}

/** `box`, as large as it is, with its middle at a point of the image, as far as it stays inside the image. */
export function centredOn(box: PreviewBox, x: number, y: number, size: ImageSize): PreviewBox {
  return movedBox(box, x - (box.left + box.right) / 2, y - (box.top + box.bottom) / 2, size);
}

/** The rectangle drawn from one point of the image to another, in either order. */
export function drawnBox(
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
  size: ImageSize,
): PreviewBox {
  return fittedBox({ left: from.x, top: from.y, right: to.x, bottom: to.y }, size);
}

export function sameBox(a: PreviewBox | undefined, b: PreviewBox | undefined): boolean {
  return a === b || (!!a && !!b && a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom);
}
