import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { framesUrl, fullPictureUrl, isFrameList, type FrameList, type FrameSource } from '@fasterism/shared/generation';
import { apiGet, errorMessage } from '../api';
import { Modal } from '../modal/modal';
import { PanZoom } from '../modal/pan-zoom';

type Frame = FrameList['frames'][number];

/** How long each frame is shown while the frames are blinked, in milliseconds: the choices offered. */
export const BLINK_INTERVALS = [250, 500, 1000, 2000] as const;
const DEFAULT_INTERVAL = 500;
/** How long a frame has to be the one shown before its picture at full size is asked for, in milliseconds: not for every frame stepped past. */
const SHARP_AFTER = 200;

/** What is known of one frame besides its picture (Select subframes: its measurements), shown under it. */
export interface FrameNote {
  /** A line about the frame ("FWHM 3.6″, eccentricity 0.42, 143 stars"). */
  readonly text: string;
  /** Whether the frame is given on; undefined: the viewer says nothing about it. */
  readonly approved?: boolean;
  /** Kept (true) or dropped (false) by hand, whatever the rule says; null: as the rule says. */
  readonly kept?: boolean | null;
  /** Why the rule drops it, if it does. */
  readonly why?: string;
}

/** A frame kept or dropped by hand in the viewer (undefined: left to the rule again). */
export interface FrameMark {
  readonly name: string;
  readonly hash: string;
  readonly keep: boolean | undefined;
}

/** The position `by` places on from `index` among `count`, round from the last to the first and back. */
export function stepped(index: number, by: number, count: number): number {
  return count === 0 ? 0 : (((index + by) % count) + count) % count;
}

/**
 * A set of frames one at a time, as large as the window lets them be, in a dialog: what a blink comparator is
 * for. The arrow keys (or the buttons) go from one frame to the next, Home and End to the first and the last,
 * and Play blinks through them at the pace chosen (Space starts and stops it), so that a frame that is not like
 * the others (a cloud, a trail, a frame that is shifted or out of focus) stands out.
 *
 * The frames are the ones that some outputs of steps that have been generated gave together (`sources`, as
 * StepStatuses.arrivingFrom or .gave say), in the order of their positions in the set; their pictures are made
 * by the server the first time they are asked for (GET framesUrl), so a blink waits on a frame whose picture has
 * not arrived yet rather than run ahead of it. The owner shows it with `@if` and takes it away on `closed`.
 *
 * The picture is zoomed and moved as the one of a step shown large is (PanZoom: a pinch, or the wheel with Ctrl
 * or Cmd, about the pointer; two fingers, the wheel or a drag to move it; F, or the button, fits it to the
 * dialog again), and stays as it is from one frame to the next, blinked or stepped: the same star, or the same
 * edge of a nebula, in every frame, which is how one that is softer than the others is found. What is zoomed
 * is a small picture (previews.ts, 800 pixels) unless the switch in the heading asks for the frames at full
 * resolution (fullPictureUrl, by the frame's content hash): each is then made when the frame has been looked at
 * for a moment (SHARP_AFTER; the next one ahead of time), the small one in its place until it has come, and a
 * blink waits for it.
 *
 * An owner that knows more of the frames (Select subframes) gives `notes`, by content hash: a line under each
 * picture, and whether it is approved; with `marking`, each frame can also be kept or dropped by hand there
 * (the K, D and R keys, or the buttons), which `marked` tells the owner, whose setting it is. `start` is the
 * content hash of the frame to open on.
 */
