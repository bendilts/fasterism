// Motion that a script makes (docs/editor.md, "Motion"): what CSS alone cannot, because where a thing comes from
// is only known once it is drawn where it goes. The times and the easing are those of the stylesheets
// (styles/_tokens.scss), and say the same.

/** How long something takes to move to where it now is, or to appear, in milliseconds (--motion). */
export const MOTION_MS = 170;
/** How long something takes to go (--motion-fast). */
export const MOTION_FAST_MS = 110;
/** Arriving: quick at first, settling in (--ease-out). */
export const EASE_OUT = 'cubic-bezier(0.2, 0.7, 0.2, 1)';
/** Leaving (--ease-in). */
export const EASE_IN = 'cubic-bezier(0.5, 0, 0.9, 0.4)';

/**
 * Moves an element with the Web Animations API, on a layer of its own from before the first frame until after
 * the last: `will-change` names what is about to change, so that the browser has the element drawn into a
 * layer the compositor moves by itself when the motion starts (no frame is spent on that halfway), and it is
 * taken off again when the motion is over or is replaced, so that the layer is not kept. `then` is called
 * once it is over, however it ended.
 */
export function animateOnLayer(
  element: HTMLElement,
  keyframes: Keyframe[],
  options: KeyframeAnimationOptions,
  then?: (animation: Animation) => void,
): Animation {
  const moved = new Set(keyframes.flatMap((frame) => Object.keys(frame)).filter((name) => LAYERED.has(name)));
  const hint = [...moved].join(', ');
  element.style.willChange = hint;
  const animation = element.animate(keyframes, options);
  const over = (): void => {
    // (not if another motion of the element has put its own there since)
    if (element.style.willChange === hint) element.style.willChange = '';
    then?.(animation);
  };
  animation.addEventListener('finish', over);
  animation.addEventListener('cancel', over);
  return animation;
}
/** What the compositor changes by itself, of what is animated here. */
const LAYERED: ReadonlySet<string> = new Set(['opacity', 'translate', 'scale', 'transform']);

/**
 * Whether anything is to move at all: not where the user asked their system for less motion, not while the
 * page is not seen (nothing is drawn, and what was started would all end at once on coming back), and not
 * where the browser cannot (the test environment, jsdom, has neither `matchMedia` nor `animate`).
 */
export function motionAllowed(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  if (typeof Element === 'undefined' || typeof Element.prototype.animate !== 'function') return false;
  if (document.visibilityState === 'hidden') return false;
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
