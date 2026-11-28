import { STACK } from '@fasterism/shared/tool/custom';
import { automaticRejection, limitsRefused, rejectionNote, suggestedRejection, USUAL_LIMITS } from './rejection';

const LABELS: Readonly<Record<string, string>> = {
  percentile: 'Percentile clipping',
  winsorized: 'Winsorized sigma clipping',
  generalized: 'Generalized ESD',
  sigma: 'Sigma clipping',
};
const label = (value: string): string => LABELS[value] ?? value;

describe('the rejection that suits the number of frames', () => {
  it('is, by the number of frames, percentile clipping under 6, the ESD test from 50 and Winsorized sigma clipping between', () => {
    expect([2, 5, 6, 20, 49, 50, 300].map(automaticRejection)).toEqual([
      'percentile',
      'percentile',
      'winsorized',
      'winsorized',
      'winsorized',
      'generalized',
      'generalized',
    ]);
    // (each is a rejection the step has, as is choosing by the number of frames)
    const values: readonly string[] = STACK.fields.rejection.options.map((option) => option.value);
    for (const value of ['auto', 'percentile', 'winsorized', 'generalized', 'linear', 'sigma', 'median', 'mad'])
      expect(values).toContain(value);
  });

  it('suggests percentile clipping for a few frames and Winsorized sigma clipping for more', () => {
    const at = (frames: number) => suggestedRejection(frames, 'none').rejection;
    expect([1, 2, 5, 6, 20, 100].map(at)).toEqual([undefined, 'percentile', 'percentile', 'winsorized', 'winsorized', 'winsorized']);
  });

  it('takes what is chosen as fitting when it suits: a sigma clipping, linear fit on a large stack, ESD from 50 frames', () => {
    expect(suggestedRejection(5, 'percentile').fits).toBe(true);
    expect(suggestedRejection(5, 'sigma').fits).toBe(false);
    expect(suggestedRejection(12, 'sigma').fits).toBe(true);
    expect(suggestedRejection(12, 'mad').fits).toBe(true);
    expect(suggestedRejection(12, 'percentile').fits).toBe(false);
    expect(suggestedRejection(12, 'linear').fits).toBe(false);
    expect(suggestedRejection(30, 'linear').fits).toBe(true);
    expect(suggestedRejection(49, 'generalized').fits).toBe(false);
    expect(suggestedRejection(50, 'generalized').fits).toBe(true);
    expect(suggestedRejection(1, 'percentile').fits).toBe(false);
    expect(suggestedRejection(30, 'none').fits).toBe(false);
    // chosen by the number of frames, it always suits it
    expect(suggestedRejection(3, 'auto')).toEqual({ rejection: 'percentile', fits: true });
    expect(suggestedRejection(80, 'auto')).toEqual({ rejection: 'generalized', fits: true });
  });

  it('says it in a line, naming the algorithms as the control does', () => {
    expect(rejectionNote(1, 'none', label)).toBe('1 frame arrives: a stack needs at least 2.');
    expect(rejectionNote(5, 'winsorized', label)).toBe('5 frames arrive: Percentile clipping is the usual choice for that many.');
    expect(rejectionNote(5, 'percentile', label)).toBe('5 frames arrive: Percentile clipping suits that many.');
    expect(rejectionNote(15, 'none', label)).toBe('15 frames arrive: Winsorized sigma clipping is the usual choice for that many.');
    expect(rejectionNote(80, 'sigma', label)).toBe(
      '80 frames arrive: Sigma clipping suits that many; Generalized ESD also does well from about 50.',
    );
    expect(rejectionNote(80, 'generalized', label)).toBe('80 frames arrive: Generalized ESD suits that many.');
    expect(rejectionNote(4, 'auto', label)).toBe('4 frames arrive: they are stacked with Percentile clipping.');
    expect(rejectionNote(20, 'auto', label)).toBe('20 frames arrive: they are stacked with Winsorized sigma clipping.');
  });

  it('knows the limits a rejection that takes no sigmas refuses', () => {
    expect(limitsRefused({ rejection: 'generalized', sigmaLow: 3, sigmaHigh: 3 })).toBe('generalized');
    expect(limitsRefused({ rejection: 'generalized', sigmaLow: 0.3, sigmaHigh: 0.05 })).toBeUndefined();
    expect(limitsRefused({ rejection: 'generalized', sigmaLow: 1, sigmaHigh: 0.05 })).toBe('generalized');
    expect(limitsRefused({ rejection: 'percentile', sigmaLow: 3, sigmaHigh: 3 })).toBe('percentile');
    expect(limitsRefused({ rejection: 'percentile', sigmaLow: 0.2, sigmaHigh: 0.1 })).toBeUndefined();
    expect(limitsRefused({ rejection: 'percentile', sigmaLow: 1, sigmaHigh: 1 })).toBeUndefined();
    expect(limitsRefused({ rejection: 'percentile', sigmaLow: 0, sigmaHigh: 0.1 })).toBe('percentile');
    // a clipping by sigma takes its sigmas, and the choice by the number of frames sets its own limits
    expect(limitsRefused({ rejection: 'winsorized', sigmaLow: 3, sigmaHigh: 3 })).toBeUndefined();
    expect(limitsRefused({ rejection: 'auto', sigmaLow: 3, sigmaHigh: 3 })).toBeUndefined();
    expect([USUAL_LIMITS.percentile.sigmaLow, USUAL_LIMITS.percentile.sigmaHigh]).toEqual([0.2, 0.1]);
    expect([USUAL_LIMITS.generalized.sigmaLow, USUAL_LIMITS.generalized.sigmaHigh]).toEqual([0.3, 0.05]);
  });
});
