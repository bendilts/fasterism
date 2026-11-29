import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { defaultSettings } from '@fasterism/shared/settings';
import { addStep } from '@fasterism/shared/workflow/edit';
import type { FrameScan } from '@fasterism/shared/workflow/starter';
import { emptyWorkflow } from '@fasterism/shared/workflow/workflow';
import { fakeBackend } from '../files/fake-backend';
import { WorkflowFile } from '../files/workflow-file';
import { EditorPage } from '../workflow/editor';
import { WorkflowStore } from '../workflow/workflow-store';

const SCAN: FrameScan = {
  folder: 'night',
  files: 10,
  read: 10,
  colourLights: 0,
  lights: [{ filter: 'H', frames: 10, exposures: [{ seconds: 120, frames: 10 }], unmatchedDarks: [] }],
  flats: [],
  library: { darks: 'calibration/darks', darkFrames: 0, biases: 'calibration/biases', biasFrames: 0 },
  pointing: null,
  date: null,
  angle: null,
  warnings: [],
  tools: { starnet: true, rcAstro: true },
};

describe('the editor and Start from your frames', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;

  const settle = async () => {
    for (let count = 0; count < 5; count++) {
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    }
  };
  const dialog = () => document.querySelector('dialog');
  const button = (within: ParentNode, label: string) => {
    const found = [...within.querySelectorAll('button')].find((one) => one.textContent?.trim().startsWith(label));
    if (!found) throw new Error(`no button labelled ${label}`);
    return found;
  };

  beforeEach(async () => {
    const built = { ...addStep('tool_app_files', { column: 0, row: 0 })(emptyWorkflow()).workflow, title: 'from the server' };
    fakeBackend(({ method, path }) => {
      if (path === '/api/settings') return { body: defaultSettings() };
      if (method === 'GET' && path === '/api/workflows/file')
        return { body: { path: 'New', workflow: { ...emptyWorkflow(), title: 'New' }, revision: 1 } };
      if (method === 'PUT' && path === '/api/workflows/file') return { body: { saves: [], revision: 2 } };
      if (path === '/api/starter/folders') return { body: { folders: [{ folder: 'night', files: 10, written: '2026-01-16T06:00:00Z' }] } };
      if (path === '/api/starter/scan') return { body: SCAN };
      if (path === '/api/starter/build') return { body: { workflow: built } };
      return undefined;
    });
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    fixture.componentRef.setInput('path', 'New');
    await settle();
  });
  afterEach(async () => {
    fixture.destroy();
    await TestBed.inject(WorkflowFile).close();
    store.load(emptyWorkflow());
  });

  it('offers it at once on a workflow that opens empty, once, and puts what it builds on the canvas as one edit', async () => {
    expect(dialog()?.textContent).toContain('Start from your frames');
    button(dialog() ?? document, 'Start with a blank canvas').click();
    await settle();
    expect(dialog()).toBeNull();
    // the offer stays on the empty canvas
    button(page, 'Start from your frames').click();
    await settle();
    button(dialog() ?? document, 'night').click();
    await settle();
    button(dialog() ?? document, 'Build the workflow').click();
    await settle();
    expect(dialog()).toBeNull();
    expect(Object.values(store.document().graph.nodes).map((node) => node.tool)).toEqual(['tool_app_files']);
    expect(store.document().title).toBe('New');
    expect(store.undoLabel()).toBe('Start from your frames');
    expect(page.querySelector('.start-from-frames')).toBeNull();
    // undone, the canvas is empty again and offers it again, without opening it by itself
    store.undo();
    await settle();
    expect(page.querySelector('.start-from-frames')).not.toBeNull();
    expect(dialog()).toBeNull();
  });
});
