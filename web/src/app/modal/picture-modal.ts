import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import type { HealthFinding } from '@fasterism/shared/picture/health';
import { ImageHealthTags } from '../workflow/image-health';
import { OpenInSiril } from '../workflow/open-in-siril';
import { WorkflowStore } from '../workflow/workflow-store';
import { Modal } from './modal';
import { PanZoom } from './pan-zoom';

/** What the "Linear" on a picture means: its tooltip, here and on the picture of a step. */
export const LINEAR_HINT = 'The image is linear: this picture of it was stretched for the screen, and the image itself is far darker.';

/**
 * One picture, as large as the window lets it be, in a dialog that covers most of the window. The owner shows
 * it and takes it away when `closed` says so (the close button, Escape, or a click outside the dialog).
 *
 * The big picture can take a moment to arrive; until it has, the small one the owner already shows (`preview`)
 * is drawn in its place, at the same size.
 *
 * An owner that has other pictures to go on to, one before and one after this one, names them (`previous`,
 * `next`): the left and right arrow keys, or the buttons in the heading, then say so (`go`), and the owner
 * shows the other picture. The buttons are there whenever the owner can go anywhere, and cannot be used where
 * there is nothing that way.
 *
 * Where there is a picture of the image at its own size (`original`), the switch in the heading shows it in
 * place of the quicker one (`fullResolution`, which the owner keeps): it is made when it is first asked for,
 * so it can be a while, and until it has come the quicker one stays in its place. Then a click on the picture
 * shows it at its own size, one pixel of the image to one of the page, with the place clicked kept under the
 * pointer, and a drag moves it about; another click fits it to the dialog again. The switch is always there,
 * and cannot be used where there is no such picture (`src` is the image itself already).
 *
 * The gestures that zoom and move the canvas are the picture's while it is shown (PanZoom): a pinch on a
 * trackpad (or the wheel with Ctrl or Cmd) zooms whichever picture is there about the pointer, and two fingers
 * (or the wheel) move a picture that is larger than the dialog. Nothing behind the dialog moves.
 *
 * A picture of a linear image, stretched for the screen (`linear`), says "Linear" in a tag beside its heading,
 * as the picture on the step does. After it comes what the owner says of the image's health (`health`: how much
 * of it is blown and crushed, where its sky and its subject sit; workflow/image-health.ts), all of it, not only
 * what is trouble as on the step.
 *
 * Where the owner names the image the picture is of (`image`, the picture's id), a button in the heading shows
 * that image in Siril itself (OpenInSiril), whichever resolution is shown here, and beside it what there is to
 * say of that: on its way, open, or why it could not be.
 *
 * Of a step whose live picture shows the image arriving at it while it is held (a stretch, curves, green removal, a real
 * preview: `before`), holding this picture shows that image too, for as long as it is held: at the resolution
 * shown, and with the zoom and place the picture has, laid over it. It is loaded with the picture, so it is
 * there the moment it is held.
 */
