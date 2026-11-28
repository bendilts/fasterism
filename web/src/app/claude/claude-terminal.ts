import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { CLAUDE_PATH, isClaudeEvent, type ClaudeEvent, type ClaudePage, type ClaudeRequest } from '@fasterism/shared/claude';
import { nameOf } from '@fasterism/shared/workflow/graph';
import { filter, map } from 'rxjs';
import type { FitAddon } from '@xterm/addon-fit';
import type { Terminal } from '@xterm/xterm';
import { EDITOR_ROUTE, WorkflowFile } from '../files/workflow-file';
import { motionAllowed } from '../motion';
import { Selection } from '../workflow/selection';
import { WorkflowStore } from '../workflow/workflow-store';
import { CLAUDE_CONNECTION, ClaudePanel, type ClaudeConnection } from './claude-panel';

/** How long after the connection was lost a new one is tried: this long at first, twice as long after each try that fails... */
const RECONNECT_FIRST_MS = 500;
/** ...but never longer than this. */
const RECONNECT_MAX_MS = 10_000;

/** Where the panel is with its session. */
type State =
  | { readonly kind: 'connecting' }
  | { readonly kind: 'running' }
  | { readonly kind: 'exited'; readonly code: number | null }
  | { readonly kind: 'problem'; readonly message: string };

/**
 * The Claude panel: Claude Code, in a terminal (xterm.js) that is the browser's end of one the server keeps
 * (server/src/claudehost.ts), at the left of the page and as wide as its edge is dragged. It is the same
 * session in every window, and across reloads and the server's restarts: a window new to it is shown what was
 * written so far. The terminal itself is loaded the first time the panel is opened, not before.
 *
 * It also tells the session what the user is looking at (`page`): the page, the workflow in the editor, the
 * composite the canvas is inside of and the steps selected, whatever page the panel is open beside. Claude is
 * told of it with every prompt.
 */
@Component({
  selector: 'app-claude-terminal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './claude-terminal.scss',
  templateUrl: './claude-terminal.html',
  host: {
    '[style.width.px]': 'panel.width()',
    // closed, it is hidden and not taken away; on the way it has a class the stylesheets go by (`phase`)
    '[hidden]': 'phase() === "closed"',
    '[class.arriving]': 'phase() === "arriving"',
    '[class.leaving]': 'phase() === "leaving"',
    '(animationend)': 'arrived($event)',
    // what is typed here is Claude's: not the editor's shortcuts, nor anything else's on the page
    '(keydown)': '$event.stopPropagation()',
  },
})
export class ClaudeTerminal {
  protected readonly panel = inject(ClaudePanel);
  private readonly openConnection = inject(CLAUDE_CONNECTION);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly screen = viewChild.required<ElementRef<HTMLElement>>('screen');

