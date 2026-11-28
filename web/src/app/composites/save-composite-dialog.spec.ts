import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { addStep as addStepOfSpan, renameStep, type NewStep } from '@fasterism/shared/workflow/edit';
import { fakeBackend, type FakeRequest } from '../files/fake-backend';
import { Selection } from '../workflow/selection';
import { WorkflowStore } from '../workflow/workflow-store';
import { CompositeSaver } from './composite-saver';
import { SaveCompositeDialog } from './save-composite-dialog';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('SaveCompositeDialog', () => {
  let fixture: ComponentFixture<SaveCompositeDialog>;
  let requests: FakeRequest[];
  const library = (names: string[]) => ({
    directory: '/home/me/astro/Composites',
    root: { name: '', path: '', folders: [], composites: names.map((name) => ({ name, path: name, modified: 0 })) },
    trash: { name: 'Trash', path: 'Trash', folders: [], composites: [] },
  });
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
      await fixture.whenStable();
    }
  };
  const dialog = () => document.querySelector<HTMLElement>('app-modal .dialog');
  const saves = () => requests.filter((r) => r.path === '/api/composites/save').map((r) => r.body);

  beforeEach(async () => {
    requests = fakeBackend(({ path, body }) =>
      path === '/api/composites'
        ? { body: library(['Finish']) }
        : path === '/api/composites/save'
          ? (body as { replace: boolean }).replace
            ? { body: library(['Finish']) }
            : { status: 409, body: { error: 'taken' } }
          : undefined,
    );
    await TestBed.configureTestingModule({ imports: [SaveCompositeDialog] }).compileComponents();
    const store = TestBed.inject(WorkflowStore);
    store.apply(addStep('tool_app_composite', { column: 0, row: 0 }));
    store.apply(renameStep('node_1', 'Finish'));
    TestBed.inject(Selection).set(['node_1'], []);
    fixture = TestBed.createComponent(SaveCompositeDialog);
    await settle();
  });

  it('asks whether to replace a composite of the same name, replaces it on Replace, and then says it is saved', async () => {
    expect(dialog()).toBeNull();
    void TestBed.inject(CompositeSaver).save();
    await settle();
    expect(dialog()?.querySelector('h2')?.textContent).toBe('Replace “Finish”?');
    const replace = dialog()?.querySelector<HTMLButtonElement>('button.primary');
    expect(replace?.textContent?.trim()).toBe('Replace');
    replace?.click();
    await settle();
    expect(saves()).toMatchObject([{ path: 'Finish', replace: true }]);
    expect(dialog()?.querySelector('h2')?.textContent).toBe('Saved “Finish”');
    dialog()?.querySelector<HTMLButtonElement>('button')?.click();
    await settle();
    expect(dialog()).toBeNull();
  });
});
