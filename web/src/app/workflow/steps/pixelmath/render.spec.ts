import { autoStretch, statisticsOf } from '@fasterism/shared/picture/stretch';
import { LIST, search } from './function-list';
import { displayStretch, LINEAR_MEDIAN } from './render';

describe('how the Pixel math sketch shows its result', () => {
  it('gives a linear-looking result the screen stretch, as the engine gives its picture', () => {
    const dark = Float32Array.from({ length: 100 }, (_, i) => 0.001 + i * 0.0001);
    expect(displayStretch([statisticsOf(dark)])).toEqual(autoStretch([statisticsOf(dark)]));
    expect(displayStretch([statisticsOf(dark)])).not.toBeNull();
  });

  it('shows a stretched result as it is', () => {
    const bright = Float32Array.from({ length: 100 }, (_, i) => i / 100);
    expect(statisticsOf(bright).median).toBeGreaterThan(LINEAR_MEDIAN);
    expect(displayStretch([statisticsOf(bright)])).toBeNull();
    expect(displayStretch([])).toBeNull();
  });
});

describe('the list of functions', () => {
  it("has the sections of Siril's PixelMath, in their order", () => {
    const sections = [...new Set(LIST.map((entry) => entry.section))];
    expect(sections).toEqual(['Functions', 'Statistics of an image', 'Operators', 'Constants']);
  });

  it('inserts a function with the caret between its brackets, an operator or a constant as it is', () => {
    const find = (title: string, section?: string) =>
      LIST.find((entry) => entry.title === title && (section === undefined || entry.section === section))?.insertion;
    expect(find('mtf')).toEqual({ text: 'mtf()', caret: 4 });
    expect(find('med')).toEqual({ text: 'med()', caret: 4 });
    expect(find('pi')).toEqual({ text: 'pi', caret: 2 });
    expect(find('&&')).toEqual({ text: '&&', caret: 2 });
    // max is a function of two values and a statistic of an image
    expect(LIST.filter((entry) => entry.title === 'max').map((entry) => entry.section)).toEqual(['Functions', 'Statistics of an image']);
  });

  it('finds by name first, then by what the entry says', () => {
    const titles = (query: string) => search(LIST, query).map((entry) => entry.title);
    expect(titles('')).toHaveLength(LIST.length);
    expect(titles('med')[0]).toBe('med');
    expect(titles('MED')[0]).toBe('med');
    expect(titles('mdev')).toEqual(['mad']);
    expect(titles('hyperbolic')).toEqual(['sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh']);
    expect(titles('nothing like it')).toEqual([]);
  });
});
