import { Component, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ClaudePanel } from './claude/claude-panel';
import { SetupState } from './setup/setup-state';

/**
 * The hamburger menu at the end of the header: saving the selected
 * composite step for re-use (always there while a workflow is open, and disabled unless one is selected), the
 * Claude panel (on every page: it is the app's, and stays as it is from one page to the next), and the pages
 * other than the editor.
 */
@Component({
  host: {
    '(document:click)': 'open.set(false)',
    '(document:keydown.escape)': 'open.set(false)',
  },
  imports: [RouterLink],
  selector: 'app-main-menu',
  styleUrl: './main-menu.scss',
  template: `
    <button
      type="button"
      class="menu-button"
      aria-label="Menu"
      [disabled]="!setup.complete()"
      [title]="setup.complete() ? '' : 'Finish setting up first'"
      [attr.aria-expanded]="open()"
      (click)="toggle($event)"
    >
      <span data-icon="menu" aria-hidden="true"></span>
    </button>
    @if (open()) {
      <nav class="menu-items" aria-label="Menu" animate.leave="leaving">
        @if (workflowOpen()) {
          <button
            type="button"
            [disabled]="!compositeSelected()"
            [title]="
              compositeSelected()
                ? 'Keep a copy of the selected composite step, to add to any workflow and to share'
                : 'Select one composite step to save it for re-use'
            "
            (click)="saveComposite.emit()"
          >
            Save composite for re-use
          </button>
        }
        <button
          type="button"
          class="claude"
          [disabled]="claude.enabled() === false"
          [title]="
            claude.enabled() === false
              ? 'The Claude panel is turned off: turn it on in Settings › Claude'
              : claude.open()
                ? 'Hide the Claude panel. Claude goes on with what it is doing'
                : 'Show Claude Code in a panel at the left, running in this app’s folder'
          "
          (click)="claude.toggle()"
        >
          {{ claude.open() ? 'Hide Claude' : 'Show Claude' }}
        </button>
        <a routerLink="/settings">Settings</a>
      </nav>
    }
  `,
})
export class MainMenu {
  /** Whether a workflow is in the editor, and the editor showing: only then is there a composite to save. */
  readonly workflowOpen = input(false);

  /** Whether one composite step is all that is selected in the editor: what "Save composite for re-use" saves. */
  readonly compositeSelected = input(false);
  /** That composite is to be saved for re-use. */
  readonly saveComposite = output<void>();

  protected readonly claude = inject(ClaudePanel);
  /** Until the app is set up, the wizard is all there is: the menu leads nowhere. */
  protected readonly setup = inject(SetupState);

  /** Whether the menu is showing. Any click (including on one of its entries) closes it. */
  protected readonly open = signal(false);

  protected toggle(event: Event): void {
    event.stopPropagation(); // or the document click handler would close it again
    this.open.update((open) => !open);
  }
}
