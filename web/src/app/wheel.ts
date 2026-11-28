/**
 * The wheel scrolls, and never sets a value (docs/editor.md, "The wheel never sets a value"): a browser gives
 * the wheel, and two fingers on a trackpad, to the control under the pointer where that control takes it (a
 * number box that has the focus counts up and down, and in some browsers a slider moves and a list goes to
 * its next option), so that scrolling past one changes a setting. Here the control does not get it, and what
 * the control is in scrolls by as much instead, as if the pointer were beside the control.
 *
 * On the window, for the whole app, and not passive, as taking the wheel from the control is preventing what
 * the browser would do. With Ctrl or Cmd the wheel is a zoom, which is somebody else's (`CanvasView`).
 */
export function keepWheelForScrolling(on: Window = window): () => void {
  const onWheel = (event: WheelEvent): void => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey) return;
    const control = event.target;
    if (!(control instanceof Element) || !takesWheel(control)) return;
    event.preventDefault();
    // lines (a mouse wheel in some browsers) are bigger steps than pixels
    const pixels = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : 16;
    // Shift turns a wheel that only goes up and down sideways, which some browsers leave to be done here
    const sideways = event.shiftKey && event.deltaX === 0;
    const x = (sideways ? event.deltaY : event.deltaX) * pixels;
    const y = (sideways ? 0 : event.deltaY) * pixels;
    if (x !== 0) scrolling(control, 'x', x)?.scrollBy({ left: x, behavior: 'instant' });
    if (y !== 0) scrolling(control, 'y', y)?.scrollBy({ top: y, behavior: 'instant' });
  };
  on.addEventListener('wheel', onWheel, { passive: false, capture: true });
  return () => on.removeEventListener('wheel', onWheel, { capture: true });
}

/** Whether a browser may change this element's value for the wheel. A number box only does while it has the focus. */
function takesWheel(element: Element): boolean {
  if (element instanceof HTMLSelectElement) return true;
  if (!(element instanceof HTMLInputElement)) return false;
  return element.type === 'range' || (element.type === 'number' && element.ownerDocument.activeElement === element);
}

/**
 * What scrolls when the wheel goes this way over the control: the nearest thing around it that scrolls along
 * that axis and has further to go, as the browser picks it. Nothing behind a modal dialog: that is not to move.
 */
function scrolling(control: Element, axis: 'x' | 'y', delta: number): Element | undefined {
  const page = control.ownerDocument.scrollingElement;
  for (let element = control.parentElement; element; element = element.parentElement) {
    const style = getComputedStyle(element);
    const overflow = axis === 'x' ? style.overflowX : style.overflowY;
    if (element === page || overflow === 'auto' || overflow === 'scroll') {
      const at = axis === 'x' ? element.scrollLeft : element.scrollTop;
      const end = axis === 'x' ? element.scrollWidth - element.clientWidth : element.scrollHeight - element.clientHeight;
      // (a scroll position is not always a whole number of pixels: within one of the end is at the end)
      if (delta < 0 ? at > 0 : at < end - 1) return element;
    }
    if (element instanceof HTMLDialogElement && element.matches(':modal')) return undefined;
  }
  return undefined;
}
