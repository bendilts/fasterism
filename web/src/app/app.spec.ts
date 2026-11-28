import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { addStep as addStepOfSpan, type NewStep } from '@fasterism/shared/workflow/edit';
import { emptyWorkflow } from '@fasterism/shared/workflow/workflow';
import { App } from './app';
import { routes } from './app.routes';
import { Generations } from './execution/generations';
import { fakeBackend } from './files/fake-backend';
import { WorkflowFile } from './files/workflow-file';
import { WorkflowStore } from './workflow/workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('App', () => {
  it('renders the shell', async () => {
    globalThis.fetch = (() => Promise.reject(new Error('no backend in tests'))) as typeof fetch;
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideRouter(routes)],
    }).compileComponents();
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const shell = fixture.nativeElement as HTMLElement;
    // the name mark f/asterism, read out as the name
    expect(shell.querySelector('h1')?.textContent?.replace(/\s+/g, '')).toContain('f/asterism');
    expect(shell.querySelector('h1 a')?.getAttribute('aria-label')).toBe('Fasterism');

    // the hamburger menu opens on click and offers the settings page
    expect(shell.querySelector('.menu-items')).toBeNull();
    shell.querySelector<HTMLButtonElement>('.menu-button')?.click();
    fixture.detectChanges();
    expect(shell.querySelector('.menu-items a')?.getAttribute('href')).toBe('/settings');
    document.body.click();
    fixture.detectChanges();
    expect(shell.querySelector('.menu-items')).toBeNull();
  });

  describe('with a backend that comes and goes', () => {
    let up: boolean;
    let asked: number;

    beforeEach(async () => {
      up = false;
      asked = 0;
      globalThis.fetch = ((input: RequestInfo | URL) => {
        if (String(input) !== '/api/health') return Promise.reject(new Error('unexpected'));
        asked++;
        return up
          ? Promise.resolve(Response.json({ ok: true, name: 'fasterism', node: 'v24.1.0', uptimeSeconds: 3 }))
          : Promise.reject(new Error('offline'));
      }) as typeof fetch;
      await TestBed.configureTestingModule({ imports: [App], providers: [provideRouter(routes)] }).compileComponents();
    });
    afterEach(() => vi.useRealTimers());

    it('says in the header whether the backend is there, and again whenever the connection to it changes', async () => {
      const fixture = TestBed.createComponent(App);
      const status = () => (fixture.nativeElement as HTMLElement).querySelector('.status')?.textContent?.trim();
      const settle = async () => {
        await fixture.whenStable();
        await new Promise((resolve) => setTimeout(resolve));
        await fixture.whenStable();
      };
      await settle();
      expect(status()).toBe('backend not answering');

      up = true;
      TestBed.inject(Generations).connected.set(true);
      fixture.detectChanges();
      expect(status()).toBe('backend up'); // the stream says so before the backend has said what it is
      await settle();
      expect(status()).toBe('backend up · Node v24.1.0');

      up = false;
      TestBed.inject(Generations).connected.set(false);
      await settle();
      expect(status()).toBe('backend not answering');
      expect(asked).toBe(3);
    });

    it('goes on asking a backend that is not connected, so that one that is back is known of', async () => {
      vi.useFakeTimers();
      const fixture = TestBed.createComponent(App);
      const status = () => (fixture.nativeElement as HTMLElement).querySelector('.status')?.textContent?.trim();
      await vi.advanceTimersByTimeAsync(0);
      fixture.detectChanges();
      expect(status()).toBe('backend not answering');
      up = true;
      await vi.advanceTimersByTimeAsync(5000);
      fixture.detectChanges();
      expect(status()).toBe('backend up · Node v24.1.0');
      // connected: the stream tells from here on, and nothing is asked on a timer
      TestBed.inject(Generations).connected.set(true);
      await vi.advanceTimersByTimeAsync(0);
      const before = asked;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(asked).toBe(before);
    });
  });

  it('asks, in a dialog, before changes that cannot be saved are left behind', async () => {
    fakeBackend(({ method, path }) =>
      method === 'GET' && path === '/api/workflows/file'
        ? { body: { path: 'Wizard', workflow: { ...emptyWorkflow(), title: 'Wizard' }, revision: 1 } }
        : undefined,
    );
    await TestBed.configureTestingModule({ imports: [App], providers: [provideRouter(routes)] }).compileComponents();
    const fixture = TestBed.createComponent(App);
    const file = TestBed.inject(WorkflowFile);
    await file.open('Wizard');
    globalThis.fetch = (() => Promise.reject(new Error('offline'))) as typeof fetch;
    TestBed.inject(WorkflowStore).apply(addStep('tool_app_jpeg', { column: 0, row: 0 }));
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
      await fixture.whenStable();
    };
    const answer = async (label: string) => {
      const button = [...document.querySelectorAll<HTMLButtonElement>('dialog button')].find((b) => b.textContent?.trim() === label);
      if (!button) throw new Error(`no button ${label}`);
      button.click();
      await settle();
    };
    await settle();
    expect(document.querySelector('dialog')).toBeNull();

    const leaving = file.mayLeave();
    await settle();
    const dialog = document.querySelector('dialog');
    expect(dialog?.getAttribute('aria-label')).toBe('This workflow is not saved');
    expect(dialog?.textContent).toContain('The last changes to “Wizard” could not be saved');
    expect(dialog?.querySelector('.why')?.textContent).toBe('The backend is not answering.');
    await answer('Stay');
    expect(await leaving).toBe(false);
    expect(document.querySelector('dialog')).toBeNull();
    expect(file.unsaved()).toBe(true);

    // Escape is to stay too
    const again = file.mayLeave();
    await settle();
    document.querySelector('dialog')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await settle();
    expect(await again).toBe(false);

    const insisting = file.mayLeave();
    await settle();
    await answer('Leave and lose the changes');
    expect(await insisting).toBe(true);
    expect(document.querySelector('dialog')).toBeNull();
    expect(file.path()).toBeUndefined();
  });
});
