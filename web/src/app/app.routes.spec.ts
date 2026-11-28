import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { addStep as addStepOfSpan, type NewStep } from '@fasterism/shared/workflow/edit';
import { emptyWorkflow, type Workflow } from '@fasterism/shared/workflow/workflow';
import { savedBeforeLeaving, savedBeforeOpening } from './app.routes';
import { fakeBackend } from './files/fake-backend';
import { WorkflowFile } from './files/workflow-file';
import { WorkflowStore } from './workflow/workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

@Component({ template: '' })
class Page {}

describe('the guards of the editor route', () => {
  let router: Router;
  let file: WorkflowFile;
  let store: WorkflowStore;
  let saved: Workflow[];
  /** The backend does not answer a save. */
  let failing: boolean;

  /** Lets what was asked of the router and the file get as far as it can without an answer from the user. */
  const turn = async () => {
    for (let count = 0; count < 5; count++) {
      await new Promise((resolve) => setTimeout(resolve));
      TestBed.tick();
    }
  };
  const edit = () => store.apply(addStep('tool_app_jpeg', { column: 0, row: 0 }));

  beforeEach(async () => {
    saved = [];
    failing = false;
    fakeBackend(({ method, path, query, body }) => {
      if (path !== '/api/workflows/file') return undefined;
      if (method === 'GET') return { body: { path: query.get('path'), workflow: emptyWorkflow(), revision: 1 + saved.length } };
      saved.push((body as { workflow: Workflow }).workflow);
      return { body: { saves: [], revision: 1 + saved.length } };
    });
    const backend = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      failing && init?.method === 'PUT' ? Promise.reject(new Error('offline')) : backend(input, init)) as typeof fetch;
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: '', pathMatch: 'full', component: Page },
          {
            path: 'workflow',
            component: Page,
            canActivate: [savedBeforeOpening],
            canDeactivate: [savedBeforeLeaving],
            runGuardsAndResolvers: 'paramsOrQueryParamsChange',
          },
        ]),
      ],
    });
    router = TestBed.inject(Router);
    file = TestBed.inject(WorkflowFile);
    store = TestBed.inject(WorkflowStore);
    await router.navigateByUrl('/workflow?path=A');
    await file.open('A'); // as the editor does, once it is there
  });

  it('let the editor be left once what was changed is saved, without asking', async () => {
    edit();
    expect(await router.navigateByUrl('/')).toBe(true);
    expect(saved.length).toBe(1);
    expect(file.unsavedQuestion()).toBeUndefined();
    expect(router.url).toBe('/');
  });

  it('ask before the editor is left with a save that fails: staying stays, leaving leaves', async () => {
    failing = true;
    edit();
    const leaving = router.navigateByUrl('/');
    await turn();
    expect(file.unsavedQuestion()).toBe('The backend is not answering.');
    expect(router.url).toBe('/workflow?path=A');
    file.stay();
    expect(await leaving).toBe(false);
    expect(router.url).toBe('/workflow?path=A');
    expect(file.unsaved()).toBe(true);

    const insisting = router.navigateByUrl('/');
    await turn();
    file.abandon();
    expect(await insisting).toBe(true);
    expect(router.url).toBe('/');
    expect(file.path()).toBeUndefined();
  });

  it('ask the same before the editor is given another workflow, which leaves no route', async () => {
    failing = true;
    edit();
    const opening = router.navigateByUrl('/workflow?path=B');
    await turn();
    expect(file.unsavedQuestion()).toBeDefined();
    file.stay();
    expect(await opening).toBe(false);
    expect(router.url).toBe('/workflow?path=A');
    expect(file.path()).toBe('A');

    // the save goes through while the question stands: that answers it
    const again = router.navigateByUrl('/workflow?path=B');
    await turn();
    expect(file.unsavedQuestion()).toBeDefined();
    failing = false;
    await file.retry();
    expect(await again).toBe(true);
    expect(router.url).toBe('/workflow?path=B');
    expect(saved.length).toBe(1);
  });
});
