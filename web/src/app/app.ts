import { Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { isHealth, type Health } from '@fasterism/shared/api';
import { apiGet } from './api';
import { ClaudePanel } from './claude/claude-panel';
import { SetupState } from './setup/setup-state';
import { ClaudeTerminal } from './claude/claude-terminal';
import { CompositeInstallDialog } from './composites/composite-install-dialog';
import { CompositeSaver } from './composites/composite-saver';
import { SaveCompositeDialog } from './composites/save-composite-dialog';
import { Generations } from './execution/generations';
import { ChecksPanel } from './checks/checks-panel';
import { ImageChecks } from './checks/image-checks';
import { ExecutionHistory } from './execution/history-panel';
import { EDITOR_ROUTE, WorkflowFile } from './files/workflow-file';
import { WorkflowHistory } from './files/workflow-history';
import { WorkflowTitle } from './files/workflow-title';
import { MainMenu } from './main-menu';
import { ShareDialog } from './sharing/share-dialog';
import { Modal } from './modal/modal';
import { WorkflowStore } from './workflow/workflow-store';

/** How often a backend that is not connected is asked whether it is there. */
const HEALTH_RETRY_MS = 5000;

@Component({
  imports: [
    ChecksPanel,
    ClaudeTerminal,
    CompositeInstallDialog,
    ExecutionHistory,
    MainMenu,
    Modal,
    RouterLink,
    RouterOutlet,
    SaveCompositeDialog,
    ShareDialog,
    WorkflowHistory,
    WorkflowTitle,
  ],
  selector: 'app-root',
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App {
  /** What the backend last said of itself (GET /api/health); undefined until it has. */
  private readonly health = signal<Health | undefined>(undefined);
  /** Whether the backend answered when last asked; undefined until it has been asked. */
  private readonly answering = signal<boolean | undefined>(undefined);
  /** Counts the times health was asked for, so that a late answer to an earlier one does not count. */
  #asked = 0;

  protected readonly claude = inject(ClaudePanel);
  protected readonly checks = inject(ImageChecks);
  protected readonly setup = inject(SetupState);
  protected readonly generations = inject(Generations);
  protected readonly file = inject(WorkflowFile);
  protected readonly store = inject(WorkflowStore);
  protected readonly saver = inject(CompositeSaver);
  private readonly router = inject(Router);
  /** Whether the editor is what is showing: only there are there steps to select and generate, and a history to look at. */
  protected readonly editing = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects.split(/[?#]/)[0] === EDITOR_ROUTE),
    ),
    { initialValue: false },
  );
  /** How many steps Generate would generate: the selected ones. None of an earlier version that is only being looked at. */
  protected readonly selected = computed(() => (this.editing() && !this.store.readOnly() ? this.generations.targets().length : 0));

  /** How many generations that takes: fewer than the steps where one of them is generated on the way to another. */
  protected readonly queued = computed(() => (this.selected() === 0 ? 0 : this.generations.queued().length));

  /** How many steps "All" would generate: the ones nothing reads, wherever in the workflow the canvas is. */
  protected readonly sinks = computed(() => (this.editing() && !this.store.readOnly() ? this.generations.sinks().length : 0));

  /**
   * What the header says of the backend: that it is up (with its Node version, once known), null when it is
   * not answering, undefined before either is known. The stream of generation events is the connection that
   * is always open, so it is what tells when that changes.
   */
  protected readonly backend = computed((): string | null | undefined => {
    const health = this.health();
    if (this.generations.connected() || this.answering()) return health ? `backend up · Node ${health.node}` : 'backend up';
    return this.answering() === false ? null : undefined;
  });

  /**
   * Which panel is on the right, if any: the workflow's saves (only beside the editor), the generations, or the
   * checks (only beside the editor). There is one at a time (opening one closes the others: the editor's toolbar,
   * WorkflowFile.openHistory).
   */
  protected readonly side = computed((): 'saves' | 'runs' | 'checks' | undefined =>
    this.editing() && this.file.historyOpen()
      ? 'saves'
      : this.generations.open()
        ? 'runs'
        : this.editing() && this.checks.open()
          ? 'checks'
          : undefined,
  );

  constructor() {
    // Asked whenever the connection comes or goes: it may be another backend that answers now, or none. And
    // while there is no connection, every few seconds: a backend that is back is then known of even before
    // the stream is.
    effect((onCleanup) => {
      void this.askHealth();
      if (this.generations.connected()) return;
      const timer = setInterval(() => void this.askHealth(), HEALTH_RETRY_MS);
      onCleanup(() => clearInterval(timer));
    });
  }

  private async askHealth(): Promise<void> {
    const asked = ++this.#asked;
    let health: Health | undefined;
    try {
      health = await apiGet(isHealth, '/api/health');
    } catch {
      health = undefined;
    }
    if (asked !== this.#asked) return;
    if (health) this.health.set(health);
    this.answering.set(health !== undefined);
  }
}