@Component({
  selector: 'app-frame-viewer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Modal, PanZoom],
  styleUrl: './frame-viewer.scss',
  template: `
    <app-modal [label]="label()" (dismissed)="closed.emit()">
      <div #view class="view" tabindex="-1" (keydown)="key($event)">
        <header>
          <h2>{{ label() }}</h2>
          @if (current(); as frame) {
            <span class="where" role="status">{{ index() + 1 }} of {{ count() }} · {{ frame.name }}</span>
          }
          <button
            type="button"
            class="resolution"
            role="switch"
            aria-label="Full resolution"
            [attr.aria-checked]="fullResolution()"
            [title]="
              fullResolution()
                ? 'Show the quicker, smaller pictures again'
                : 'Show the frames at full resolution, to zoom into the detail (each takes a while to make the first time)'
            "
            (click)="fullResolution.set(!fullResolution())"
          >
            <span data-icon="high_res" aria-hidden="true"></span>
          </button>
          <button type="button" class="close" aria-label="Close" title="Close" (click)="closed.emit()">
            <span data-icon="close" aria-hidden="true"></span>
          </button>
        </header>
        @let list = frames();
        @if (current(); as frame) {
          @if (noteOf(frame); as note) {
            <div class="note" [class.dropped]="note.approved === false">
              <span class="text">{{ note.text }}</span>
              @if (note.approved !== undefined) {
                <span class="state" role="status">{{ stateOf(note) }}</span>
              }
              @if (marking() && frame.hash !== undefined) {
                <span class="marks" role="group" aria-label="Keep or drop this frame">
                  <button
                    type="button"
                    [attr.aria-pressed]="note.kept === true"
                    title="Keep this frame whatever the rule says (K)"
                    (click)="mark(frame, true)"
                  >
                    <span data-icon="check_circle" aria-hidden="true"></span>
                    Keep
                  </button>
                  <button
                    type="button"
                    [attr.aria-pressed]="note.kept === false"
                    title="Drop this frame whatever the rule says (D)"
                    (click)="mark(frame, false)"
                  >
                    <span data-icon="block" aria-hidden="true"></span>
                    Drop
                  </button>
                  <button
                    type="button"
                    [attr.aria-pressed]="note.kept === null || note.kept === undefined"
                    title="Let the rule decide (R)"
                    (click)="mark(frame, undefined)"
                  >
                    <span data-icon="rule" aria-hidden="true"></span>
                    By the rule
                  </button>
                </span>
              }
            </div>
          }
        }
        @if (failed(); as reason) {
          <p class="message" role="alert">The frames could not be listed: {{ reason }}</p>
        } @else if (list === undefined) {
          <p class="message">Listing the frames…</p>
        } @else if (list.length === 0) {
          <p class="message">There are no frames here.</p>
        } @else {
          <div class="picture">
            <div class="frame" [appPanZoom]="sheet">
              <div #sheet class="sheet">
                @if (current(); as frame) {
                  <img
                    [src]="frame.picture"
                    [alt]="frame.name"
                    draggable="false"
                    (load)="arrived(frame.picture)"
                    (error)="arrived(frame.picture)"
                  />
                  <!-- an element of its own for each frame: never the frame before, sharp, over this one -->
                  @for (address of sharpShown(); track address) {
                    <img
                      class="sharp"
                      [class.pending]="!loaded().has(address) || unmade().has(address)"
                      [src]="address"
                      alt=""
                      aria-hidden="true"
                      draggable="false"
                      (load)="arrived(address)"
                      (error)="failedSharp(address)"
                    />
                  }
                }
              </div>
            </div>
            @if (notice(); as text) {
              <p class="waiting" role="status">{{ text }}</p>
            }
            <!-- the next frame's picture is asked for ahead of time, so that stepping on does not wait for it -->
            @if (next(); as frame) {
              <img
                class="ahead"
                [src]="frame.picture"
                alt=""
                aria-hidden="true"
                (load)="arrived(frame.picture)"
                (error)="arrived(frame.picture)"
              />
            }
            @if (sharpAhead(); as address) {
              <img class="ahead" [src]="address" alt="" aria-hidden="true" (load)="arrived(address)" (error)="failedSharp(address)" />
            }
          </div>
          <div class="controls" role="toolbar" aria-label="Frames">
            <button type="button" title="First frame (Home)" aria-label="First frame" (click)="go(0)">
              <span data-icon="first_page" aria-hidden="true"></span>
            </button>
            <button type="button" title="Previous frame (←)" aria-label="Previous frame" (click)="move(-1)">
              <span data-icon="chevron_left" aria-hidden="true"></span>
            </button>
            <button
              type="button"
              class="play"
              [title]="playing() ? 'Stop blinking (Space)' : 'Blink through the frames (Space)'"
              [attr.aria-pressed]="playing()"
              [disabled]="list.length < 2"
              (click)="toggle()"
            >
              <span [attr.data-icon]="playing() ? 'pause' : 'play_arrow'" aria-hidden="true"></span>
              {{ playing() ? 'Stop' : 'Blink' }}
            </button>
            <button type="button" title="Next frame (→)" aria-label="Next frame" (click)="move(1)">
              <span data-icon="chevron_right" aria-hidden="true"></span>
            </button>
            <button type="button" title="Last frame (End)" aria-label="Last frame" (click)="go(list.length - 1)">
              <span data-icon="last_page" aria-hidden="true"></span>
            </button>
            <button
              type="button"
              class="fit"
              title="Fit the picture to the window again (F). A pinch, or the wheel with Ctrl or Cmd, zooms it; a drag moves it."
              aria-label="Fit to window"
              [disabled]="!zoomed()"
              (click)="fit()"
            >
              <span data-icon="fit_screen" aria-hidden="true"></span>
            </button>
            <label class="pace">
              Each frame for
              <select [value]="interval()" (change)="pace($event)">
                @for (ms of intervals; track ms) {
                  <option [value]="ms" [selected]="ms === interval()">{{ ms / 1000 }} s</option>
                }
              </select>
            </label>
          </div>
        }
      </div>
    </app-modal>
  `,
})
export class FrameViewer {
  /** The outputs whose frames are shown together. */
  readonly sources = input.required<readonly FrameSource[]>();
  /** What the frames are ("Frames arriving at Stack L"): the heading, and the dialog's name. */
  readonly label = input.required<string>();
  /** What is known of the frames, by content hash (FrameNote). */
  readonly notes = input<ReadonlyMap<string, FrameNote>>(new Map());
  /** Whether a frame can be kept or dropped by hand here. */
  readonly marking = input(false);
  /** The content hash of the frame to show first. */
  readonly start = input<string>();
  readonly closed = output<void>();
  readonly marked = output<FrameMark>();

