import { CALIBRATE } from '@fasterism/shared/tool/custom';
import { listed, MASTERS, mastersInWords } from './masters';

describe('the masters of a calibration in words', () => {
  it('lists things as a sentence does', () => {
    expect([[], ['a'], ['a', 'b'], ['a', 'b', 'c']].map((items) => listed(items))).toEqual(['', 'a', 'a and b', 'a, b and c']);
    expect(listed(['a', 'b'], 'or')).toBe('a or b');
  });

  it('names the ports the Calibrate step has for its masters', () => {
    const ports: readonly string[] = CALIBRATE.inputs.map((port) => port.id);
    for (const master of MASTERS) expect(ports).toContain(master.port);
  });

  it('says which masters are used and which are not connected', () => {
    const with_ = (...ports: string[]) => mastersInWords(new Set(['in_frames', ...ports]));
    expect(with_()).toBe('No master is used: nothing is subtracted or divided.');
    expect(with_('in_dark')).toBe('Calibrated with a master dark; no master bias or master flat connected.');
    expect(with_('in_dark', 'in_flat')).toBe('Calibrated with a master dark and a master flat; no master bias connected.');
    expect(with_('in_bias', 'in_dark', 'in_flat')).toBe('Calibrated with a master bias, a master dark and a master flat.');
  });

  it('says so of a master that is connected but along which nothing arrives', () => {
    expect(mastersInWords(new Set(['in_dark', 'in_flat']), new Set(['in_flat']))).toBe(
      'Calibrated with a master dark; nothing arrives as the master flat, so it is not used; no master bias connected.',
    );
    expect(mastersInWords(new Set(['in_flat']), new Set(['in_flat']))).toBe(
      'No master is used: nothing is subtracted or divided; nothing arrives as the master flat, so it is not used.',
    );
  });
});
