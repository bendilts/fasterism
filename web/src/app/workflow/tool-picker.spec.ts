import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { NewStep } from '@fasterism/shared/workflow/edit';
import type { CompositeStep } from '@fasterism/shared/workflow/graph';
import { standardWorkflows, unavailableStandardWorkflows } from '@fasterism/shared/workflow/standard';
import { at } from './lookup';
import { byCategory, CATEGORY_ORDER, customChoices, searchTools, STANDARD_CHOICES, standardChoicesFrom, ToolPicker } from './tool-picker';

describe('the search box', () => {
  let fixture: ComponentFixture<ToolPicker>;
  let picker: HTMLElement;
  const items = () => [...picker.querySelectorAll<HTMLElement>('li')];
  const type = async (text: string) => {
    const search = picker.querySelector<HTMLInputElement>('input')!;
    search.value = text;
    search.dispatchEvent(new Event('input'));
    await fixture.whenStable();
  };

  beforeEach(async () => {
    fixture = TestBed.createComponent(ToolPicker);
    fixture.componentRef.setInput('anchor', { left: 0, top: 0 });
    picker = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
  });

  it('lists the standard workflows, the common steps and every tool under its category, each part under a title', () => {
    const standard = standardWorkflows().map((workflow) => workflow.name);
    expect(standard).toContain('Auto stretch');
    // the list as text: titles marked, rules as dashes
    const list = items().map((li) =>
      li.className === 'heading'
        ? `# ${li.textContent?.trim()}`
        : li.getAttribute('role') === 'separator'
          ? '---'
          : (li.querySelector('.name')?.textContent ?? ''),
    );
    const marks = list.filter((line) => line.startsWith('#') || line === '---');
    // the parts are ruled off from each other; the tools, one part, are under a title for each category
    expect(marks.slice(0, 5)).toEqual(['# Standard workflows', '---', '# Common steps', '---', '# Sources']);
    const categories = marks.slice(4).map((mark) => mark.slice(2));
    // in the order a workflow goes through them, not by name
    expect(categories).toEqual(CATEGORY_ORDER.filter((category) => categories.includes(category)));
    expect(categories.slice(0, 3)).toEqual(['Sources', 'Preprocessing', 'Stretch']);
    expect(categories.at(-1)).toBe('Structure');
    const part = (title: string) => {
      const rest = list.slice(list.indexOf(`# ${title}`) + 1);
      const end = rest.findIndex((line) => line.startsWith('#') || line === '---');
      return end < 0 ? rest : rest.slice(0, end);
    };
    // and after them, greyed out, any this build cannot make
    expect(part('Standard workflows')).toEqual([...standard, ...unavailableStandardWorkflows().map((workflow) => workflow.name)]);

    const common = part('Common steps');
    // in the order a workflow uses them, not by name
    expect(
      common.filter((name) =>
        ['Files', 'Select by header', 'JPEG', 'Blend images', 'Histogram transformation', 'Plate solve'].includes(name),
      ),
    ).toEqual(['Files', 'Select by header', 'JPEG', 'Blend images', 'Histogram transformation', 'Plate solve']);

    // within a category by name, and a tool of two categories under both
    for (const category of categories) {
      const tools = part(category);
      expect(tools.length).toBeGreaterThan(0);
      expect(tools).toEqual([...tools].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())));
    }
    expect(part('Sources')).toContain('Files');
    expect(part('Noise reduction')).toContain('Gaussian blur');
    expect(part('Filters')).toContain('Gaussian blur');
    const tools = categories.flatMap(part);
    for (const name of common) expect(tools).toContain(name); // the full list is full
    // a composite's ports are for the inside of one
    expect(part('Structure')).toContain('Composite');
    expect(part('Structure')).not.toContain('Input');
    // under the title of its category a tool does not say it again; a common step does
    const row = (name: string, from: number) =>
      items().find((li, index) => index >= from && li.querySelector('.name')?.textContent === name);
    const first = items().findIndex((li) => li.textContent?.trim() === 'Sources');
    expect(row('Files', first)?.querySelector('.categories')).toBeNull();
    expect(row('Files', 0)?.querySelector('.categories')?.textContent).toBe('Sources');
  });

  it('puts a category that is not known after the known ones, by name', () => {
    expect(['Zebra', 'Structure', 'Stretch', 'Aardvark', 'Sources'].sort(byCategory)).toEqual([
      'Sources',
      'Stretch',
      'Structure',
      'Aardvark',
      'Zebra',
    ]);
  });

  it('drops the title and the rule once something is typed, and finds standard workflows like tools', async () => {
    await type('stretch');
    expect(picker.querySelector('.heading, .rule')).toBeNull();
    const names = items().map((li) => li.querySelector('.name')?.textContent);
    expect(names).toContain('Auto stretch');
    expect(names.filter((name) => name === 'Histogram transformation')).toEqual(['Histogram transformation']); // a common step is found once
    await type('');
    expect(picker.querySelector('.heading')).not.toBeNull();
  });

  it('picks a standard workflow as a ready-made composite step, with Enter on the first entry', () => {
    const picked: NewStep[] = [];
    fixture.componentInstance.picked.subscribe((step) => picked.push(step));
    picker.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(picked).toEqual([at(standardWorkflows(), 0).step]);
  });
});

