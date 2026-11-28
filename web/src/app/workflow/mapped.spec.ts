import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { addStep as addStepOfSpan, connect, removeItems, type NewStep } from '@fasterism/shared/workflow/edit';
import { StepStatuses } from '../execution/step-statuses';
import { Canvas } from './canvas';
import { EditorPage } from './editor';
import { Linking } from './linking';
import { portKey } from './routing/route';
import { WorkflowStore } from './workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

/** A step given a set on its mappable image: run over it, every output of it a set (shared/src/workflow/kinds.ts). */
describe('a step run over a set', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;
  let canvas: Canvas;
  let linking: Linking;
  let statuses: StepStatuses;

  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
  };
  const port = (node: string, id: string) => page.querySelector<HTMLElement>(`app-node[data-node="${node}"] li[data-port="${id}"]`);
  const kinds = (node: 'node_3' | 'node_4') => {
    const ports = canvas.ports().get(node);
    return [...(ports?.inputs ?? []), ...(ports?.outputs ?? [])].map((each) => `${each.id}: ${each.kind}`);
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    canvas = TestBed.inject(Canvas);
    linking = TestBed.inject(Linking);
    statuses = TestBed.inject(StepStatuses);
    // Files → Pick one frame → Stretch → Auto crop (whose image is not mappable), and a Stretch on its own
    store.apply(addStep('tool_app_files', { column: 0, row: 0 }));
    store.apply(addStep('tool_app_pick', { column: 1, row: 0 }));
    store.apply(addStep('tool_siril_mtf', { column: 2, row: 0 }));
    store.apply(addStep('tool_app_autocrop', { column: 3, row: 0 }));
    store.apply(addStep('tool_siril_mtf', { column: 2, row: 1 }));
    store.apply(connect({ node: 'node_1', port: 'out_files' }, { node: 'node_2', port: 'in_files' }));
    store.apply(connect({ node: 'node_2', port: 'out_image' }, { node: 'node_3', port: 'in_image' }));
    store.apply(connect({ node: 'node_3', port: 'out_image' }, { node: 'node_4', port: 'in_image' }));
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    await settle();
  });

  it('takes a set on a mappable input, and no set on one that is not', () => {
    const from = linking.targets({ side: 'output', ref: { node: 'node_1', port: 'out_files' } });
    expect(from.get(portKey('node_5', 'in_image'))?.issue).toBeUndefined();
    expect(from.get(portKey('node_4', 'in_image'))?.issue?.kind).toBe('kind');
    expect(from.get(portKey('node_5', 'in_mask'))?.issue).toEqual({
      kind: 'kind',
      message: '"Mask" takes a single file, and "Files" is a set of files',
    });
    // until one arrives, the input says it may take one, and the step is run once
    expect(port('node_3', 'in_image')?.classList).toContain('mappable');
    expect(port('node_3', 'in_image')?.classList).not.toContain('fileset');
    expect(port('node_3', 'in_image')?.title).toBe('One file, or several lines or a set of files to run the step on each of');
    expect(kinds('node_3')).toEqual(['in_image: file', 'in_stars: file', 'in_mask: file', 'out_image: file', 'out_stars: file']);
    expect(canvas.mapped().size).toBe(0);
  });

  it('takes more lines on a mappable input that has one: a set beside the file, and the step is run over all of it', async () => {
    // the Histogram transformation's image has the one frame Pick gave: the set may end there too, but not on Auto crop's image, which has its line
    const from = linking.targets({ side: 'output', ref: { node: 'node_1', port: 'out_files' } });
    expect(from.get(portKey('node_3', 'in_image'))?.issue).toBeUndefined();
    const single = linking.targets({ side: 'output', ref: { node: 'node_2', port: 'out_image' } });
    expect(single.get(portKey('node_3', 'in_image'))?.issue?.kind).toBe('duplicate');
    expect(single.get(portKey('node_4', 'in_image'))?.issue?.kind).toBe('taken');

    store.apply(connect({ node: 'node_1', port: 'out_files' }, { node: 'node_3', port: 'in_image' }));
    await settle();
    expect(Object.values(store.workflow().graph.edges).filter((edge) => edge.to.node === 'node_3').length).toBe(2);
    expect(kinds('node_3')).toEqual(['in_image: fileset', 'in_stars: file', 'in_mask: file', 'out_image: fileset', 'out_stars: fileset']);
    expect([...canvas.mapped()]).toEqual(['node_3']);
    expect(port('node_3', 'in_image')?.classList).toContain('fileset');
  });

  it('shows its input and its outputs as sets, and the line from it to a single-file input as a mistake', async () => {
    // the set itself on the Histogram transformation's image, where the one frame Pick gave was
    expect(store.workflow().graph.edges['edge_2']?.to.node).toBe('node_3');
    store.apply(removeItems({ nodes: [], edges: ['edge_2'] }));
    store.apply(connect({ node: 'node_1', port: 'out_files' }, { node: 'node_3', port: 'in_image' }));
    await settle();

    expect(kinds('node_3')).toEqual(['in_image: fileset', 'in_stars: file', 'in_mask: file', 'out_image: fileset', 'out_stars: fileset']);
    expect([...canvas.mapped()]).toEqual(['node_3']);
    expect(port('node_3', 'in_image')?.classList).toContain('fileset');
    expect(port('node_3', 'in_image')?.title).toBe('Set of files: the step is run on each');
    expect(port('node_3', 'out_image')?.classList).toContain('fileset');
    expect(port('node_3', 'out_image')?.title).toBe('Set of files: one for each file the step is run on');
    // what is after it is the same as it was
    expect(kinds('node_4')).toEqual(['in_image: file', 'in_others: fileset', 'out_image: file']);

    // the line on to Auto crop stays, a mistake said on it, and the step cannot be generated
    expect(store.workflow().graph.edges['edge_3']?.to.node).toBe('node_4');
    const drawn = page.querySelector('path[data-edge="edge_3"]');
    expect(canvas.misfits().get('edge_3')).toContain(
      '“Image” takes a single file, and “Image” of “Histogram transformation” gives a set of files',
    );
    expect(drawn?.classList).toContain('mistake');
    expect(statuses.of(['node_4'])).toEqual({
      status: 'error',
      label: expect.stringContaining('Cannot be generated: “Image” takes a single file'),
    });
    // and no new line from it may end on a single-file input
    const from = linking.targets({ side: 'output', ref: { node: 'node_3', port: 'out_image' } });
    expect(from.get(portKey('node_5', 'in_mask'))?.issue?.kind).toBe('kind');
    expect(from.get(portKey('node_5', 'in_image'))?.issue).toBeUndefined();

    // the set gone again, everything is as it was
    store.undo();
    store.undo();
    await settle();
    expect(canvas.mapped().size).toBe(0);
    expect(canvas.misfits().size).toBe(0);
    expect(kinds('node_3')).toEqual(['in_image: file', 'in_stars: file', 'in_mask: file', 'out_image: file', 'out_stars: file']);
  });
});
