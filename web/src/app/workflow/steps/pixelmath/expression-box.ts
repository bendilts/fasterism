import { Component, computed, effect, ElementRef, input, output, signal, untracked, viewChild, type OnDestroy } from '@angular/core';
import { describeProblem, type Problem } from '@fasterism/shared/tool/sirilpm';

/** How long typing must stop for what was typed to become an edit, in milliseconds. */
export const COMMIT_PAUSE = 1000;

let boxes = 0;

/**
 * A box of pixel math to type in: one expression (several lines if wanted) or the parameters, with what is
 * wrong with it said under it, each message with its line and column, and a button that puts the caret there.
 *
 * Typing changes nothing in the workflow on every key: `draft` says what the box holds (for the checking and
 * the sketch, which follow the typing), and `commit` makes it an edit once the box is left, or once typing has
 * stopped for a moment (COMMIT_PAUSE), so that an expression typed in one go is one step of undo and not one
 * per character. What the workflow holds is put in the box again when it changes from elsewhere (an undo).
 *
 * `problems` are of the text the box holds now: the step checks the drafts.
 */
@Component({
  selector: 'app-expression-box',
  styles: `
    @use 'mixins' as *;

    :host {
      @include column(0.15rem);
    }
    label {
      @include row(0.4rem);
      opacity: 0.8;
    }
    textarea {
      @include text-field(0.2rem 0.3rem);
      @include mono;
      box-sizing: border-box;
      width: 100%;
      resize: vertical;
      tab-size: 2;

      &[aria-invalid='true'] {
        border-color: var(--error);
      }
    }
    .problems {
      @include plain-list;
      @include column(0.1rem);
      font-size: 0.9em;
    }
    .problem {
      @include ghost-button(0.05rem 0.2rem);
      @include verbatim;
      width: 100%;
      text-align: left;

      &.error {
        color: var(--error-text);
      }
      &.warning {
        opacity: 0.8;
      }
    }
  `,
  template: `
    <label [for]="id">{{ label() }}</label>
    <textarea
      #box
      spellcheck="false"
      autocomplete="off"
      autocapitalize="off"
      [id]="id"
      [rows]="rows()"
      [placeholder]="placeholder()"
      [value]="text()"
      [attr.aria-invalid]="hasErrors()"
      [attr.aria-describedby]="problems().length > 0 ? id + '-problems' : null"
      (input)="typed(box.value)"
      (focus)="focused.emit()"
      (blur)="finish()"
    ></textarea>
    @if (problems().length > 0) {
      <ul class="problems" role="status" [id]="id + '-problems'" [attr.aria-label]="'About ' + label()">
        @for (problem of described(); track $index) {
          <li>
            <button
              type="button"
              class="problem"
              [class.error]="problem.severity === 'error'"
              [class.warning]="problem.severity === 'warning'"
              [title]="'Put the caret there'"
              (click)="show(problem)"
            >
              {{ problem.severity === 'error' ? '' : 'Note: ' }}{{ problem.text }}
            </button>
          </li>
        }
      </ul>
    }
  `,
})
export class ExpressionBox implements OnDestroy {
  /** Which setting the box is for. */
  readonly name = input.required<string>();
  /** What the workflow holds. */
  readonly value = input.required<string>();
  readonly label = input.required<string>();
  readonly rows = input(3);
  readonly placeholder = input('');
  /** What is wrong with what the box holds now, by offsets into it. */
  readonly problems = input<readonly Problem[]>([]);
  /** What the box holds, on every change: not to be kept. */
  readonly draft = output<string>();
  /** A finished change, to be made an edit. */
  readonly commit = output<string>();
  /** The box got the caret, or moved it: where insertions from the list of functions go. */
  readonly focused = output<void>();

  protected readonly id = `expression-box-${++boxes}`;
  private readonly box = viewChild.required<ElementRef<HTMLTextAreaElement>>('box');
  protected readonly text = signal('');
  /** The value the box was last given: when the workflow holds another, the box takes it. */
  private received: string | undefined;
  private pause: ReturnType<typeof setTimeout> | undefined;

  protected readonly hasErrors = computed(() => this.problems().some((p) => p.severity === 'error'));
  protected readonly described = computed(() =>
    this.problems().map((problem) => ({ ...problem, text: describeProblem(this.text(), problem) })),
  );

  constructor() {
    effect(() => {
      const value = this.value();
      untracked(() => {
        if (value === this.received) return;
        this.received = value;
        this.text.set(value);
        this.draft.emit(value);
      });
    });
  }

  ngOnDestroy(): void {
    // (a box that goes is left first, which has made what it held an edit)
    clearTimeout(this.pause);
  }

  /** The textarea, for the list of functions to insert into. */
  get element(): HTMLTextAreaElement {
    return this.box().nativeElement;
  }

  protected typed(text: string): void {
    this.text.set(text);
    this.draft.emit(text);
    clearTimeout(this.pause);
    this.pause = setTimeout(() => this.finish(), COMMIT_PAUSE);
  }

  /** Makes what the box holds an edit, if it is not what the workflow holds already. */
  finish(): void {
    clearTimeout(this.pause);
    this.pause = undefined;
    const text = this.text();
    if (text !== this.value()) this.commit.emit(text);
  }

  /** Puts `text` in place of the selection (or at the caret), with the caret `caret` characters into it, as if typed. */
  insert(text: string, caret = text.length): void {
    const box = this.element;
    const start = box.selectionStart;
    const end = box.selectionEnd;
    const next = box.value.slice(0, start) + text + box.value.slice(end);
    box.value = next;
    box.focus();
    box.setSelectionRange(start + caret, start + caret);
    this.typed(next);
  }

  protected show(problem: Problem): void {
    const box = this.element;
    box.focus();
    box.setSelectionRange(problem.start, Math.max(problem.start, problem.end));
  }
}
