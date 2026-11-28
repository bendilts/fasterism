// How the sketch of a Pixel math step shows what it works out. Its result may be linear or stretched, whatever
// came in (it is "unknown" to the workflow's linearity), so it is shown as the engine will show the picture of
// the result: through the automatic screen stretch if its median is that of a linear image (below 0.05, the
// rule of the engine's own pictures: the worker's ops_picture.py), and as it is otherwise.
import { autoStretch } from '@fasterism/shared/picture/stretch';
import type { ChannelStatistics, Stretch } from '@fasterism/shared/picture/values';

/** The median below which the engine takes an image to be linear and gives its picture a screen stretch. */
export const LINEAR_MEDIAN = 0.05;

/**
 * The stretch the result is shown with, from the median and MAD of each of its channels at full size: the
 * screen stretch for a linear-looking result, null (as it is) otherwise.
 */
export function displayStretch(statistics: readonly Pick<ChannelStatistics, 'median' | 'mad'>[]): Stretch | null {
  if (statistics.length === 0) return null;
  const level = statistics.reduce((sum, s) => sum + s.median, 0) / statistics.length;
  return level < LINEAR_MEDIAN ? autoStretch(statistics) : null;
}
