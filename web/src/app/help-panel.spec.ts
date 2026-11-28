import { BLEND, COMPOSITE } from '@fasterism/shared/tool/custom';
import type { FieldDefinition } from '@fasterism/shared/tool/field';
import type { FieldHelp } from '@fasterism/shared/tool/help/help';
import { RMGREEN } from '@fasterism/shared/tool/siril';
import { describeTool, describeValue, hideHelp, hideHelpSoon, showHelp, showingHelpFor, showToolHelp } from './help-panel';

const rect = (left: number, top: number, width: number, height: number): DOMRect =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

const MODE: FieldDefinition = {
  type: 'enum',
  label: 'Mode',
  options: [
    { value: 'Rescale', label: 'Rescale' },
    { value: 'Clip', label: 'Clip' },
  ],
  default: 'Rescale',
};
const HELP: FieldHelp = {
  text: ['What it is, with `code` and **bold**.', '- one', '- two', '! careful', '> try this'],
  options: { Clip: 'Clips.' },
};

describe('the help panel', () => {
  let step: HTMLElement;
  let label: HTMLElement;
  const panel = () => document.querySelector<HTMLElement>('.help-panel');

  beforeEach(() => {
    vi.useFakeTimers();
    step = document.createElement('app-node');
    label = document.createElement('span');
    step.append(label);
    document.body.append(step);
    vi.spyOn(step, 'getBoundingClientRect').mockReturnValue(rect(500, 100, 240, 300));
    vi.spyOn(label, 'getBoundingClientRect').mockReturnValue(rect(510, 200, 80, 20));
  });
  afterEach(() => {
    hideHelp();
    step.remove();
    vi.useRealTimers();
  });

  it('shows the label as the heading, what values it takes, the text and the options explained', () => {
    showHelp(label, HELP, MODE);
    const shown = panel();
    expect(shown?.hidden).toBe(false);
    expect(shown?.querySelector('.help-title')?.textContent).toBe('Mode');
    expect(shown?.querySelector('.help-value')?.textContent).toBe('2 choices · default Rescale');
    expect(shown?.querySelector('p code')?.textContent).toBe('code');
    expect(shown?.querySelector('p strong')?.textContent).toBe('bold');
    expect(shown?.querySelectorAll('ul li').length).toBe(2);
    expect(shown?.querySelector('.help-warning')?.textContent).toContain('careful');
    expect(shown?.querySelector('.help-tip')?.textContent).toContain('try this');
    // only the option that is explained
    expect([...(shown?.querySelectorAll('dt') ?? [])].map((term) => term.textContent)).toEqual(['Clip']);
    expect(label.getAttribute('aria-describedby')).toBe(shown?.id);
  });

  it('shows what a tool is under its name, with whose tool it is and where the toolbox files it', () => {
    showToolHelp(label, { text: ['Removes a green cast.', '**Instead:** a mask.'] }, RMGREEN);
    const shown = panel();
    expect(shown?.querySelector('.help-title')?.textContent).toBe('Remove green noise');
    // a step that is Siril commands says which command; a tool of the app's own that it is one
    expect(shown?.querySelector('.help-value')?.textContent).toBe('Siril command rmgreen · Colour');
    expect(shown?.querySelector('p strong')?.textContent).toBe('Instead:');
    expect(shown?.querySelector('dl')).toBeNull();
    expect(describeTool(BLEND)).toBe('Fasterism tool · Pixel math');
    expect(describeTool({ ...COMPOSITE, categories: [] })).toBe('Fasterism tool');
    // the help of a setting takes its place
    showHelp(label, HELP, MODE);
    expect(shown?.querySelector('.help-title')?.textContent).toBe('Remove green noise'); // (the same label: what is shown stays)
    hideHelp();
    showHelp(label, HELP, MODE);
    expect(shown?.querySelector('.help-title')?.textContent).toBe('Mode');
  });

  it('stands to the left of the step, its point at the middle of the label', () => {
    showHelp(label, HELP, MODE);
    const shown = panel();
    if (!shown) throw new Error('no panel');
    vi.spyOn(shown, 'getBoundingClientRect').mockReturnValue(rect(0, 0, 300, 200));
    showHelp(label, HELP, MODE); // placed again, now that it has a size
    expect(shown.classList.contains('on-right')).toBe(false);
    expect(parseFloat(shown.style.left) + 300).toBeLessThan(500);
    const top = parseFloat(shown.style.top);
    expect(top + parseFloat(shown.style.getPropertyValue('--point-y'))).toBe(210);
  });

  it('goes to the right of a step with no room on its left', () => {
    vi.spyOn(step, 'getBoundingClientRect').mockReturnValue(rect(20, 100, 240, 300));
    showHelp(label, HELP, MODE);
    const shown = panel();
    if (!shown) throw new Error('no panel');
    vi.spyOn(shown, 'getBoundingClientRect').mockReturnValue(rect(0, 0, 300, 200));
    showHelp(label, HELP, MODE);
    expect(shown.classList.contains('on-right')).toBe(true);
    expect(parseFloat(shown.style.left)).toBeGreaterThan(260);
  });

  it('waits a moment after the pointer leaves, and stays while the pointer is on the panel', () => {
    showHelp(label, HELP, MODE);
    hideHelpSoon(label);
    panel()?.dispatchEvent(new PointerEvent('pointerenter'));
    vi.advanceTimersByTime(1000);
    expect(showingHelpFor(label)).toBe(true);
    panel()?.dispatchEvent(new PointerEvent('pointerleave'));
    vi.advanceTimersByTime(1000);
    expect(showingHelpFor(label)).toBe(false);
    expect(panel()?.hidden).toBe(true);
  });

  it('goes at once with a click elsewhere or Escape, but not with a scroll in itself', () => {
    showHelp(label, HELP, MODE);
    panel()?.querySelector('.help-body')?.dispatchEvent(new Event('scroll'));
    expect(showingHelpFor(label)).toBe(true);
    document.body.dispatchEvent(new Event('scroll'));
    expect(showingHelpFor(label)).toBe(false);
    showHelp(label, HELP, MODE);
    dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(showingHelpFor(label)).toBe(false);
  });

  it('says what values a setting takes', () => {
    expect(describeValue({ type: 'number', label: 'X0', integer: true, min: 0, max: 2147480000, default: 0 })).toBe(
      'Whole number, at least 0 · default 0',
    );
    expect(describeValue({ type: 'number', label: 'High', integer: false, min: 0, max: 1, decimals: 3, default: 0.1 })).toBe(
      'Number 0 to 1 · default 0.1',
    );
    expect(describeValue({ type: 'boolean', label: 'Use ROI', default: false })).toBe('On or off · default off');
    expect(describeValue({ type: 'string', label: 'Folder', default: '' })).toBe('Text');
  });
});