  protected readonly intervals = BLINK_INTERVALS;
  protected readonly frames = signal<readonly Frame[] | undefined>(undefined);
  protected readonly failed = signal<string | undefined>(undefined);
  protected readonly index = signal(0);
  protected readonly playing = signal(false);
  protected readonly interval = signal<number>(DEFAULT_INTERVAL);
  /** The pictures that have arrived (the small ones: or failed to), by address. */
  protected readonly loaded = signal<ReadonlySet<string>>(new Set());
  /** The frames are shown at full resolution, each once its picture at that size has come. */
  protected readonly fullResolution = signal(false);
  /** The pictures at full size that could not be made, by address. */
  protected readonly unmade = signal<ReadonlySet<string>>(new Set());
  /** The frame (its small picture's address) that has been the one shown for SHARP_AFTER. */
  private readonly dwelt = signal<string | undefined>(undefined);

  protected readonly count = computed(() => this.frames()?.length ?? 0);
  protected readonly current = computed((): Frame | undefined => this.frames()?.[this.index()]);
  protected readonly next = computed((): Frame | undefined => {
    const count = this.count();
    return count < 2 ? undefined : this.frames()?.[stepped(this.index(), 1, count)];
  });

  /** The address of the current frame's picture at full size, where that is what is shown. */
  private readonly sharp = computed(() => this.sharpOf(this.current()));
  /** That picture, once it is asked for: at once if it has come before, else when the frame has been looked at for a moment. */
  protected readonly sharpShown = computed((): readonly string[] => {
    const address = this.sharp();
    if (address === undefined) return [];
    return this.loaded().has(address) || this.dwelt() === this.current()?.picture ? [address] : [];
  });
  /** The next frame's, asked for ahead of time once this frame's is here (they are made one at a time). */
  protected readonly sharpAhead = computed(() => {
    const address = this.sharp();
    return address !== undefined && this.loaded().has(address) ? this.sharpOf(this.next()) : undefined;
  });
  /** What is still on its way of the frame shown, or could not be had. */
  protected readonly notice = computed(() => {
    const frame = this.current();
    if (!frame) return undefined;
    if (!this.loaded().has(frame.picture)) return 'Making the picture of this frame…';
    const address = this.sharp();
    if (address === undefined || this.loaded().has(address)) return undefined;
    return this.unmade().has(address)
      ? 'The full-resolution picture of this frame could not be made: the image may no longer be kept.'
      : 'Making the full-resolution picture of this frame…';
  });

  private readonly view = viewChild<ElementRef<HTMLElement>>('view');
  private readonly panZoom = viewChild(PanZoom);
  protected readonly zoomed = computed(() => this.panZoom()?.zoomed() ?? false);

