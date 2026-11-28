// The table of the Select subframes step: its columns, how a row is sorted by one, and how its figures are
// written. Pure, for the component (subframe-table.ts) and its spec.
import type { SubframeRow } from '@fasterism/shared/execution/subframes';
import { figure } from '../preprocessing/describe';

export type SortColumn = 'name' | 'fwhm' | 'eccentricity' | 'stars' | 'noise' | 'snr' | 'psfSignal' | 'weight' | 'approved';
export type SortDirection = 'ascending' | 'descending';
export interface Sorting {
  readonly column: SortColumn;
  readonly direction: SortDirection;
}

export interface Column {
  readonly id: SortColumn;
  readonly label: string;
  /** Said on the heading's button, for what the figure is. */
  readonly title: string;
}

/** FWHM in arcseconds when every frame's scale is known, else in pixels. */
export function fwhmUnit(rows: readonly SubframeRow[]): '″' | 'px' {
  return rows.length > 0 && rows.every((row) => row.scale !== null) ? '″' : 'px';
}

export function columns(unit: string): readonly Column[] {
  return [
    { id: 'name', label: 'Frame', title: 'The file name' },
    { id: 'fwhm', label: `FWHM (${unit})`, title: 'Star size: the median full width at half maximum' },
    { id: 'eccentricity', label: 'Eccentricity', title: 'Star elongation: 0 is round' },
    { id: 'stars', label: 'Stars', title: 'Stars detected' },
    { id: 'noise', label: 'Noise', title: 'The standard deviation of the noise (normalized)' },
    { id: 'snr', label: 'SNR', title: 'The SNR weight: how far the frame’s content spreads its pixels, against its noise' },
    { id: 'psfSignal', label: 'PSF signal', title: 'PSF signal weight: star signal against noise' },
    { id: 'weight', label: 'Weight', title: 'The weighting expression, relative to the largest of the approved frames' },
    { id: 'approved', label: 'Approved', title: 'Whether the frame is given on' },
  ];
}

/** The value a row is sorted by in a column; undefined (a frame that could not be measured) comes last either way. */
export function sortValue(row: SubframeRow, column: SortColumn): number | string | undefined {
  const m = row.measures;
  switch (column) {
    case 'name':
      return row.name;
    case 'fwhm':
      return m ? m.FWHM * (row.scale ?? 1) : undefined;
    case 'eccentricity':
      return m?.Eccentricity;
    case 'stars':
      return m?.Stars;
    case 'noise':
      return m?.Noise;
    case 'snr':
      return m?.SNRWeight;
    case 'psfSignal':
      return m?.PSFSignalWeight;
    case 'weight':
      return row.weight ?? undefined;
    case 'approved':
      return row.approved ? 1 : 0;
  }
}

/** The rows in the order of one column, a stable sort (rows that tie keep their order); file names in natural order (sub_2 before sub_10). */
export function sortRows(rows: readonly SubframeRow[], sorting: Sorting): SubframeRow[] {
  const sign = sorting.direction === 'ascending' ? 1 : -1;
  return rows
    .map((row, index) => ({ row, index, value: sortValue(row, sorting.column) }))
    .sort((a, b) => {
      if (a.value === undefined || b.value === undefined) return a.value === b.value ? a.index - b.index : a.value === undefined ? 1 : -1;
      const order =
        typeof a.value === 'string' || typeof b.value === 'string'
          ? String(a.value).localeCompare(String(b.value), undefined, { numeric: true })
          : a.value - b.value;
      return order * sign || a.index - b.index;
    })
    .map(({ row }) => row);
}

/** A click on a heading: that column, ascending; on the column sorted by, the other way. */
export function nextSorting(sorting: Sorting, column: SortColumn): Sorting {
  if (sorting.column !== column) return { column, direction: column === 'approved' ? 'descending' : 'ascending' };
  return { column, direction: sorting.direction === 'ascending' ? 'descending' : 'ascending' };
}

/** The cells of a row, in column order. */
export function cells(row: SubframeRow): string[] {
  const m = row.measures;
  const dash = '–';
  return [
    row.name,
    m ? figure(m.FWHM * (row.scale ?? 1)) : dash,
    m ? figure(m.Eccentricity) : dash,
    m ? String(m.Stars) : dash,
    m ? figure(m.Noise) : dash,
    m ? figure(m.SNRWeight) : dash,
    m ? figure(m.PSFSignalWeight) : dash,
    row.weight === null ? dash : figure(row.weight),
    row.approved ? 'yes' : 'no',
  ];
}

/** The line about a frame in the frame viewer. */
export function frameLine(row: SubframeRow): string {
  const m = row.measures;
  if (!m) return 'Not measured';
  const unit = row.scale === null ? ' px' : '″';
  return [
    `FWHM ${figure(m.FWHM * (row.scale ?? 1))}${unit}`,
    `eccentricity ${figure(m.Eccentricity)}`,
    `${m.Stars} stars`,
    `PSF signal ${figure(m.PSFSignalWeight)}`,
    ...(row.weight === null ? [] : [`weight ${figure(row.weight)}`]),
  ].join(' · ');
}
