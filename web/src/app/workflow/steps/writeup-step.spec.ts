import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import { writeupHtml, type Writeup } from '@fasterism/shared/execution/writeup';
import type { GenerationEvent } from '@fasterism/shared/generation';
import { addStep as addStepOfSpan, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import { Generations } from '../../execution/generations';
import { fakeBackend } from '../../files/fake-backend';
import { EditorPage } from '../editor';
import { at } from '../lookup';
import { WorkflowStore } from '../workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('the write-up step', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;
  let copied: string[];

  const markdown = '**M31 & co**\n\n**Capture:**\n- 18 × 60 s of L (18 min)\n\n**Processing:**\nL:\n1. Calibration <with> master dark';
  const account: Writeup = {
    markdown,
    html: writeupHtml(markdown),
    facts: { channels: [], totalSeconds: 0, nights: [], calibration: { darks: 0, flats: 0, biases: 0, flatDarks: 0 }, steps: [] },
  };

  const settle = async () => {
    // (the write-up is asked of the backend: a few turns until the answer is in)
    for (let i = 0; i < 5; i++) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    }
  };
  const step = () => page.querySelector<HTMLElement>('[data-node="node_1"] app-writeup-step');
  const buttons = () => [...(step()?.querySelectorAll<HTMLButtonElement>('.copy button') ?? [])];
  /** The step has been generated as it is now, and its write-up is kept under `outputs`. */
  const generated = async (outputs: string) => {
    const print = fingerprints(flatten(store.document())).get('node_1') ?? '';
    const event: GenerationEvent = {
      type: 'snapshot',
      now: 2000,
      generations: [
        {
          id: 'a',
          path: ['node_1'],
          label: 'Write-up',
          workflow: 'Test',
          status: 'completed',
          queuedAt: 1000,
          startedAt: 1000,
          finishedAt: 2000,
          error: null,
          steps: [
            {
              id: 'node_1',
              label: 'Write-up',
              tool: 'Write-up',
              fingerprint: print,
              status: 'completed',
              startedAt: 1000,
              finishedAt: 2000,
              message: null,
              outputs,
            },
          ],
        },
      ],
    };
    TestBed.inject(Generations).receive(JSON.stringify(event));
    await settle();
  };

  beforeEach(async () => {
    copied = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: (text: string) => Promise.resolve(void copied.push(text)),
        write: async (items: ClipboardItem[]) => {
          for (const item of items) for (const type of item.types) copied.push(`${type}: ${await (await item.getType(type)).text()}`);
        },
      },
    });
    fakeBackend((request) => (request.path === '/api/outputs/k1/out_writeup' ? { body: account } : undefined));
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    store.apply(addStep('tool_app_writeup', { column: 0, row: 0 }));
    await settle();
  });

  it('has its four settings, and says how to get a write-up while there is none', () => {
    expect(step()?.querySelectorAll('app-field').length).toBe(4);
    expect(step()?.querySelector('.note')?.textContent).toContain('Generate this step');
    expect(step()?.querySelector('.text')).toBeNull();
  });

  it('shows the account it gave once it is generated as it is now, as it will look and as Markdown', async () => {
    await generated('k1');
    const text = step()?.querySelector('.text');
    expect(text?.querySelector('h3')?.textContent).toBe('M31 & co');
    expect([...(text?.querySelectorAll('li') ?? [])].map((item) => item.textContent)).toEqual([
      '18 × 60 s of L (18 min)',
      'Calibration <with> master dark',
    ]);
    expect(step()?.querySelector('pre')?.textContent).toBe(markdown);

    // an edit makes it the write-up of something else: gone, and back when the edit is undone
    store.apply(setParam('node_1', 'telescope', 'A telescope'));
    await settle();
    expect(step()?.querySelector('.text')).toBeNull();
    store.undo();
    await settle();
    expect(step()?.querySelector('.text h3')?.textContent).toBe('M31 & co');
  });

  it('copies the account as rich text with its Markdown beside it, or as Markdown alone', async () => {
    await generated('k1');
    expect(buttons().map((button) => button.textContent.trim())).toEqual(['Copy rich text', 'Copy Markdown']);
    at(buttons(), 1).click();
    await settle();
    expect(copied).toEqual([markdown]);
    expect(step()?.querySelector('[role="status"]')?.textContent).toBe('Markdown copied');

    copied = [];
    at(buttons(), 0).click();
    await settle();
    if (typeof ClipboardItem === 'undefined') expect(copied).toEqual([markdown]);
    else expect(copied).toEqual([`text/html: ${account.html}`, `text/plain: ${markdown}`]);
  });

  it('says so when the write-up is no longer kept', async () => {
    await generated('gone');
    expect(step()?.querySelector('[role="alert"]')?.textContent).toContain('no such route');
    expect(step()?.querySelector('.text')).toBeNull();
  });
});
