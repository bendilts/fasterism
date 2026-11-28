import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { FieldDefinition } from '@fasterism/shared/tool/field';
import { FieldInput } from './field-input';

describe('FieldInput', () => {
  let fixture: ComponentFixture<FieldInput>;
  let committed: unknown[];

  /** Shows the control for a field with a value, and collects what it commits. */
  const show = async (field: FieldDefinition, value: unknown) => {
    fixture = TestBed.createComponent(FieldInput);
    fixture.componentRef.setInput('field', field);
    fixture.componentRef.setInput('value', value);
    committed = [];
    fixture.componentInstance.commit.subscribe((next) => committed.push(next));
    await fixture.whenStable();
  };
  const control = <E extends HTMLElement = HTMLInputElement>(selector: string): E => {
    const element = (fixture.nativeElement as HTMLElement).querySelector<E>(selector);
    if (!element) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  /** Types into a control and leaves it, as a user would. */
  const enter = async (input: HTMLInputElement | HTMLTextAreaElement, text: string) => {
    input.value = text;
    input.dispatchEvent(new Event('change'));
    await fixture.whenStable();
  };
  const number = (more: Partial<Extract<FieldDefinition, { type: 'number' }>> = {}): FieldDefinition => ({
    type: 'number',
    label: 'Amount',
    integer: false,
    default: 0,
    ...more,
  });

  it('clamps a number into the range of its field, and shows what it made of it', async () => {
    await show(number({ min: 0, max: 10 }), 5);
    const box = control('input[type=number]');
    await enter(box, '250');
    await enter(box, '-3');
    await enter(box, '7.5');
    expect(committed).toEqual([10, 0, 7.5]);
    expect(box.value).toBe('7.5');
    // no range, no clamping
    await show(number(), 5);
    await enter(control('input[type=number]'), '-1e9');
    expect(committed).toEqual([-1e9]);
  });

  it('rounds a number to a whole one for an integer field, and to the decimals a field has', async () => {
    await show(number({ integer: true, min: 0, max: 10 }), 5);
    const whole = control('input[type=number]');
    await enter(whole, '2.5');
    await enter(whole, '2.4');
    await enter(whole, '10.4');
    expect(committed).toEqual([3, 2, 10]);
    expect(whole.value).toBe('10');

    await show(number({ decimals: 2 }), 0);
    const exact = control('input[type=number]');
    await enter(exact, '0.123456');
    await enter(exact, '1.005');
    await enter(exact, '3');
    expect(committed).toEqual([0.12, 1, 3]);
    expect(exact.value).toBe('3');
    // rounded first, then clamped: the edge of the range is kept as it is
    await show(number({ decimals: 1, max: 0.25 }), 0);
    await enter(control('input[type=number]'), '0.26');
    expect(committed).toEqual([0.25]);
    // a field that says nothing about decimals takes them all
    await show(number(), 0);
    await enter(control('input[type=number]'), '0.123456789');
    expect(committed).toEqual([0.123456789]);
  });

  it('puts the old value back when what was typed is no number', async () => {
    await show(number({ min: 0, max: 10 }), 5);
    const box = control('input[type=number]');
    await enter(box, '');
    expect(committed).toEqual([]);
    expect(box.value).toBe('5');
  });

  it('runs a slider over its own ends where it has them, and lets the box take what is beyond', async () => {
    // a weight that may be any number, on a slider from 0 to 4 that stops at 1
    await show(number({ slider: { min: 0, max: 4, detent: 1 }, default: 1 }), 1.5);
    const range = control('input[type=range]');
    const box = control('.slider input[type=number]');
    expect([range.min, range.max, range.step, range.value]).toEqual(['0', '4', '0.02', '1.5']);
    expect(control<HTMLElement>('.track.marked').style.getPropertyValue('--detent')).toBe('0.25');
    expect([box.getAttribute('min'), box.getAttribute('max')]).toEqual([null, null]);
    await enter(box, '-2');
    await enter(box, '12');
    expect(committed).toEqual([-2, 12]);
    // beyond the slider's end the thumb is at the end, and the box says the value
    fixture.componentRef.setInput('value', 12);
    await fixture.whenStable();
    expect([range.value, box.value]).toEqual(['4', '12']);
    // a field with a range of its own, wider than is set by feel: the box still takes all of it
    await show(number({ min: 0.1, max: 250, slider: { max: 10 }, default: 2 }), 2);
    expect([control('input[type=range]').min, control('input[type=range]').max]).toEqual(['0.1', '10']);
    await enter(control('.slider input[type=number]'), '300');
    expect(committed).toEqual([250]);
  });

  it("puts a slider of a scale of the step's own beside the box, which follows it while it is dragged", async () => {
    fixture = TestBed.createComponent(FieldInput);
    fixture.componentRef.setInput('field', number({ label: 'Stretch', min: 1, max: 1000, decimals: 2, default: 1 }));
    fixture.componentRef.setInput('value', 10);
    fixture.componentRef.setInput('scaled', {
      scale: { at: (place: number) => Number((1000 ** place).toFixed(2)), place: (value: number) => Math.log(value) / Math.log(1000) },
      label: 'Stretch, on a logarithmic scale',
    });
    committed = [];
    const drafts: unknown[] = [];
    fixture.componentInstance.commit.subscribe((next) => committed.push(next));
    fixture.componentInstance.draft.subscribe((next) => drafts.push(next));
    await fixture.whenStable();
    const range = control('.slider app-scaled-slider input[type=range]');
    const box = control('.slider > input[type=number]');
    expect(range.getAttribute('aria-label')).toBe('Stretch, on a logarithmic scale');
    // 10 is a third of the way to 1000
    expect([range.value, box.value, box.classList.contains('long')]).toEqual(['333', '10', false]);
    range.value = '667';
    range.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(drafts).toEqual([100.23]);
    expect(box.value).toBe('100.23');
    expect(committed).toEqual([]);
    range.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(committed).toEqual([100.23]);
    await enter(box, '5000');
    expect(committed).toEqual([100.23, 1000]);
  });

  it('gives the box beside a slider more room where the value has many decimals', async () => {
    await show(number({ min: 0, max: 1, decimals: 6, slider: {} }), 0.000181);
    expect(control('.slider input[type=number]').classList.contains('long')).toBe(true);
    await show(number({ min: 0, max: 1, decimals: 2, slider: {} }), 0.5);
    expect(control('.slider input[type=number]').classList.contains('long')).toBe(false);
  });

  it('reads a list of numbers typed with commas, spaces or semicolons between them', async () => {
    await show({ type: 'numbers', label: 'Kernel', default: [] }, [1, 2]);
    const box = control('input[type=text]');
    expect(box.value).toBe('1, 2');
    await enter(box, ' 1, 2.5;3  -4e2 ,');
    expect(committed).toEqual([[1, 2.5, 3, -400]]);
    await enter(box, '');
    expect(committed).toEqual([[1, 2.5, 3, -400], []]);
    // one part that is no number: nothing is committed, and the list is as it was
    await enter(box, '1, two, 3');
    expect(committed).toHaveLength(2);
    expect(box.value).toBe('1, 2');
  });

  it('commits JSON only when it can be read, and marks the box while it cannot', async () => {
    await show({ type: 'json', label: 'Raw', default: null }, { a: 1 });
    const box = control<HTMLTextAreaElement>('textarea');
    await enter(box, '{ "a": [1, 2');
    expect(committed).toEqual([]);
    expect(box.classList).toContain('bad');
    expect(box.getAttribute('aria-invalid')).toBe('true');
    // what was typed stays, to be put right
    expect(box.value).toBe('{ "a": [1, 2');
    await enter(box, '{ "a": [1, 2] }');
    expect(committed).toEqual([{ a: [1, 2] }]);
    expect(box.classList).not.toContain('bad');
  });
});
