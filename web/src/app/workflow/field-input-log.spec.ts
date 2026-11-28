import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { FieldDefinition } from '@fasterism/shared/tool/field';
import { FieldInput } from './field-input';

/** A number with `slider: { scale: 'log' }`: a strength from 10⁻⁸ to 1000. */
const STRENGTH: FieldDefinition = {
  type: 'number',
  label: 'Strength L',
  integer: false,
  min: 1e-8,
  max: 1000,
  decimals: 8,
  slider: { scale: 'log' },
  default: 5,
};

describe('FieldInput, a logarithmic slider', () => {
  let fixture: ComponentFixture<FieldInput>;
  let committed: unknown[];
  let drafts: unknown[];

  const show = async (field: FieldDefinition, value: unknown) => {
    fixture = TestBed.createComponent(FieldInput);
    fixture.componentRef.setInput('field', field);
    fixture.componentRef.setInput('value', value);
    committed = [];
    drafts = [];
    fixture.componentInstance.commit.subscribe((next) => committed.push(next));
    fixture.componentInstance.draft.subscribe((next) => drafts.push(next));
    await fixture.whenStable();
  };
  const control = (selector: string): HTMLInputElement => {
    const element = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(selector);
    if (!element) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  const range = () => control('input[type=range]');
  const coefficient = () => control('input.coefficient');
  const exponent = () => control('input.exponent');
  const written = () => [coefficient().value, exponent().value];
  const enter = async (input: HTMLInputElement, text: string) => {
    input.value = text;
    input.dispatchEvent(new Event('change'));
    await fixture.whenStable();
  };

  it('shows the value as a coefficient and a power of ten, and the thumb where the value is among the tenfolds', async () => {
    await show(STRENGTH, 5);
    expect(written()).toEqual(['5.00', '0']);
    // 10⁻⁸ to 1000 is eleven tenfolds of 40 places each: 5 is at log10(5) + 8 of them
    expect(range().max).toBe('440');
    expect(Number(range().value)).toBe(Math.round(((Math.log10(5) + 8) / 11) * 440));
    expect(range().getAttribute('aria-label')).toBe('Strength L, on a logarithmic scale');
    expect(range().getAttribute('aria-valuetext')).toBe('5');
    expect(coefficient().getAttribute('aria-label')).toBe('Strength L, coefficient');
    expect(exponent().getAttribute('aria-label')).toBe('Strength L, power of ten');
    // the power of ten goes as far as the range does: [-8, 3]
    expect([exponent().min, exponent().max]).toEqual(['-8', '3']);

    await show({ ...STRENGTH, label: 'Edge protection L', max: 10, default: 0.002 }, 0.002);
    expect(written()).toEqual(['2.00', '-3']);
    expect([exponent().min, exponent().max]).toEqual(['-8', '1']);
  });

  it('follows a drag with drafts, each tenfold as long as the next, and commits where it is let go', async () => {
    await show(STRENGTH, 5);
    // a quarter of the way: 10^(-8 + 11/4) = 10^-5.25
    range().value = '110';
    range().dispatchEvent(new Event('input'));
    expect(drafts).toEqual([0.00000562]);
    expect(written()).toEqual(['5.62', '-6']);
    expect(committed).toEqual([]);
    // let go (or moved by a key) at the middle of the tenfold from 1 to 10
    range().value = '340';
    range().dispatchEvent(new Event('change'));
    expect(committed).toEqual([3.16]);
    expect(written()).toEqual(['3.16', '0']);
    // the ends are the range's own
    await enter(range(), '0');
    await enter(range(), '440');
    expect(committed).toEqual([3.16, 1e-8, 1000]);
  });

  it('takes a coefficient and a power of ten typed, as one value within the range', async () => {
    await show({ ...STRENGTH, label: 'Edge protection L', max: 10, default: 0.002 }, 0.002);
    await enter(coefficient(), '3.5');
    expect(committed).toEqual([0.0035]);
    await enter(exponent(), '-5');
    expect(committed).toEqual([0.0035, 0.000035]);
    // a coefficient of 10 or more is carried into the power of ten: 25 × 10⁻³ is 2.5 × 10⁻²
    exponent().value = '-3';
    await enter(coefficient(), '25');
    expect(committed.at(-1)).toBe(0.025);
    expect(written()).toEqual(['2.50', '-2']);
    // beyond the range: its end
    exponent().value = '4';
    await enter(coefficient(), '5');
    expect(committed.at(-1)).toBe(10);
    expect(written()).toEqual(['1.00', '1']);
    // what is no number puts the value back, and commits nothing
    const count = committed.length;
    await enter(coefficient(), '');
    expect(committed.length).toBe(count);
    expect(written()).toEqual(['2.00', '-3']);
  });

  it('is an ordinary slider without the scale', async () => {
    await show({ ...STRENGTH, min: 0, max: 10, slider: {} }, 5);
    expect((fixture.nativeElement as HTMLElement).querySelector('.scientific')).toBeNull();
    expect(range().max).toBe('10');
  });
});
