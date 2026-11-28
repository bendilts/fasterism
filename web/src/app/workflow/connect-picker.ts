import { afterNextRender, Component, computed, ElementRef, input, output, signal, viewChild } from '@angular/core';
import { keepFocusIn, listMove, onScreen, popupId, POPUP_HEIGHT, POPUP_WIDTH } from './popup';

/** A port a line may end on, as the list names it: "Pick one frame › Frames". */
export interface ConnectChoice {
  /** The port's key (routing/route.ts). */
  readonly key: string;
  readonly name: string;
  /** What is not advised about a line to it, if anything (Linking: a convention, a setting): said under the name. */
  readonly warning?: string;
}

/**
 * The list that pops up at an output's dot when it is used from the keyboard: the inputs a line from it may end
 * on, each by its step and port. Arrow keys and Enter (or a click) pick one; Escape or a click anywhere else
 * cancels. What dragging a line with the pointer does by lighting up the ports, for who has no pointer.
 */
@Component({
  selector: 'app-connect-picker',
  styleUrl: './tool-picker.scss',
  styles: `
    .warning {
      display: block;
      margin-top: 0.15rem;
      color: var(--warning-text);
      font-size: 0.8em;
      white-space: normal;

      [data-icon] {
        margin-right: 0.2rem;
      }
    }
  `,
  template: `
    <div class="backdrop" (click)="cancelled.emit()"></div>
    <div
      class="picker"
      role="dialog"
      [attr.aria-label]="label()"
      [style.left.px]="position().left"
      [style.top.px]="position().top"
      [style.width.px]="width"
      [style.max-height.px]="height"
    >
      <p class="title" [id]="id + '-title'">{{ label() }}</p>
      <ul
        #list
        role="listbox"
        tabindex="0"
        [attr.aria-labelledby]="id + '-title'"
        [attr.aria-activedescendant]="choices().length > 0 ? id + '-' + active() : null"
        (keydown)="onKey($event)"
      >
        @for (choice of choices(); track choice.key) {
          <li
            role="option"
            [id]="id + '-' + $index"
            [class.active]="$index === active()"
            [attr.aria-selected]="$index === active()"
            (mousemove)="active.set($index)"
            (click)="picked.emit(choice.key)"
          >
            <span class="name">{{ choice.name }}</span>
            @if (choice.warning; as warning) {
              <span class="warning"><span data-icon="warning" aria-hidden="true"></span>Warning: {{ warning }}</span>
            }
          </li>
        } @empty {
          <li class="none">No input of another step can take this line.</li>
        }
      </ul>
    </div>
  `,
  host: { '(document:keydown.escape)': 'cancelled.emit()' },
})
export class ConnectPicker {
  /** Where to appear, in viewport pixels; moved as needed to stay on screen. */
  readonly anchor = input.required<{ left: number; top: number }>();
  /** What is being connected: "Connect Files of Select to". */
  readonly label = input.required<string>();
  readonly choices = input.required<readonly ConnectChoice[]>();
  /** The key of the port that was picked. */
  readonly picked = output<string>();
  readonly cancelled = output<void>();

  protected readonly id = popupId('connect-picker');
  protected readonly width = POPUP_WIDTH;
  protected readonly height = POPUP_HEIGHT;
  protected readonly position = computed(() => onScreen(this.anchor()));
  /** Index in `choices` of the entry Enter would pick. */
  protected readonly active = signal(0);

  private readonly list = viewChild.required<ElementRef<HTMLElement>>('list');

  constructor() {
    afterNextRender(() => this.list().nativeElement.focus());
  }

  protected onKey(event: KeyboardEvent): void {
    const list = this.list().nativeElement;
    keepFocusIn(list, event);
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      const choice = this.choices()[this.active()];
      if (choice) this.picked.emit(choice.key);
      return;
    }
    const index = listMove(event.key, this.active(), this.choices().length);
    if (index === undefined) return;
    event.preventDefault(); // or the list scrolls by itself as well
    this.active.set(index);
    // optional call: not every DOM has it (jsdom)
    list.querySelectorAll('[role="option"]').item(index)?.scrollIntoView?.({ block: 'nearest' });
  }
}
