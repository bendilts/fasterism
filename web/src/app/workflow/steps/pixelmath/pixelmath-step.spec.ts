import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { addStep as addStepOfSpan, connect, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import { fakeBackend } from '../../../files/fake-backend';
import { EditorPage } from '../../editor';
import { WorkflowStore } from '../../workflow-store';
import { COMMIT_PAUSE } from './expression-box';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about what a step shows.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('the Pixel math step', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;

  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const body = () => page.querySelector<HTMLElement>('[data-node="node_2"] app-pixelmath-step');
  const boxes = () => [...(body()?.querySelectorAll<HTMLElement>('app-expression-box') ?? [])];
  const labels = () => boxes().map((box) => box.querySelector('label')?.textContent.trim());
  const area = (label: string): HTMLTextAreaElement => {
    const found = boxes()
      .find((box) => box.querySelector('label')?.textContent.trim() === label)
      ?.querySelector('textarea');
    if (!found) throw new Error(`no box ${label}`);
    return found;
  };
  const said = (label: string) =>
    [...(area(label).closest('app-expression-box')?.querySelectorAll('.problem') ?? [])].map((problem) => problem.textContent.trim());
  const params = (): Record<string, unknown> => ({ ...store.workflow().graph.nodes['node_2']?.params });
  const type = async (label: string, text: string) => {
    const box = area(label);
    box.value = text;
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
  };

  beforeEach(async () => {
    fakeBackend(() => undefined);
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    store.apply(addStep('tool_siril_mtf', { column: 0, row: 0 }));
    store.apply(addStep('tool_siril_pm', { column: 1, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_image' }));
    await settle();
  });

  it('has one RGB/K expression, or one for each channel, and the parameters', async () => {
    expect(labels()).toEqual(['RGB/K', 'Parameters']);
    expect(area('RGB/K').value).toBe('I1');
    store.apply(setParam('node_2', 'singleExpression', false));
    await settle();
    expect(labels()).toEqual(['R', 'G', 'B', 'Parameters']);
  });

  it('says what Siril will refuse under the box, as it is typed, and makes it an edit once typing pauses', async () => {
    await type('RGB/K', 'I1 * I2');
    expect(said('RGB/K')).toEqual(['Nothing is connected to I2: connect an image to its port.']);
    expect(params()['expression']).toBe('I1');
    await type('RGB/K', 'sqrt(I1) *\nmed(I1)');
    expect(said('RGB/K')[0]).toMatch(/^Line 2, column 1: Siril puts a statistic in only before/);
    await type('RGB/K', 'SQRT(I1)');
    expect(said('RGB/K')).toEqual(["“SQRT” is unknown: Siril's names are case-sensitive (sqrt)."]);
    await type('RGB/K', 'k * I1');
    expect(said('RGB/K')).toEqual(['“k” is no image and no function Siril has.']);
    await type('Parameters', 'k = 0.5');
    expect(said('RGB/K')).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, COMMIT_PAUSE + 50));
    await settle();
    expect([params()['expression'], params()['parameters']]).toEqual(['k * I1', 'k = 0.5']);
  });

  it('knows an image once a line ends on its port', async () => {
    await type('RGB/K', 'I1 - I2 + I3');
    expect(said('RGB/K')).toEqual(['Nothing is connected to I2: connect an image to its port.']);
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_i2' }));
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_i3' }));
    await settle();
    expect(said('RGB/K')).toEqual([]);
  });

  it('puts what is chosen from the list of functions at the caret of the box that had it last', async () => {
    const box = area('RGB/K');
    box.focus();
    box.setSelectionRange(2, 2);
    box.dispatchEvent(new FocusEvent('focus'));
    body()?.querySelector<HTMLButtonElement>('.more')?.click();
    await settle();
    const entry = [...(body()?.querySelectorAll<HTMLButtonElement>('app-pixelmath-functions .entry') ?? [])].find(
      (button) => button.querySelector('.title')?.textContent === 'mtf',
    );
    entry?.click();
    await settle();
    expect(area('RGB/K').value).toBe('I1mtf()');
    // the images of the step come first
    const titles = [...(body()?.querySelectorAll('app-pixelmath-functions .title') ?? [])].map((title) => title.textContent);
    expect(titles.slice(0, 3)).toEqual(['I1', 'I2', 'I3']);
  });

  it('shows Rescale’s two ends while it is on', async () => {
    const names = () =>
      [...(body()?.querySelectorAll(':scope > app-field .name, .under app-field .name') ?? [])].map((n) => n.textContent.trim());
    expect(names()).toEqual(['Use single RGB/K expression', 'Rescale']);
    store.apply(setParam('node_2', 'rescale', true));
    await settle();
    expect(names()).toEqual(['Use single RGB/K expression', 'Rescale', 'Rescale low', 'Rescale high']);
  });
});
