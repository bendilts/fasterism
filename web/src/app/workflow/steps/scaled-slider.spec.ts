import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { ScaledSlider } from './scaled-slider';

/** A logarithmic slider from 1 to 1000, its values kept to whole numbers. */
const at = (position: number): number => Math.round(1000 ** position);
const place = (value: number): number => Math.log(value) / Math.log(1000);

describe('ScaledSlider', () => {
  let fixture: ComponentFixture<ScaledSlider>;
  let drafts: number[];
  let commits: number[];

  const range = () => {
    const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('input[type="range"]');
    if (!input) throw new Error('no slider');
    return input;
  };
  const show = (value: number) => {
    fixture.componentRef.setInput('value', value);
    fixture.detectChanges();
  };
  const move = (to: string, type: 'input' | 'change') => {
    range().value = to;
    range().dispatchEvent(new Event(type));
    fixture.detectChanges();
  };

  beforeEach(() => {
    fixture = TestBed.createComponent(ScaledSlider);
    fixture.componentRef.setInput('label', 'Factor, on a logarithmic scale');
    fixture.componentRef.setInput('at', at);
    fixture.componentRef.setInput('place', place);
    drafts = [];
    commits = [];
    fixture.componentInstance.draft.subscribe((value) => drafts.push(value));
    fixture.componentInstance.commit.subscribe((value) => commits.push(value));
    show(1);
  });

  it('has the thumb at the place of the value, and tells assistive technology the value', () => {
    expect([range().min, range().max, range().step, range().value]).toEqual(['0', '1000', '1', '0']);
    expect(range().getAttribute('aria-label')).toBe('Factor, on a logarithmic scale');
    expect(range().getAttribute('aria-valuetext')).toBe('1');
    // (with no hint, the tooltip is the label)
    expect(range().title).toBe('Factor, on a logarithmic scale');
    show(1000);
    expect(range().value).toBe('1000');
    show(31);
    expect(range().value).toBe('497');
    expect(range().getAttribute('aria-valuetext')).toBe('31');
    // a value beyond the range is at its end
    show(5000);
    expect(range().value).toBe('1000');
    fixture.componentRef.setInput('hint', 'How many times brighter');
    fixture.detectChanges();
    expect(range().title).toBe('How many times brighter');
  });

  it('says where it is while it is dragged, and commits when it is let go', () => {
    move('500', 'input');
    move('667', 'input');
    expect(drafts).toEqual([32, 100]);
    expect(commits).toEqual([]);
    move('667', 'change');
    expect(commits).toEqual([100]);
    expect(drafts).toEqual([32, 100]);
  });

  it('keeps the thumb where it was put while that still gives the value, so that a key can step through places that give the same', () => {
    // 1000 ** 0.001 and 1000 ** 0.002 both round to 1: the value does not change, the thumb must
    move('1', 'change');
    show(1);
    expect(range().value).toBe('1');
    move('2', 'change');
    show(1);
    expect(range().value).toBe('2');
    expect(commits).toEqual([1, 1]);
    // a value from elsewhere moves it to that value's place
    show(100);
    expect(range().value).toBe('667');
    // and back to one it stood for, the first place of that value
    show(1);
    expect(range().value).toBe('2');
    show(2);
    expect(range().value).toBe('100');
  });
});