@Component({
  selector: 'app-picture-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ImageHealthTags, Modal, PanZoom],
  styleUrl: './picture-modal.scss',
  template: `
    <app-modal [label]="label()" (dismissed)="closed.emit()">
      <!-- focusable, so that a click on the picture keeps the keys here, where the arrows are listened to -->
      <div class="view" tabindex="-1" (keydown.arrowleft)="key($event, 'previous')" (keydown.arrowright)="key($event, 'next')">
        <header>
          <h2>{{ label() }}</h2>
          @if (holding()) {
            <p class="state" role="status">Held: the image as it arrives at the step</p>
          }
          @if (holding() ? before()?.linear : linear()) {
            <p class="linear" [title]="linearHint">Linear</p>
          }
          @if (!holding() && health(); as found) {
            <app-image-health class="health" [findings]="found" />
          }
          @if (state() === 'loading') {
            <p class="state" role="status">Making the full-resolution picture…</p>
          } @else if (state() === 'failed') {
            <p class="state failed" role="status">The full-resolution picture could not be made: the image may no longer be kept.</p>
          }
          <!-- (where the document is only looked at with no server behind it, the viewer of a shared workflow, there
               is no image to hand to Siril and none at full resolution: the bigger picture is all there is) -->
          @if (!locked() && image(); as picture) {
            @let note = siril.note(picture);
            @if (note) {
              <p
                class="state"
                [class.failed]="note.kind === 'error'"
                [attr.role]="note.kind === 'error' ? 'alert' : 'status'"
                [title]="note.text"
              >
                {{ note.text }}
              </p>
            }
            <button
              type="button"
              class="siril"
              title="Show this image in Siril itself, to look at it closely or to try things on it there. Nothing comes back from Siril."
              [disabled]="note?.kind === 'working'"
              (click)="siril.open(picture)"
            >
              Open in Siril
            </button>
          }
          @if (!locked()) {
            <button
              type="button"
              class="resolution"
              role="switch"
              aria-label="Full resolution"
              [attr.aria-checked]="showsOriginal()"
              [title]="
                original() === undefined
                  ? 'This picture is the image itself already'
                  : fullResolution()
                    ? 'Show the quicker, smaller picture again'
                    : 'Show the image at full resolution, to zoom into the detail (it can take a while to make)'
              "
              [disabled]="original() === undefined"
              (click)="fullResolutionChange.emit(!fullResolution())"
            >
              <span data-icon="high_res" aria-hidden="true"></span>
            </button>
          }
          @if (navigable()) {
            <button
              type="button"
              class="step"
              aria-label="Previous step"
              [title]="
                previous() === undefined ? 'No step before this one with a picture' : 'Previous step: ' + previous() + ' (Left arrow)'
              "
              [disabled]="previous() === undefined"
              (click)="go.emit('previous')"
            >
              <span data-icon="chevron_left" aria-hidden="true"></span>
            </button>
            <button
              type="button"
              class="step"
              aria-label="Next step"
              [title]="next() === undefined ? 'No step after this one with a picture' : 'Next step: ' + next() + ' (Right arrow)'"
              [disabled]="next() === undefined"
              (click)="go.emit('next')"
            >
              <span data-icon="chevron_right" aria-hidden="true"></span>
            </button>
          }
          <button type="button" class="close" aria-label="Close" title="Close" (click)="closed.emit()">
            <span data-icon="close" aria-hidden="true"></span>
          </button>
        </header>
        <div
          class="picture"
          [appPanZoom]="sheet"
          #view="panZoom"
          [class.zoomable]="state() === 'shown'"
          [style.background-image]="placeholder()"
          [title]="hint(view.zoomed())"
          (clicked)="click($event)"
          (pointerdown)="hold($event)"
          (pointerup)="holding.set(false)"
          (pointercancel)="holding.set(false)"
          (lostpointercapture)="holding.set(false)"
          (pointerleave)="holding.set(false)"
        >
          <div #sheet class="sheet">
            @if (showsOriginal()) {
              <img
                [class.waiting]="state() !== 'shown'"
                [src]="original()"
                [alt]="label()"
                draggable="false"
                (load)="loadedOriginal.set(original())"
                (error)="failedOriginal.set(original())"
              />
            } @else {
              <img [src]="src()" [alt]="label()" draggable="false" />
            }
            @if (before(); as arriving) {
              <!-- laid over the picture, at its size and place, and loaded beforehand: seen at once when it is held -->
              <div class="before" [class.held]="holding()">
                <img [src]="arriving.full" alt="" draggable="false" />
                @if (showsOriginal()) {
                  <img [src]="arriving.original" alt="" draggable="false" />
                }
              </div>
            }
          </div>
        </div>
      </div>
    </app-modal>
  `,
})
export class PictureModal {
  /** The address of the picture. */
  readonly src = input.required<string>();
  /** What the picture is of: its heading, and what it is called where it is not seen. */
  readonly label = input.required<string>();
  /** The address of a smaller picture of the same thing that is already loaded, if there is one. */
  readonly preview = input<string>();
  /** The address of a picture of the image at its own size, if there is one apart from `src`. */
  readonly original = input<string>();
  /** That picture is shown, in place of `src`. */
  readonly fullResolution = input(false);
  /** The image is linear, and the picture of it (at any size) was stretched for the screen: said beside the heading. */
  readonly linear = input(false);
  /** The id of the picture (previewUrl): the image it is of can be opened in Siril, with the button in the heading. */
  readonly image = input<string>();
  /** What there is to say of the health of the image (shared/src/picture/health.ts): a row of tags beside the heading. */
  readonly health = input<readonly HealthFinding[]>();
  /**
   * The pictures of the image arriving at the step, where holding the step's own live picture shows it (the
   * step's tool says so: step-bodies.ts, registerComparison): holding this picture shows it too, at the same
   * resolution, zoom and place, for as long as it is held.
   */
  readonly before = input<{ readonly full: string; readonly original: string; readonly linear?: true }>();
  /** Whether the owner has pictures to go on to at all: then the buttons for it are shown. */
  readonly navigable = input(false);
  /** What the picture before this one is of, if there is one to go back to. */
  readonly previous = input<string>();
  /** What the picture after this one is of, if there is one to go on to. */
  readonly next = input<string>();
  readonly closed = output<void>();
  /** The other picture is asked for: the one before or the one after. */
  readonly go = output<'previous' | 'next'>();
  /** The switch asks for the picture at the image's own size, or for the quicker one again. */
  readonly fullResolutionChange = output<boolean>();