  private readonly router = inject(Router);
  private readonly file = inject(WorkflowFile);
  private readonly store = inject(WorkflowStore);
  private readonly selection = inject(Selection);
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );

  /** What the user is looking at: what Claude is told of with every prompt. */
  private readonly page = computed((): ClaudePage => {
    const url = this.url();
    const path = this.file.path();
    if (url.split(/[?#]/)[0] !== EDITOR_ROUTE || path === undefined) return { url, workflow: undefined };
    const { nodes } = this.store.workflow().graph;
    return {
      url,
      workflow: {
        path,
        title: this.store.document().title,
        viewing: this.file.viewing()?.version,
        inside: this.store.path().map(({ id, name }) => ({ id, name })),
        selected: [...this.selection.nodes()].flatMap((id) => {
          const step = nodes[id];
          return step ? [{ id, name: nameOf(step), tool: step.tool }] : [];
        }),
      },
    };
  });
  /** The page as the session was last told of it, on this connection. */
  #told: string | undefined;

  protected readonly state = signal<State>({ kind: 'connecting' });
  /** Whether the session was started by an earlier version of the app than the server's: updated on request. */
  protected readonly outdated = signal(false);
  /** Whether the edge is being dragged. */
  protected readonly dragging = signal(false);
  /**
   * Where the panel is between closed and open. It slides in and out (the mixin `slide-over`), and for as long
   * as that takes it is `arriving` or `leaving`: it is hidden only once it has gone, and the editor's toolbar
   * goes with its edge while it has either class (styles.scss). Without motion it is open or closed at once,
   * as it is when the page is loaded with it open: it is only there, beside the page.
   *
   * What is beside it is laid out further right once it has arrived, and back as soon as it sets off; whoever
   * asked to be kept steady is told when (`ClaudePanel.keepSteady`: the canvas, which then stays where it is in
   * the window, under the panel).
   */
  protected readonly phase = signal<'closed' | 'arriving' | 'open' | 'leaving'>(
    this.panel.open() && !this.panel.changed ? 'open' : this.towards(this.panel.open()),
  );
  #wasOpen = this.panel.open();
  /** By how much what is beside the panel was said to have moved right for it (`steady`), to be said back. */
  #moved = 0;
  private readonly injector = inject(Injector);

  #terminal: Terminal | undefined;
  #fit: FitAddon | undefined;
  #connection: ClaudeConnection | undefined;
  /** The session the terminal shows; null before there is one. */
  #session: string | null = null;
  #failures = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #destroyed = false;

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => void this.load());
    effect(() => this.tellPage(this.page()));
    // (another window may have told it of its own page meanwhile: this one is what is looked at now)
    const focused = (): void => this.tellPage(this.page(), true);
    window.addEventListener('focus', focused);
    effect(() => {
      const open = this.panel.open();
      if (open === this.#wasOpen) return;
      this.#wasOpen = open;
      untracked(() => {
        const phase = this.towards(open);
        this.phase.set(phase);
        // (arriving, the room is taken only at the end: `arrived`. Otherwise with this render, before it is seen)
        if (phase !== 'arriving') afterNextRender(() => this.steady(open), { injector: this.injector });
      });
    });
    // opened again: the terminal is as wide as the panel is now, and is typed into at once
    effect(() => {
      if (!this.panel.open()) return;
      this.panel.width();
      requestAnimationFrame(() => {
        this.refit();
        this.#terminal?.focus();
      });
    });
    destroyRef.onDestroy(() => {
      window.removeEventListener('focus', focused);
      this.#destroyed = true;
      clearTimeout(this.#timer);
      this.#connection?.close();
      this.#terminal?.dispose();
    });
  }

  /** The phase that leads to open, or to closed: on the way there, where anything moves. */
  private towards(open: boolean): 'closed' | 'arriving' | 'open' | 'leaving' {
    if (!motionAllowed()) return open ? 'open' : 'closed';
    return open ? 'arriving' : 'leaving';
  }

  /** An animation of the panel itself is over (not one of something inside it): it is where it was going. */
  protected arrived(event: AnimationEvent): void {
    if (event.target !== this.host.nativeElement) return;
    // (the animation that kept the room from being taken is over with this event: the page is laid out beside the panel now)
    if (this.phase() === 'arriving') this.steady(true);
    this.phase.update((phase) => (phase === 'arriving' ? 'open' : phase === 'leaving' ? 'closed' : phase));
  }

  /** Says that the panel has just taken its room (or given back what it had taken), to who stays where it is then. */
  private steady(taken: boolean): void {
    const by = taken ? this.host.nativeElement.offsetWidth - this.#moved : -this.#moved;
    if (by === 0) return;
    this.#moved += by;
    this.panel.shifted(by);
  }

  private async load(): Promise<void> {
    const [{ Terminal }, { FitAddon }] = await Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit')]);
    if (this.#destroyed) return;
    const style = getComputedStyle(this.host.nativeElement);
    const terminal = new Terminal({
      cursorBlink: true,
      fontFamily: style.getPropertyValue('--font-mono').trim() || 'monospace',
      fontSize: 13,
      scrollback: 10_000,
      theme: this.theme(),
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(this.screen().nativeElement);
    terminal.onData((data) => this.say({ type: 'input', data }));
    terminal.onResize(({ cols, rows }) => this.say({ type: 'resize', cols, rows }));
    this.#terminal = terminal;
    this.#fit = fit;
    new ResizeObserver(() => this.refit()).observe(this.screen().nativeElement);
    // the page's colours are light or dark as the system's are: so is the terminal
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (this.#terminal) this.#terminal.options.theme = this.theme();
    });
    this.refit();
    if (this.panel.open()) terminal.focus();
    this.connect();
  }

  /** The terminal's colours: the panel's own. */
  private theme(): { background: string; foreground: string; cursor: string; selectionBackground: string } {
    const style = getComputedStyle(this.screen().nativeElement);
    return {
      background: style.backgroundColor,
      foreground: style.color,
      cursor: style.color,
      selectionBackground: '#3d8bd955',
    };
  }

  /** As many characters as fit the panel; nothing while it is hidden (it has no size then). */
  private refit(): void {
    const screen = this.screen().nativeElement;
    if (!this.#fit || screen.clientWidth === 0 || screen.clientHeight === 0) return;
    this.#fit.fit();
  }

  /** Tells the session what the user is looking at, unless it was told just that already (or `again`). */
  private tellPage(page: ClaudePage, again = false): void {
    const text = JSON.stringify(page);
    if (this.#connection?.readyState !== WebSocket.OPEN || (text === this.#told && !again)) return;
    this.#told = text;
    this.say({ type: 'page', page });
  }

  private say(request: ClaudeRequest): void {
    if (this.#connection?.readyState === WebSocket.OPEN) this.#connection.send(JSON.stringify(request));
  }

  private connect(): void {
    clearTimeout(this.#timer);
    if (this.#destroyed) return;
    if (!this.openConnection || typeof location === 'undefined') {
      this.state.set({ kind: 'problem', message: 'There is no connection to the server here.' });
      return;
    }
    const connection = this.openConnection(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${CLAUDE_PATH}`);
    this.#connection = connection;
    connection.onopen = () => {
      this.#failures = 0;
      const terminal = this.#terminal;
      this.say({ type: 'attach', cols: terminal?.cols ?? 80, rows: terminal?.rows ?? 24, session: this.#session });
      this.#told = undefined;
      this.outdated.set(false); // (said again on this connection if it still is)
      this.tellPage(this.page());
    };
    connection.onmessage = (message: MessageEvent<unknown>) => {
      let event: unknown;
      try {
        event = JSON.parse(String(message.data));
      } catch {
        return;
      }
      if (isClaudeEvent(event)) this.heard(event);
    };
    connection.onclose = () => {
      if (this.#connection !== connection) return;
      this.#connection = undefined;
      if (this.#destroyed) return;
      // (a problem stays said: the server is asked again, and says it again if it still is one)
      if (this.state().kind !== 'problem') this.state.set({ kind: 'connecting' });
      const wait = Math.min(RECONNECT_FIRST_MS * 2 ** this.#failures++, RECONNECT_MAX_MS);
      this.#timer = setTimeout(() => this.connect(), wait);
    };
  }

  private heard(event: ClaudeEvent): void {
    const terminal = this.#terminal;
    switch (event.type) {
      case 'session':
        if (event.replay !== undefined) {
          terminal?.reset();
          terminal?.write(event.replay);
        }
        this.#session = event.session;
        this.state.set({ kind: 'running' });
        break;
      case 'output':
        terminal?.write(event.data);
        break;
      case 'exited':
        this.state.set({ kind: 'exited', code: event.code });
        break;
      case 'problem':
        this.state.set({ kind: 'problem', message: event.message });
        break;
      case 'outdated':
        this.outdated.set(true);
        break;
    }
  }

  /**
   * Ends the outdated session and carries the conversation on in one of the app as it is now. The connection
   * goes with the old one, and the panel connects again by itself.
   */
  protected update(): void {
    this.outdated.set(false);
    this.state.set({ kind: 'connecting' });
    this.say({ type: 'update' });
  }

  /** Starts a new session, the last one having ended. */
  protected startAgain(): void {
    const terminal = this.#terminal;
    this.state.set({ kind: 'connecting' });
    if (this.#connection?.readyState === WebSocket.OPEN) {
      this.say({ type: 'start', cols: terminal?.cols ?? 80, rows: terminal?.rows ?? 24 });
    } else {
      this.connect();
    }
    terminal?.focus();
  }

  /** The panel's right edge, dragged: it is as wide as the pointer is far from the page's left. */
  protected drag(down: PointerEvent): void {
    if (down.button !== 0) return;
    down.preventDefault();
    const edge = down.currentTarget;
    if (!(edge instanceof HTMLElement)) return;
    edge.setPointerCapture(down.pointerId);
    this.dragging.set(true);
    const left = this.host.nativeElement.getBoundingClientRect().left;
    const move = (event: PointerEvent): void => this.panel.resize(event.clientX - left);
    const up = (): void => {
      edge.removeEventListener('pointermove', move);
      edge.removeEventListener('pointerup', up);
      edge.removeEventListener('pointercancel', up);
      this.dragging.set(false);
    };
    edge.addEventListener('pointermove', move);
    edge.addEventListener('pointerup', up);
    edge.addEventListener('pointercancel', up);
  }

  /** The keyboard's way to the same: the arrows make it narrower or wider. */
  protected nudge(event: KeyboardEvent): void {
    const step = event.shiftKey ? 80 : 20;
    if (event.key === 'ArrowLeft') this.panel.resize(this.panel.width() - step);
    else if (event.key === 'ArrowRight') this.panel.resize(this.panel.width() + step);
    else return;
    event.preventDefault();
  }
}
