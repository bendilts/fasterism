import { DestroyRef, Directive, ElementRef, inject } from '@angular/core';

/** How far under (or over) the text its tip is, and how near the edge of the window the tip may come, in pixels. */
const GAP = 4;
const MARGIN = 4;

/** The one tip there is (only one text is under the pointer at a time), and the text it is showing now. */
let tip: HTMLElement | undefined;
let shownFor: HTMLElement | undefined;

function hideTip(): void {
  if (!tip || !shownFor) return;
  shownFor = undefined;
  removeEventListener('scroll', hideTip, true);
  if (tip.matches(':popover-open')) tip.hidePopover();
  tip.hidden = true;
}

function showTip(host: HTMLElement): void {
  if (!tip) {
    tip = document.createElement('div');
    tip.className = 'full-text-tip';
    tip.setAttribute('role', 'tooltip');
    // a popover is drawn in the browser's top layer: over the canvas, and over a modal dialog too
    if ('showPopover' in tip) tip.popover = 'manual';
    document.body.append(tip);
  }
  tip.textContent = (host.textContent ?? '').trim();
  tip.hidden = false;
  if (tip.popover === 'manual' && !tip.matches(':popover-open')) tip.showPopover();
  shownFor = host;

  // under the text and starting where it starts; over it when there is no room under, and never off the window
  const text = host.getBoundingClientRect();
  const size = tip.getBoundingClientRect();
  const left = Math.max(MARGIN, Math.min(text.left, innerWidth - size.width - MARGIN));
  const under = text.bottom + GAP;
  const top = under + size.height > innerHeight - MARGIN ? text.top - GAP - size.height : under;
  tip.style.left = `${left}px`;
  tip.style.top = `${Math.max(MARGIN, top)}px`;

  // what scrolls takes the text away from under its tip
  addEventListener('scroll', hideTip, true);
}

/**
 * On a text that is cut short with an ellipsis: the whole text in a tip, as soon as the pointer is on it (the
 * browser's own `title` takes a second or more). A text that fits gets no tip: there is nothing more to read.
 */
@Directive({
  selector: '[appFullText]',
  host: { '(pointerenter)': 'show()', '(pointerleave)': 'hide()', '(pointerdown)': 'hide()' },
})
export class FullText {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.hide());
  }

  protected show(): void {
    showFullText(this.host);
  }

  protected hide(): void {
    hideFullText(this.host);
  }
}

/** The whole of a text in its tip, if it is cut short: what the directive does, for whoever needs it without the directive. */
export function showFullText(host: HTMLElement): void {
  // (a box to type in has no text of its own to show: what is in it is its value)
  if (host.scrollWidth > host.clientWidth && host.textContent?.trim()) showTip(host);
}

/** Takes the tip away, if it is this text's. */
export function hideFullText(host: HTMLElement): void {
  if (shownFor === host) hideTip();
}
