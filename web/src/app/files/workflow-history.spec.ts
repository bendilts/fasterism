import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { SaveInfo } from '@fasterism/shared/workflow/library';
import { emptyWorkflow } from '@fasterism/shared/workflow/workflow';
import { fakeBackend, type FakeRequest } from './fake-backend';
import { WorkflowFile } from './workflow-file';
import { WorkflowHistory } from './workflow-history';

const MINUTE = 60_000;
/** Noon today, so that every save is of today whenever the test runs. */
const NOON = new Date().setHours(12, 0, 0, 0);

describe('WorkflowHistory', () => {
  let fixture: ComponentFixture<WorkflowHistory>;
  let panel: HTMLElement;
  let file: WorkflowFile;
  let requests: FakeRequest[];
  // three saves in one sitting, a pause, then twenty-two in a row: 20 and 2
  const saves: SaveInfo[] = [
    { version: 0, time: NOON - 60 * MINUTE, label: 'Create' },
    { version: 1, time: NOON - 59 * MINUTE, label: 'Add Files' },
    { version: 2, time: NOON - 58 * MINUTE, label: 'Add Files' },
    ...Array.from({ length: 22 }, (_, index) => ({
      version: 3 + index,
      time: NOON - 30 * MINUTE + index * 1000,
      label: `Change ${index}`,
    })),
  ];

  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    await file.settled();
    fixture.detectChanges();
  };
  const text = (selector: string) =>
    [...panel.querySelectorAll(selector)].map((element) => element.textContent?.replace(/\s+/g, ' ').trim());
  const entries = () => [...panel.querySelectorAll<HTMLButtonElement>('.group .entry')];

  beforeEach(async () => {
    requests = fakeBackend(({ path }) => {
      if (path === '/api/workflows/file') return { body: { path: 'W', workflow: emptyWorkflow(), revision: saves.length } };
      if (path === '/api/workflows/history') return { body: { saves } };
      if (path === '/api/workflows/version') return { body: { path: 'W', workflow: emptyWorkflow() } };
      return undefined;
    });
    file = TestBed.inject(WorkflowFile);
    await file.open('W');
    file.openHistory();
    fixture = TestBed.createComponent(WorkflowHistory);
    panel = fixture.nativeElement as HTMLElement;
    await settle();
  });

  it('groups the saves by sitting and by twenty, newest on top, under the current version', () => {
    expect(text('.current .when')).toEqual(['Current version']);
    expect(panel.querySelector('.current')?.classList).toContain('selected');
    expect(text('.group .count')).toEqual(['2 saves', '20 saves', '3 saves']);
    expect(text('.group .entry .labels')[2]).toBe('Create, Add Files');
    expect(text('h3')).toEqual(['Today']);
    // closed until asked
    expect(panel.querySelector('.save')).toBeNull();
  });

  it('opens an entry to show each save in it, and puts the one clicked on the canvas', async () => {
    panel.querySelectorAll<HTMLButtonElement>('.expand')[2]?.click();
    await settle();
    expect(text('.save .labels')).toEqual(['Add Files', 'Add Files', 'Create']);
    panel.querySelectorAll<HTMLButtonElement>('.save')[2]?.click();
    await settle();
    expect(requests.at(-1)?.url).toBe('/api/workflows/version?path=W&version=0');
    expect(file.viewing()?.version).toBe(0);
    expect(panel.querySelectorAll('.save')[2]?.classList).toContain('selected');
    expect(panel.querySelectorAll('.group')[2]?.classList).toContain('selected');
    expect(panel.querySelector('.current')?.classList).not.toContain('selected');
  });

  it('a click on an entry shows the workflow as that sitting left it; the current version brings the workflow back', async () => {
    entries()[1]?.click();
    await settle();
    expect(file.viewing()?.version).toBe(22);
    panel.querySelector<HTMLButtonElement>('.current')?.click();
    await settle();
    expect(file.viewing()).toBeUndefined();
    panel.querySelector<HTMLButtonElement>('.close')?.click();
    expect(file.historyOpen()).toBe(false);
  });
});

describe('WorkflowHistory, of saves by other hands than the user', () => {
  it('keeps the saves of the user and of each assistant in entries of their own, and marks those of an assistant with who it was', async () => {
    const claude = { kind: 'assistant', agent: 'claude' } as const;
    // all within a minute: only who made them tells them apart
    const saves: SaveInfo[] = [
      { version: 0, time: NOON, label: 'Create' },
      { version: 1, time: NOON + 1000, label: 'Add Files' },
      { version: 2, time: NOON + 2000, label: 'Add noise reduction', source: claude },
      { version: 3, time: NOON + 3000, label: 'Connect it', source: claude },
      { version: 4, time: NOON + 4000, label: 'Change Quality' },
      { version: 5, time: NOON + 5000, label: 'Clean up layout', source: { kind: 'assistant', agent: undefined } },
      { version: 6, time: NOON + 6000, label: 'Add Stretch', source: { kind: 'assistant', agent: 'gemini' } },
    ];
    fakeBackend(({ path }) => {
      if (path === '/api/workflows/file') return { body: { path: 'W', workflow: emptyWorkflow(), revision: saves.length } };
      if (path === '/api/workflows/history') return { body: { saves } };
      return undefined;
    });
    const file = TestBed.inject(WorkflowFile);
    await file.open('W');
    file.openHistory();
    const fixture = TestBed.createComponent(WorkflowHistory);
    const panel = fixture.nativeElement as HTMLElement;
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve));
      await file.settled();
      fixture.detectChanges();
    };
    await settle();

    const entries = [...panel.querySelectorAll('.group .entry')];
    expect(entries.map((entry) => entry.querySelector('.labels')?.textContent?.trim())).toEqual([
      'Add Stretch',
      'Clean up layout',
      'Change Quality',
      'Add noise reduction, Connect it',
      'Create, Add Files',
    ]);
    const mark = (element: Element | null | undefined) => element?.getAttribute('aria-label') ?? element?.getAttribute('alt') ?? null;
    expect(entries.map((entry) => mark(entry.querySelector('.source')))).toEqual([
      'Made by Gemini',
      'Made by an AI assistant',
      null,
      'Made by Claude',
      null,
    ]);
    // the generic icon where it is not known which assistant (or there is no logo of it), the assistant's own where there is
    expect(entries[0]?.querySelector<HTMLElement>('.source.tinted')?.style.maskImage).toContain('agents/gemini.svg');
    expect(entries[1]?.querySelector('.source')?.getAttribute('data-icon')).toBe('star_shine');
    expect(entries[3]?.querySelector('img.source')?.getAttribute('src')).toBe('agents/claude.svg');

    panel.querySelectorAll<HTMLButtonElement>('.expand')[0]?.click();
    await settle();
    expect([...panel.querySelectorAll('.save .source')].map((mark) => mark.getAttribute('title'))).toEqual([
      'Made by Claude',
      'Made by Claude',
    ]);
  });
});