  constructor() {
    effect((onCleanup) => {
      const address = framesUrl(this.sources());
      this.frames.set(undefined);
      this.failed.set(undefined);
      this.index.set(0);
      let current = true;
      onCleanup(() => (current = false));
      apiGet(isFrameList, address).then(
        (list) => {
          if (!current) return;
          this.frames.set(list.frames);
          const start = untracked(this.start);
          const at = start === undefined ? -1 : list.frames.findIndex((frame) => frame.hash === start);
          if (at >= 0) this.index.set(at);
        },
        (err: unknown) => {
          if (current) this.failed.set(errorMessage(err));
        },
      );
    });
    // the blink: one step per interval, waiting on a frame whose picture is not there yet
    effect((onCleanup) => {
      if (!this.playing()) return;
      const timer = setInterval(() => {
        if (this.ready()) this.move(1);
      }, this.interval());
      onCleanup(() => clearInterval(timer));
    });
    effect((onCleanup) => {
      const picture = this.current()?.picture;
      const timer = setTimeout(() => this.dwelt.set(picture), SHARP_AFTER);
      onCleanup(() => clearTimeout(timer));
    });
    inject(DestroyRef).onDestroy(() => this.playing.set(false));
    // the keys are the viewer's as soon as it is open
    afterNextRender(() => this.view()?.nativeElement.focus());
  }

  protected go(index: number): void {
    const count = this.count();
    if (count > 0) this.index.set(Math.min(Math.max(0, index), count - 1));
  }

  protected move(by: number): void {
    this.index.set(stepped(this.index(), by, this.count()));
  }

  protected toggle(): void {
    if (this.count() >= 2 || this.playing()) this.playing.set(!this.playing());
  }

  protected pace(event: Event): void {
    const value = Number((event.target as HTMLSelectElement).value);
    if (BLINK_INTERVALS.some((ms) => ms === value)) this.interval.set(value);
  }

  /** "Approved", "Dropped: FWHM 7.00 px, limit 4.72 px", "Approved (kept by hand)". */
  protected stateOf(note: FrameNote): string {
    const state = note.approved ? 'Approved' : 'Dropped';
    if (note.kept === true) return `${state} (kept by hand)`;
    if (note.kept === false) return `${state} (dropped by hand)`;
    return note.why === undefined ? state : `${state}: ${note.why}`;
  }

  protected noteOf(frame: Frame): FrameNote | undefined {
    return frame.hash === undefined ? undefined : this.notes().get(frame.hash);
  }

  protected mark(frame: Frame, keep: boolean | undefined): void {
    if (!this.marking() || frame.hash === undefined) return;
    this.marked.emit({ name: frame.name, hash: frame.hash, keep });
  }

  protected arrived(address: string): void {
    if (!this.loaded().has(address)) this.loaded.set(new Set([...this.loaded(), address]));
  }

  protected failedSharp(address: string): void {
    if (!this.unmade().has(address)) this.unmade.set(new Set([...this.unmade(), address]));
  }

  /** Where the picture of `frame` at full size is to be had, while that is what is asked for. */
  private sharpOf(frame: Frame | undefined): string | undefined {
    return this.fullResolution() && frame?.hash !== undefined ? fullPictureUrl(frame.hash) : undefined;
  }

  /** All that is to be seen of the frame shown is there: a blink can go on. */
  private ready(): boolean {
    const frame = this.current();
    if (!frame || !this.loaded().has(frame.picture)) return false;
    const address = this.sharp();
    return address === undefined || this.loaded().has(address) || this.unmade().has(address);
  }

  protected fit(): void {
    this.panZoom()?.fit();
  }

  private markCurrent(keep: boolean | undefined): void {
    const frame = this.current();
    if (frame) this.mark(frame, keep);
  }

  protected key(event: KeyboardEvent): void {
    // (a key pressed in the drop-down of the pace is that control's)
    if (event.target instanceof HTMLSelectElement) return;
    const actions: Record<string, () => void> = {
      ArrowRight: () => this.move(1),
      ArrowDown: () => this.move(1),
      ArrowLeft: () => this.move(-1),
      ArrowUp: () => this.move(-1),
      Home: () => this.go(0),
      End: () => this.go(this.count() - 1),
      ' ': () => this.toggle(),
      f: () => this.fit(),
      ...(this.marking()
        ? {
            k: () => this.markCurrent(true),
            d: () => this.markCurrent(false),
            r: () => this.markCurrent(undefined),
          }
        : {}),
    };
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const action = Object.hasOwn(actions, key) ? actions[key] : undefined;
    if (!action || this.count() === 0) return;
    // (Space on a button would also click it)
    event.preventDefault();
    action();
  }
}
