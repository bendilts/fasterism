import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { addStep as addStepOfSpan, type NewStep } from '@fasterism/shared/workflow/edit';
import { fakeBackend } from '../../files/fake-backend';
import { EditorPage } from '../editor';
import { at } from '../lookup';
import { WorkflowStore } from '../workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('the rotation step', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;

  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const buttons = () => [...page.querySelectorAll<HTMLButtonElement>('[data-node="node_1"] app-rotation-step .presets button')];
  const angle = (): unknown => {
    const params: Record<string, unknown> = { ...store.workflow().graph.nodes['node_1']?.params };
    return params['angle'];
  };
  const pressed = () => buttons().map((button) => button.getAttribute('aria-pressed'));

  beforeEach(async () => {
    fakeBackend(() => undefined);
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    store.apply(addStep('tool_siril_rotate', { column: 0, row: 0 }));
    await settle();
  });

  it('sets the angle of a quarter turn with a button, above the settings, each as one edit', async () => {
    expect(buttons().map((button) => button.textContent.trim())).toEqual(['90°', '180°', '270°']);
    expect(pressed()).toEqual(['false', 'false', 'false']);
    // the settings themselves follow
    const body = page.querySelector('[data-node="node_1"] app-rotation-step');
    expect(body?.querySelector('.presets')?.nextElementSibling?.tagName).toBe('APP-GENERIC-STEP');

    const turns = [-Math.PI / 2, Math.PI, Math.PI / 2];
    for (const [index, turn] of turns.entries()) {
      at(buttons(), index).click();
      await settle();
      expect(angle()).toBe(turn);
      expect(pressed()).toEqual(turns.map((_, other) => String(other === index)));
      expect(store.undoLabel()).toBe('Change Angle (radians, counter-clockwise)');
    }
    store.undo();
    await settle();
    expect(angle()).toBe(Math.PI);
  });
});
