import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { COMPOSITE, CURVES, DISPLAY_IMAGE, FILES, OUTPUT, PICK, STACK } from '@fasterism/shared/tool/custom';
import { UNSHARP } from '@fasterism/shared/tool/siril';
import { addStep as addStepOfSpan, connect, type NewStep } from '@fasterism/shared/workflow/edit';
import { fakeBackend, type FakeRequest } from '../files/fake-backend';
import { EditorPage } from './editor';
import { opensInSiril } from './open-in-siril';
import { Selection } from './selection';
import { WorkflowStore } from './workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('Open in Siril', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;
  let requests: FakeRequest[];
  let answer: { status?: number; body: unknown };

  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  /** The request to the backend has come back and is on screen. */
  const answered = async () => {
    fixture.detectChanges();
    for (let turn = 0; turn < 20 && (note('node_2')?.textContent ?? 'opening Siril').includes('opening Siril'); turn++) {
      await new Promise((resolve) => setTimeout(resolve));
      await settle();
    }
  };
  const node = (id: string) => page.querySelector<HTMLElement>(`app-node[data-node="${id}"]`)!;
  const open = (id: string) => node(id).querySelector<HTMLButtonElement>('.siril .open');
  const note = (id: string) => node(id).querySelector('.siril .note');

  beforeEach(async () => {
    answer = { body: { process: 'Unsharp mask', images: ['Image'] } };
    requests = fakeBackend((request) => (request.path === '/api/steps/edit' ? answer : undefined));
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    store.apply(addStep(FILES.id, { column: 0, row: 0 }));
    store.apply(addStep(UNSHARP.id, { column: 1, row: 0 }));
    store.apply(addStep(CURVES.id, { column: 2, row: 0 }));
    store.apply(addStep(PICK.id, { column: 0, row: 1 }));
    // (one frame of the Files step arrives at the unsharp mask; nothing arrives at the curves yet)
    store.apply(connect({ node: 'node_1', port: 'out_files' }, { node: 'node_4', port: 'in_files' }));
    store.apply(connect({ node: 'node_4', port: 'out_image' }, { node: 'node_2', port: 'in_image' }));
    await settle();
  });

  it('is offered on every step that is given an image, a Siril command or not', () => {
    expect(open('node_1')).toBeNull();
    expect(open('node_4')).toBeNull(); // (a set of frames arrives at Pick one frame, not an image)
    expect(open('node_2')?.textContent?.trim()).toBe('Open in Siril');
    expect(open('node_3')?.textContent?.trim()).toBe('Open in Siril');
    expect(note('node_2')).toBeNull();

    expect(opensInSiril(UNSHARP)).toBe(true);
    expect(opensInSiril(CURVES)).toBe(true);
    // nothing arrives at a step with no input, and a set of frames is no one image
    expect(opensInSiril(FILES)).toBe(false);
    expect(opensInSiril(STACK)).toBe(false);
    // a composite's steps inside have it, and what only passes an image on has not
    expect(opensInSiril(COMPOSITE)).toBe(false);
    expect(opensInSiril(OUTPUT)).toBe(false);
    expect(opensInSiril(DISPLAY_IMAGE)).toBe(false);
    expect(opensInSiril(undefined)).toBe(false);
  });

  it('cannot be pressed, and says why, until a line brings the step an image', async () => {
    expect(open('node_2')?.disabled).toBe(false);
    expect(open('node_2')?.title).toContain('Show the image that arrives at this step in Siril');
    expect(open('node_3')?.disabled).toBe(true);
    expect(open('node_3')?.title).toBe('Connect an image to this step first: nothing arrives yet that Siril could show');
    // a mask is an image for one file too: what arrives there can be shown
    store.apply(connect({ node: 'node_4', port: 'out_image' }, { node: 'node_3', port: 'in_mask' }));
    await settle();
    expect(open('node_3')?.disabled).toBe(false);
  });

  it('asks the server to show the image arriving at the step, and says that nothing comes back', async () => {
    open('node_2')!.click();
    fixture.detectChanges();
    expect(note('node_2')?.textContent).toContain('opening Siril');
    expect(open('node_2')!.disabled).toBe(true);
    await answered();
    const sent = requests.filter((request) => request.path === '/api/steps/edit');
    expect(sent.length).toBe(1);
    expect(sent[0]?.body).toEqual({ workflow: store.document(), target: ['node_2'] });
    expect(note('node_2')?.textContent).toContain('Siril shows the image this step is given on “Image”.');
    expect(note('node_2')?.textContent).toContain('Nothing comes back from Siril');
    expect(note('node_2')?.getAttribute('role')).toBe('status');
    expect(open('node_2')!.disabled).toBe(false);
    // the step is not selected for it: there is nothing to paste onto it afterwards
    expect([...TestBed.inject(Selection).nodes()]).toEqual([]);
    expect(note('node_3')).toBeNull();
  });

  it('says why when the image could not be shown', async () => {
    answer = { status: 400, body: { error: 'No single image arrives at this step to open in Siril' } };
    open('node_2')!.click();
    await answered();
    expect(note('node_2')?.textContent?.trim()).toBe('No single image arrives at this step to open in Siril');
    expect(note('node_2')?.classList.contains('failed')).toBe(true);
    expect(note('node_2')?.getAttribute('role')).toBe('alert');
    expect(open('node_2')!.disabled).toBe(false);
  });

  it('leaves a paste that is not of steps alone', async () => {
    const before = store.document();
    TestBed.inject(Selection).set(['node_2'], []);
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: { getData: () => 'stretch 0.2' } });
    document.body.dispatchEvent(event);
    await settle();
    expect(event.defaultPrevented).toBe(false);
    expect(store.document()).toEqual(before);
  });
});
