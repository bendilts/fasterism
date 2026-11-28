import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { emptyWorkflow } from '@fasterism/shared/workflow/workflow';
import { WorkflowStore } from '../workflow/workflow-store';
import { fakeBackend } from './fake-backend';
import { WorkflowFile } from './workflow-file';
import { WorkflowTitle } from './workflow-title';

describe('WorkflowTitle', () => {
  let fixture: ComponentFixture<WorkflowTitle>;
  let host: HTMLElement;

  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const one = <E extends Element = HTMLElement>(selector: string): E => {
    const element = host.querySelector<E>(selector);
    if (!element) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  /** Types into the box and leaves it, as a user would. */
  const enter = async (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('change'));
    await settle();
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [WorkflowTitle] }).compileComponents();
    fixture = TestBed.createComponent(WorkflowTitle);
    host = fixture.nativeElement as HTMLElement;
    await settle();
  });

  it("has the workflow's title, which is the name of its file: changing it renames the file", async () => {
    const store = TestBed.inject(WorkflowStore);
    const title = one<HTMLInputElement>('.workflow-title');
    // no workflow of the library is open: there is no file to rename, and nothing to say of its saving
    expect(title.disabled).toBe(true);
    expect(host.querySelector('.status')).toBeNull();

    const opened = { ...emptyWorkflow(), title: 'Wizard' };
    const requests = fakeBackend(({ method, path }) => {
      if (method === 'GET' && path === '/api/workflows/file') return { body: { path: 'Nebulae/Wizard', workflow: opened, revision: 1 } };
      if (method === 'POST' && path === '/api/workflows/move')
        return {
          body: {
            directory: '/w',
            root: { name: '', path: '', folders: [], workflows: [] },
            trash: { name: 'Trash', path: 'Trash', folders: [], workflows: [] },
          },
        };
      if (method === 'PUT' && path === '/api/workflows/file') return { body: { saves: [], revision: 1 } };
      return undefined;
    });
    const file = TestBed.inject(WorkflowFile);
    await file.open('Nebulae/Wizard');
    await settle();
    expect(title.disabled).toBe(false);
    expect(title.value).toBe('Wizard');
    expect(one('.status').textContent).toContain('Saved');
    // the box is as wide as the title, by the sizer that holds the same text
    expect(one('.sizer').dataset['text']).toBe('Wizard');

    await enter(title, '  Wizard Nebula SHO ');
    await file.settled();
    await settle();
    expect(requests.find((request) => request.path === '/api/workflows/move')?.body).toEqual({
      kind: 'workflow',
      from: 'Nebulae/Wizard',
      to: 'Nebulae/Wizard Nebula SHO',
    });
    expect(store.workflow().title).toBe('Wizard Nebula SHO');
    expect(title.value).toBe('Wizard Nebula SHO');
    expect(one('.sizer').dataset['text']).toBe('Wizard Nebula SHO');
    // the file was renamed: that is not an edit, and there is nothing to undo
    expect(store.undoLabel()).toBeUndefined();

    // a name that cannot be a file name is not taken, and it says why beside the box
    await enter(title, 'a/b');
    await file.settled();
    await settle();
    expect(title.value).toBe('Wizard Nebula SHO');
    expect(one('.status.error').textContent).toContain('cannot contain');
    await file.close();
  });
});