describe('the search box, in a build that cannot make a standard workflow', () => {
  const missing = {
    id: 'standard_linear_colour',
    name: 'Linear colour',
    errors: ['Deconvolve needs the tool tool_app_blurxterminator, which this build does not have'],
    missingTools: ['BlurXTerminator'],
  };
  let fixture: ComponentFixture<ToolPicker>;
  let picker: HTMLElement;
  let picked: NewStep[];
  const option = (name: string) =>
    [...picker.querySelectorAll<HTMLElement>('li[role="option"]')].find((li) => li.querySelector('.name')?.textContent === name);

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [{ provide: STANDARD_CHOICES, useValue: standardChoicesFrom(standardWorkflows().slice(0, 1), [missing]) }],
    });
    fixture = TestBed.createComponent(ToolPicker);
    fixture.componentRef.setInput('anchor', { left: 0, top: 0 });
    picker = fixture.nativeElement as HTMLElement;
    picked = [];
    fixture.componentInstance.picked.subscribe((step) => picked.push(step));
    await fixture.whenStable();
  });

  it('lists it after the ones it can make, disabled, with what it needs and why', () => {
    const names = [...picker.querySelectorAll<HTMLElement>('li')].map(
      (li) => li.querySelector('.name')?.textContent ?? li.textContent?.trim(),
    );
    const heading = names.indexOf('Standard workflows');
    expect(names.slice(heading + 1, heading + 3)).toEqual([at(standardWorkflows(), 0).name, 'Linear colour']);

    const entry = option('Linear colour')!;
    expect(entry.getAttribute('aria-disabled')).toBe('true');
    expect(entry.querySelector('.unavailable')?.textContent).toBe('Needs BlurXTerminator');
    expect(entry.title).toBe('Not available: Deconvolve needs the tool tool_app_blurxterminator, which this build does not have');
    expect(option(at(standardWorkflows(), 0).name)!.getAttribute('aria-disabled')).toBeNull();
  });

  it('does nothing when it is clicked, or Enter is pressed on it', async () => {
    option('Linear colour')!.click();
    const search = picker.querySelector<HTMLInputElement>('input')!;
    // (with the word of its category: by its name alone, tools that can be picked are found before it)
    search.value = 'linear colour standard';
    search.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(option('Linear colour')!.classList).toContain('active');
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(picked).toEqual([]);
  });

  it('is found by a search, after everything that can be picked', () => {
    const standard = standardChoicesFrom(standardWorkflows(), [missing]);
    const found = searchTools('standard workflow', false, [], standard);
    expect(found.at(-1)).toMatchObject({ id: 'standard_linear_colour', unavailable: 'Needs BlurXTerminator' });
    expect(found.at(-1)?.step).toBeUndefined();
    expect(found.slice(0, -1).every((choice) => choice.step !== undefined)).toBe(true);
    // a lack that is not a tool
    expect(standardChoicesFrom([], [{ ...missing, missingTools: [] }])[0]?.unavailable).toBe('Not available');
  });
});

describe('searchTools', () => {
  it('puts the composites the user saved on top while nothing is typed, and finds them like everything else', () => {
    const step: CompositeStep = {
      tool: 'tool_app_composite',
      params: { graph: { nodes: {}, edges: {} }, layout: { columns: [], rows: [], cells: {} }, promoted: [] },
    };
    const custom = customChoices([
      { name: 'My finish', path: 'My finish', step },
      { name: 'Shrink', path: 'Stars/Shrink', step },
    ]);
    expect(
      searchTools('', false, custom)
        .slice(0, 3)
        .map((choice) => choice.section),
    ).toEqual(['custom', 'custom', 'standard']);
    expect(searchTools('', true, custom)[0]).toMatchObject({ id: 'custom:My finish', name: 'My finish', step });
    expect(custom[1]).toMatchObject({ folder: 'Stars', categories: 'Your composite · Stars' });
    expect(searchTools('shrink', false, custom).map((choice) => choice.id)).toContain('custom:Stars/Shrink');
    expect(searchTools('your composite', false, custom).map((choice) => choice.name)).toEqual(['My finish', 'Shrink']);
    // none saved: the list is what it was
    expect(searchTools('', false, [])).toBe(searchTools(''));
  });

  it('matches every word against names and categories, names first', () => {
    const names = (query: string) => searchTools(query).map((choice) => choice.name);
    expect(names('files')[0]).toBe('Files');
    expect(names('sources')).toContain('Files'); // by category
    expect(names('zzz no such tool')).toEqual([]);
    expect(names('')).not.toContain('Input'); // a composite's ports are not offered at the top level
    expect(names('')).toContain('Composite');
    // a standard workflow is found by name like any tool, and ranked with them
    // (the standard workflow of that name before the tool of the same name, then what only has the words)
    expect(names('auto stretch')).toEqual(['Auto stretch', 'Auto stretch', 'Auto generalised hyperbolic stretch']);
    expect(searchTools('auto stretch')[0]?.section).toBe('standard');
    const sorted = (list: readonly { name: string }[]) =>
      list.map((workflow) => workflow.name).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
    expect(names('standard workflow')).toEqual([...sorted(standardWorkflows()), ...sorted(unavailableStandardWorkflows())]);
  });
});
