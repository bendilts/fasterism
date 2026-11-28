// What the small popups of the canvas share (the tool search, the list of ports to connect to): how large they
// are, where they go, and how the keys stay in them while they are open.

/** The size of a popup, in pixels: its width, and the most it is high. */
export const POPUP_WIDTH = 320;
export const POPUP_HEIGHT = 360;
const MARGIN = 8;

/** Where a popup goes that is to appear at `anchor`, in viewport pixels: there, moved as needed to stay on screen. */
export function onScreen(anchor: { readonly left: number; readonly top: number }): { left: number; top: number } {
  return {
    left: Math.max(MARGIN, Math.min(anchor.left, window.innerWidth - POPUP_WIDTH - MARGIN)),
    top: Math.max(MARGIN, Math.min(anchor.top, window.innerHeight - POPUP_HEIGHT - MARGIN)),
  };
}

/**
 * Tab was pressed in a popup: the focus goes to the next thing in it that takes the focus (the one before,
 * with Shift), round and round, and never out of it to the page behind, which cannot be used while it is open.
 */
export function keepFocusIn(popup: HTMLElement, event: KeyboardEvent): void {
  if (event.key !== 'Tab') return;
  event.preventDefault();
  const stops = [...popup.querySelectorAll<HTMLElement>('input, button, [tabindex="0"]')].filter((stop) => !stop.hasAttribute('disabled'));
  const at = stops.findIndex((stop) => stop === document.activeElement);
  const next = stops[(at + (event.shiftKey ? -1 : 1) + stops.length) % stops.length];
  next?.focus();
}

/**
 * Where a key takes the marked entry of a list of `count` entries from `index`: the arrows one entry on, round
 * the ends; Page Up and Page Down a screenful, Home and End all the way, and those stop at the ends. Undefined
 * for any other key, and for an empty list.
 */
export function listMove(key: string, index: number, count: number): number | undefined {
  const PAGE = 10;
  if (count === 0) return undefined;
  switch (key) {
    case 'ArrowDown':
      return (index + 1) % count;
    case 'ArrowUp':
      return (index - 1 + count) % count;
    case 'PageDown':
      return Math.min(count - 1, index + PAGE);
    case 'PageUp':
      return Math.max(0, index - PAGE);
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return undefined;
  }
}

let popups = 0;
/** A prefix for the ids of one popup's elements, which its ARIA attributes name each other by. */
export function popupId(kind: string): string {
  return `${kind}-${++popups}`;
}
