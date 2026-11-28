import { afterNextRender, Component, DestroyRef, ElementRef, inject, input, output, viewChild } from '@angular/core';
import { animateOnLayer, EASE_IN, MOTION_FAST_MS, motionAllowed } from '../motion';

/**
 * A modal dialog: its content is drawn in a panel in the middle of the window, above everything else, and
 * the rest of the app cannot be clicked, focused or typed into while it is there.
 *
 * It is open for as long as it exists, so the owner shows it with `@if` and takes it away again, also when
 * `dismissed` says the user wants out (Escape, or a click outside the panel):
 *
 *     @if (asking()) {
 *       <app-modal label="Choose a folder" (dismissed)="asking.set(false)">...</app-modal>
 *     }
 *
 * An owner that does not take it away keeps it: nothing the user or the browser does closes it for longer than
 * it takes to open it again (which is how a dialog that must be answered stays).
 *
 * The panel is as large as its content, up to the size of the window; the content sets its own size.
 *
 * How it stays on top wherever it is used: it is a native `<dialog>` opened with showModal(), which the
 * browser draws in its top layer, above every z-index, and which makes the rest of the page inert. And it
 * moves itself to the end of `<body>`, so that nothing it was declared inside (the zoomed canvas, a step
 * with a transform) scales, clips or restyles it.
 *
 * It appears over a moment, and goes over one (docs/editor.md, "Motion"): taken away, it is closed at once, so
 * that the app is in use again, and what was in it is seen fading for a moment more (`leave`).
 */
@Component({
  selector: 'app-modal',
  styleUrl: './modal.scss',
  template: `
    <dialog
      #dialog
      tabindex="-1"
      [attr.aria-label]="label()"
      (cancel)="dismiss($event)"
      (close)="closed()"
      (keydown.escape)="dismiss($event)"
      (keydown)="$event.stopPropagation()"
      (pointerdown)="pressed($event)"
      (click)="clicked($event)"
    >
      <div class="panel"><ng-content /></div>
    </dialog>
  `,
})
export class Modal {
  /** What the dialog is, for assistive technology. */
  readonly label = input.required<string>();
  /** The user asked to leave: Escape, or a click outside the panel. The owner decides whether to close. */
  readonly dismissed = output<void>();

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  /** Whether the press of the click under way began outside the panel: a drag that only ends there is not a click outside. */
  protected pressedOutside = false;
  /** The owner has taken the modal away: the dialog closing is then what was meant. */
  #gone = false;

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterNextRender(() => {
      host.ownerDocument.body.append(host);
      this.show();
    });
    inject(DestroyRef).onDestroy(() => {
      this.#gone = true;
      const dialog = this.dialog().nativeElement;
      // closing, rather than just removing, gives the focus back to where it was
      const shown = dialog.open && host.isConnected;
      if (typeof dialog.close === 'function' && dialog.open) dialog.close();
      host.remove();
      if (shown && motionAllowed()) this.leave(host, dialog);
    });
  }

  /**
   * Shows what was in the dialog going. The dialog is closed and its owner is done with it: this is its element
   * alone, put back at the end of `<body>` once Angular has taken apart what it was in, open as a dialog that
   * is not modal (so in nobody's way, and inert), until it has faded.
   */
  private leave(host: HTMLElement, dialog: HTMLDialogElement): void {
    const body = host.ownerDocument.body;
    queueMicrotask(() => {
      host.inert = true;
      host.setAttribute('aria-hidden', 'true');
      host.classList.add('leaving');
      dialog.setAttribute('open', '');
      body.append(host);
      animateOnLayer(host, [{ opacity: 1 }, { opacity: 0 }], { duration: MOTION_FAST_MS, easing: EASE_IN, fill: 'forwards' }, () =>
        host.remove(),
      );
    });
  }

  private show(): void {
    const dialog = this.dialog().nativeElement;
    if (dialog.open) return;
    // every browser has showModal(); the test environment (jsdom) does not
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }

  /**
   * The dialog was closed, and not by the owner: `cancel` can be refused only so often (a browser lets a second
   * Escape, or the back gesture, close a dialog whatever the page says). The owner's state still says open, and
   * the app behind must not be usable while it does, so the dialog is opened again; and the owner is told that
   * the user wants out, as for any other way of asking.
   */
  protected closed(): void {
    if (this.#gone) return;
    this.show();
    this.dismissed.emit();
  }

  /*
   * Methods, not expressions in the template: Angular prevents the default of an event whose handler expression
   * comes to `false`, which `pressedOutside = …` and `… && …` do for every press and click in the panel (no caret
   * put in a text box, no checkbox ticked).
   */
  protected pressed(event: PointerEvent): void {
    this.pressedOutside = event.target === this.dialog().nativeElement;
  }

  protected clicked(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement && this.pressedOutside) this.dismissed.emit();
  }

  /** Escape closes a dialog by itself; here the owner does it, so that its state and the screen agree. */
  protected dismiss(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.dismissed.emit();
  }
}
