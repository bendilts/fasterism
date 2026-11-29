import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import type { AutoCropResults } from '@fasterism/shared/execution/results';
import type { GenerationEvent, GenerationStep } from '@fasterism/shared/generation';
import { addStep as addStepOfSpan, connect, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import { Generations } from '../../../execution/generations';
import { fakeBackend } from '../../../files/fake-backend';
import { EditorPage } from '../../editor';
import { WorkflowStore } from '../../workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

const KEPT: AutoCropResults = { kind: 'autocrop', width: 6000, height: 4000, left: 120, top: 80, right: 5880, bottom: 3900 };

describe('the Auto crop step', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;

  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    }
  };
  const step = () => page.querySelector<HTMLElement>('[data-node="node_2"] app-autocrop-step');
  const preview = () => step()?.querySelector<HTMLElement>('.preview');
  /** The step is touched: its preview opens. */
  const touch = async () => {
    step()
      ?.querySelector('app-generic-step')
      ?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
  };
  /** Pick one frame (node_1) has been generated as it is now and gave an image; and the Auto crop step too, if `results`. */
  const generated = async (results?: AutoCropResults) => {
    const prints = fingerprints(flatten(store.document()));
    const done = (id: string, label: string, more: Partial<GenerationStep>): GenerationStep => ({
      id,
      label,
      tool: label,
      fingerprint: prints.get(id) ?? '',
      status: 'completed',
      startedAt: 1000,
      finishedAt: 2000,
      message: null,
      ...more,
    });
    const event: GenerationEvent = {
      type: 'snapshot',
      now: 2000,
      generations: [
        {
          id: 'g',
          path: ['node_2'],
          label: 'Auto crop',
          workflow: 'Test',
          status: 'completed',
          queuedAt: 1000,
          startedAt: 1000,
          finishedAt: 2000,
          error: null,
          steps: [
            done('node_1', 'Pick one frame', { images: { out_image: 'abc' } }),
            ...(results ? [done('node_2', 'Auto crop', { images: { out_image: 'def' }, results })] : []),
          ],
        },
      ],
    };
    TestBed.inject(Generations).receive(JSON.stringify(event));
    await settle();
  };

  beforeEach(async () => {
    fakeBackend(() => undefined);
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    store.apply(addStep('tool_app_pick', { column: 0, row: 0 }));
    store.apply(addStep('tool_app_autocrop', { column: 1, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_image' }));
    await settle();
  });

  it('keeps the generic settings, and says before a run that the rectangle comes with one', async () => {
    const labels = [...(step()?.querySelectorAll('app-field .name') ?? [])].map((name) => name.textContent.trim());
    expect(labels).toEqual(['Only what every sub covers', 'Minimum coverage', 'Extra margin (px)', 'Empty at or below']);
    expect(preview()).toBeNull();
    await touch();
    expect(preview()?.textContent).toContain('Generate the step to see here the part of the image it keeps');
    expect(step()?.querySelector('app-crop-preview')).toBeNull();
  });

  it('draws the rectangle the last run kept on the picture of the image arriving, only shown, and says it in words', async () => {
    await generated(KEPT);
    expect([...(step()?.querySelectorAll('app-step-results p') ?? [])].map((line) => line.textContent.trim())).toEqual([
      'Kept 5760 × 3820 px of 6000 × 4000, from 120, 80: trimmed 120 left, 80 top, 120 right, 100 bottom.',
    ]);
    await touch();
    const picture = preview()?.querySelector<HTMLImageElement>('app-crop-preview img');
    expect(picture?.getAttribute('src')).toBe('/api/pictures/abc');
    const kept = preview()?.querySelector<HTMLElement>('app-crop-preview .kept');
    expect(kept?.style.left).toBe('2%');
    expect(kept?.style.top).toBe('2%');
    expect(kept?.style.width).toBe('96%');
    expect(kept?.style.height).toBe('95.5%');
    // what was cut away is darker, as on the crop step
    expect(preview()?.querySelector('app-crop-preview .shade')).not.toBeNull();
    // nothing to take hold of: no grips, no focus, no instructions, and a drag changes nothing
    expect(preview()?.querySelectorAll('app-crop-preview .grip').length).toBe(0);
    expect(kept?.getAttribute('tabindex')).toBeNull();
    expect(kept?.getAttribute('aria-label')).toBe('The part the last run kept');
    expect(preview()?.textContent).not.toContain('Drag a side');
    const stage = preview()?.querySelector<HTMLElement>('app-crop-preview .stage');
    expect(stage?.classList).toContain('fixed');
    const before = store.document();
    stage?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 1, clientY: 1 }));
    stage?.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, button: 0, clientX: 50, clientY: 50 }));
    stage?.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0, clientX: 50, clientY: 50 }));
    await settle();
    expect(store.document()).toBe(before);
    expect(stage?.classList).not.toContain('dragging');
  });

  it('shows nothing of a run once the step is no longer what was run', async () => {
    await generated(KEPT);
    await touch();
    expect(preview()?.querySelector('app-crop-preview')).not.toBeNull();
    store.apply(setParam('node_2', 'margin', 16));
    await settle();
    expect(step()?.querySelector('app-step-results')).toBeNull();
    expect(preview()?.querySelector('app-crop-preview')).toBeNull();
    expect(preview()?.textContent).toContain('Generate the step');
  });
});
