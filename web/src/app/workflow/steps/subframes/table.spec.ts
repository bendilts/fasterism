import type { SubframeRow } from '@fasterism/shared/execution/subframes';
import { cells, columns, frameLine, fwhmUnit, nextSorting, sortRows } from './table';

const row = (name: string, fwhm: number | null, more: Partial<SubframeRow> = {}): SubframeRow => ({
  name,
  hash: `h-${name}`,
  scale: null,
  measures:
    fwhm === null
      ? null
      : { FWHM: fwhm, Eccentricity: 0.4, Stars: 140, Noise: 3.9e-4, SNRWeight: 44, PSFSignalWeight: 0.0027, PSFSNR: 0.016, Median: 0.023 },
  weight: fwhm === null ? null : 1 / fwhm,
  approved: true,
  kept: null,
  reasons: [],
  ...more,
});

describe('the table of Select subframes', () => {
  const rows = [
    row('sub_10', 3.5),
    row('sub_2', 7),
    row('sub_1', null, { approved: false, reasons: ['it could not be measured'] }),
    row('sub_3', 3.6),
  ];

  it('sorts by a column, frames that could not be measured last either way, names in natural order', () => {
    expect(sortRows(rows, { column: 'name', direction: 'ascending' }).map((each) => each.name)).toEqual([
      'sub_1',
      'sub_2',
      'sub_3',
      'sub_10',
    ]);
    expect(sortRows(rows, { column: 'fwhm', direction: 'ascending' }).map((each) => each.name)).toEqual([
      'sub_10',
      'sub_3',
      'sub_2',
      'sub_1',
    ]);
    expect(sortRows(rows, { column: 'fwhm', direction: 'descending' }).map((each) => each.name)).toEqual([
      'sub_2',
      'sub_3',
      'sub_10',
      'sub_1',
    ]);
    expect(sortRows(rows, { column: 'approved', direction: 'ascending' }).map((each) => each.name)).toEqual([
      'sub_1',
      'sub_10',
      'sub_2',
      'sub_3',
    ]);
    // a tie keeps the order the rows came in
    expect(sortRows(rows, { column: 'stars', direction: 'descending' }).map((each) => each.name)).toEqual([
      'sub_10',
      'sub_2',
      'sub_3',
      'sub_1',
    ]);
  });

  it('turns the order round on a second click of the same heading', () => {
    expect(nextSorting({ column: 'name', direction: 'ascending' }, 'fwhm')).toEqual({ column: 'fwhm', direction: 'ascending' });
    expect(nextSorting({ column: 'fwhm', direction: 'ascending' }, 'fwhm')).toEqual({ column: 'fwhm', direction: 'descending' });
    expect(nextSorting({ column: 'fwhm', direction: 'descending' }, 'fwhm')).toEqual({ column: 'fwhm', direction: 'ascending' });
    // (dropped frames first is what one looks for)
    expect(nextSorting({ column: 'name', direction: 'ascending' }, 'approved')).toEqual({ column: 'approved', direction: 'descending' });
  });

  it('gives FWHM in arcseconds where every frame’s scale is known', () => {
    expect(fwhmUnit(rows)).toBe('px');
    const scaled = rows.map((each) => ({ ...each, scale: 1.94 }));
    expect(fwhmUnit(scaled)).toBe('″');
    expect(columns('″')[1]?.label).toBe('FWHM (″)');
    expect(cells(scaled[1] ?? row('x', 1))[1]).toBe('13.6');
    expect(sortRows(scaled, { column: 'fwhm', direction: 'descending' })[0]?.name).toBe('sub_2');
  });

  it('writes a row’s figures, a dash for what was not measured', () => {
    expect(cells(row('sub_3', 3.6))).toEqual(['sub_3', '3.6', '0.4', '140', '3.90e-4', '44', '2.70e-3', '0.278', 'yes']);
    expect(cells(rows[2] ?? row('x', 1))).toEqual(['sub_1', '–', '–', '–', '–', '–', '–', '–', 'no']);
    expect(frameLine(row('sub_3', 3.6, { scale: 2 }))).toBe('FWHM 7.2″ · eccentricity 0.4 · 140 stars · PSF signal 2.70e-3 · weight 0.278');
    expect(frameLine(rows[2] ?? row('x', 1))).toBe('Not measured');
  });
});
