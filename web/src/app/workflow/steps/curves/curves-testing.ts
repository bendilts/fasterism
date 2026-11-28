// What the specs of the Curves sketch against Siril stand on (curves.siril.ts): the pixels of the fixture as
// images of one row, a greyscale one and a colour one, and the drawing of each run.
import { curvesSettingsOf, type CurvesSettings } from '@fasterism/shared/tool/curves';
import { picture } from '../sketch/gpu-testing';
import type { ValuedPicture } from '../live-values-picture';
import { PIXELS, type Run } from './curves.siril';

export const WIDTH = PIXELS.length;
export const GREY: ValuedPicture = picture(WIDTH, 1, [Float32Array.from(PIXELS, (pixel) => pixel[0])]);
export const COLOUR: ValuedPicture = picture(
  WIDTH,
  1,
  [0, 1, 2].map((c) => Float32Array.from(PIXELS, (pixel) => pixel[c] ?? 0)),
);

/** The settings of a run: every channel curved, or red and blue alone. */
export function settingsOf(run: Run, redBlue: boolean): CurvesSettings {
  return curvesSettingsOf({ points: run.points, interpolation: run.interpolation, ...(redBlue ? { green: false } : {}) });
}

/** What Siril gave for a run, channel by channel. */
export function sirilOf(run: Run, image: 'grey' | 'redBlue'): number[][] {
  return image === 'grey' ? [[...run.mono]] : [0, 1, 2].map((c) => run.redBlue.map((pixel) => pixel[c] ?? 0));
}
