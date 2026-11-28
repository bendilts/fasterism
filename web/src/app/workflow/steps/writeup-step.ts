import { Component, computed, effect, inject, signal } from '@angular/core';
import { offerMore, stepExpanded } from '../step-expansion';
import { isWriteup, type Writeup } from '@fasterism/shared/execution/writeup';
import { WRITE_UP } from '@fasterism/shared/tool/custom';
import { apiGet, errorMessage } from '../../api';
import { StepStatuses } from '../../execution/step-statuses';
import { Field } from '../field';
import { StepBody, type StepFor } from '../step-body';

/**
 * The Write-up step: its settings (the lines no header carries) and, once it is generated as it is now, the
 * account it gave, as it will look in a post, with a button that copies it as rich text (headings and lists
 * kept by an editor that takes them) and one that copies its Markdown.
 */
@Component({
  selector: 'app-writeup-step',
  imports: [Field],
  styles: `
    @use 'step' as *;
    @use 'mixins' as *;

    :host {
      @include step-body;
    }

    .note {
      @include step-note;
    }

    .error {
      @include verbatim;
      margin: 0;
      color: var(--error-text);
    }

    .copy {
      @include row(0.4rem);
      flex-wrap: wrap;

      button {
        @include step-button;
      }
    }

    .text,
    pre {
      box-sizing: border-box;
      max-height: 18rem;
      margin: 0;
      padding: 0.4rem 0.5rem;
      overflow: auto;
      border: 1px solid var(--border);
      border-radius: 4px;
      background: var(--fill-faint);
      cursor: text;
      user-select: text;
    }

    pre {
      @include mono;
      @include verbatim;
    }

    summary {
      cursor: pointer;
    }

    // (the account is put in as HTML, which the styles of this component do not reach by themselves)
    .text ::ng-deep {
      h3 {
        margin: 0 0 0.4rem;
        font-size: 1rem;
      }

      p {
        margin: 0.4rem 0 0.2rem;
      }

      ul,
      ol {
        margin: 0;
        padding-left: 1.4rem;
      }
    }
  `,
  template: `
    @let params = step().params;
    <app-field name="title" [field]="fields.title" [value]="params.title" (commit)="setParam('title', $event)" />
    <app-field name="telescope" [field]="fields.telescope" [value]="params.telescope" (commit)="setParam('telescope', $event)" />
    <app-field name="mount" [field]="fields.mount" [value]="params.mount" (commit)="setParam('mount', $event)" />
    <app-field name="notes" [field]="fields.notes" [value]="params.notes" (commit)="setParam('notes', $event)" />
    @if (error(); as message) {
      <p class="error" role="alert">{{ message }}</p>
    } @else if (writeup(); as account) {
      <div class="copy">
        <button type="button" (click)="copyRichText(account)">Copy rich text</button>
        <button type="button" (click)="copyMarkdown(account)">Copy Markdown</button>
        <span class="note" role="status">{{ copied() }}</span>
      </div>
      <div class="text" data-drag="own" [innerHTML]="account.html"></div>
      <!-- (folded away until the step is shown whole: in a frame that is the frame's button, StepExpansion) -->
      <details [open]="expanded()" (toggle)="expanded.set($any($event.target).open)">
        <summary>Markdown</summary>
        <pre tabindex="0" data-drag="own">{{ account.markdown }}</pre>
      </details>
    } @else if (url() === undefined) {
      <p class="note">Generate this step to have its write-up.</p>
    }
  `,
})
export class WriteupStep extends StepBody<StepFor<typeof WRITE_UP.id>> {
  private readonly shownWhole = stepExpanded();
  protected readonly expanded = this.shownWhole.expanded;
  protected readonly offered = offerMore(
    () => 0,
    () => 0,
    () => this.writeup() !== undefined,
  );
  private readonly statuses = inject(StepStatuses);

  protected readonly fields = WRITE_UP.fields;

  /** Where the write-up is, if the step is generated as it is now. */
  protected readonly url = computed(() => this.statuses.output(this.store.pathTo(this.nodeId()), WRITE_UP.outputs[0].id));
  /** What is there, once it has arrived. */
  protected readonly writeup = signal<Writeup | undefined>(undefined);
  protected readonly error = signal<string | undefined>(undefined);
  /** What the last press of a copy button came to. */
  protected readonly copied = signal('');

  constructor() {
    super();
    effect(() => {
      const url = this.url();
      this.writeup.set(undefined);
      this.error.set(undefined);
      this.copied.set('');
      if (url === undefined) return;
      // (an answer that comes after the step has changed again is of another write-up)
      const current = (): boolean => this.url() === url;
      apiGet(isWriteup, url).then(
        (answer) => current() && this.writeup.set(answer),
        (err: unknown) => current() && this.error.set(errorMessage(err)),
      );
    });
  }

  /** As HTML, and as its Markdown for where only plain text is taken. */
  protected copyRichText(account: Writeup): void {
    if (typeof ClipboardItem === 'undefined') return this.copyMarkdown(account);
    const item = new ClipboardItem({
      'text/html': new Blob([account.html], { type: 'text/html' }),
      'text/plain': new Blob([account.markdown], { type: 'text/plain' }),
    });
    this.said(navigator.clipboard.write([item]), 'Rich text copied');
  }

  protected copyMarkdown(account: Writeup): void {
    this.said(navigator.clipboard.writeText(account.markdown), 'Markdown copied');
  }

  private said(copying: Promise<void>, done: string): void {
    copying.then(
      () => this.copied.set(done),
      () => this.copied.set('Could not copy: select the text and copy it'),
    );
  }
}