  protected readonly linearHint = LINEAR_HINT;
  protected readonly siril = inject(OpenInSiril);
  /** The picture is held: the image arriving is shown in its place. */
  protected readonly holding = signal(false);

  private readonly panZoom = viewChild(PanZoom);

  protected readonly locked = inject(WorkflowStore).locked;
  // (never where the document is only looked at with no server behind it: there is no picture at the image's own
  // size there, whatever was last chosen in the app on this machine, and no switch to choose otherwise)
  protected readonly showsOriginal = computed(() => !this.locked() && this.fullResolution() && this.original() !== undefined);
  /** The address of the picture at full size that has come, and of one that could not be had. */
  protected readonly loadedOriginal = signal<string | undefined>(undefined);
  protected readonly failedOriginal = signal<string | undefined>(undefined);
  /** How the picture at full size is getting on, where it is asked for. */
  protected readonly state = computed((): 'quick' | 'loading' | 'failed' | 'shown' => {
    if (!this.showsOriginal()) return 'quick';
    const original = this.original();
    if (this.failedOriginal() === original) return 'failed';
    return this.loadedOriginal() === original ? 'shown' : 'loading';
  });
  protected readonly placeholder = computed(() => {
    // (the picture at full size takes a while: the bigger picture, already here, stands in for it)
    const preview = this.showsOriginal() ? this.src() : this.preview();
    return preview === undefined || this.panZoom()?.zoomed() ? null : `url(${JSON.stringify(preview)})`;
  });

  constructor() {
    // another picture (the other resolution, or the step was generated again) is fitted again: it is another size
    effect(() => {
      this.showsOriginal();
      this.original();
      this.src();
      const view = this.panZoom();
      untracked(() => view?.fit());
    });
  }

  /** What the picture's tooltip says: what a click does, and what holding it does. */
  protected hint(zoomed: boolean): string {
    const click = zoomed
      ? 'Click to fit the picture to the window; drag to move it'
      : this.state() === 'shown'
        ? 'Click a place to see it at full size'
        : undefined;
    const hold = this.before() === undefined ? undefined : 'Hold it to see the image as it arrives at the step';
    return [click, hold].filter((part) => part !== undefined).join('. ');
  }

  protected hold(event: PointerEvent): void {
    if (event.button === 0 && this.before() !== undefined) this.holding.set(true);
  }

  protected key(event: Event, direction: 'previous' | 'next'): void {
    if (!this.navigable()) return;
    event.preventDefault();
    if ((direction === 'previous' ? this.previous() : this.next()) !== undefined) this.go.emit(direction);
  }

  /** A click on the picture: at its own size it is fitted to the dialog again; the one at full size, fitted, is shown at its own size there. */
  protected click(at: { readonly x: number; readonly y: number }): void {
    const view = this.panZoom();
    if (view?.zoomed()) view.fit();
    else if (this.state() === 'shown') view?.zoomTo(1, at.x, at.y);
  }
}
