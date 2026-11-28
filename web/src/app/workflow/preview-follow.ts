// Keeps a step's live preview in sight as the canvas is scrolled up and down. The preview stands beside its
// step (the `step-preview` mixin: absolutely placed, to the right of the step's frame), and a step can be much
// taller than the window: with the preview fixed to the step's top, the setting being changed and the picture
// that follows it could not both be seen. So the preview slides down beside the step, its top kept just
// inside the top of the canvas's window, but never below the step's own bottom, and never above its top: it
// never covers the step, and it stays the step's. Left and right are not touched: that is the user's scrolling.
//
// Positions are measured on the screen (getBoundingClientRect), where the canvas's zoom (a CSS transform of
// the grid) is already applied, and the offset written back is divided by that zoom, since the preview is
// placed inside the zoomed grid. (CSS `position: sticky` cannot do this: it does not follow a transform
// between the element and the box that scrolls.)

/** How far below the top of the canvas's window the preview's top is kept, in screen pixels. */
export const FOLLOW_MARGIN = 8;

/**
 * Where the preview's top is to be, below the top of its step's frame, in the frame's own (unzoomed) pixels.
 * `frame` and `viewportTop` are on the screen; `height` is the preview's height on the screen; `zoom` is how
 * many screen pixels one of the frame's is.
 */
export function followedOffset(
  frame: { readonly top: number; readonly bottom: number },
  height: number,
  viewportTop: number,
  zoom: number,
  margin = FOLLOW_MARGIN,
): number {
  // as low as it may go: its bottom at the step's bottom, or at the step's top if it is the taller of the two
  const lowest = Math.max(frame.top, frame.bottom - height);
  const wanted = Math.min(lowest, Math.max(frame.top, viewportTop + margin));
  return Math.max(0, (wanted - frame.top) / (zoom > 0 ? zoom : 1));
}

/**
 * Starts keeping `preview` in sight: it is moved (its `top`) whenever the canvas is scrolled, the window is
 * resized, or the preview or its step changes size. Returns what stops it. The canvas is the closest ancestor
 * of class `scroller` (the editor's), or else the window.
 */
export function followScrolling(preview: HTMLElement): () => void {
  const frame = (preview.offsetParent ?? preview.parentElement) as HTMLElement | null;
  if (!frame) return () => undefined;
  const scroller = preview.closest<HTMLElement>('.scroller');
  let frameRequest = 0;
  const place = (): void => {
    frameRequest = 0;
    const box = frame.getBoundingClientRect();
    const zoom = frame.offsetHeight > 0 ? box.height / frame.offsetHeight : 1;
    const viewportTop = scroller ? scroller.getBoundingClientRect().top : 0;
    const offset = followedOffset(box, preview.getBoundingClientRect().height, viewportTop, zoom);
    const top = `${Math.round(offset * 100) / 100}px`;
    if (preview.style.top !== top) preview.style.top = top;
  };
  // at most once a frame, however many scroll events come
  const schedule = (): void => {
    if (frameRequest === 0) frameRequest = requestAnimationFrame(place);
  };
  const target: HTMLElement | Window = scroller ?? window;
  target.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);
  const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : undefined;
  sizes?.observe(preview);
  sizes?.observe(frame);
  schedule();
  return () => {
    target.removeEventListener('scroll', schedule);
    window.removeEventListener('resize', schedule);
    sizes?.disconnect();
    if (frameRequest !== 0) cancelAnimationFrame(frameRequest);
    preview.style.top = '';
  };
}
