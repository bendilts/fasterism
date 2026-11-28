// For the specs of chains with lanes (composite-picture.ts `linksOf`): a stretch's stars carried beside its image
// through two stretches into a blend that screens them back, as a drag of the first stretch draws it.
import type { PictureStatistics } from '@fasterism/shared/picture/values';
import { linksOf, type Source } from '../composite-picture';
import type { ChainStep } from '../live-arriving';
import type { ValuedPicture } from '../live-values-picture';
import type { ChainLink } from './sketcher';

const MTF = 'tool_siril_mtf';
const GHT = 'tool_siril_ght';

/** Two stretches carrying the stars, and a blend screening them back onto the image (`luminance`: their colour kept). */
export function laneSteps(luminance: boolean, automatic = false): ChainStep[] {
  const first: ChainStep = automatic
    ? {
        tool: GHT,
        params: { autoStretch: true, intensity: 4, targetBackground: 0.2, starsLuminance: luminance },
        mask: undefined,
        kind: 'stretched',
        stars: 'stars',
      }
    : { tool: MTF, params: { low: 0, mid: 0.05, high: 1, starsLuminance: luminance }, mask: undefined, kind: 'stretched', stars: 'stars' };
  return [
    first,
    {
      tool: MTF,
      params: { low: 0.02, mid: 0.4, high: 1, starsLuminance: luminance },
      mask: undefined,
      kind: 'stretched',
      stars: { step: 0, stars: true },
    },
    {
      tool: 'tool_app_blend',
      params: { mode: 'screen', wa: 1, wb: 1 },
      mask: undefined,
      kind: 'stretched',
      others: [undefined, undefined, undefined, undefined, undefined, undefined, undefined],
      lanes: [{ step: 1, stars: true }, undefined, undefined, undefined, undefined, undefined, undefined],
    },
  ];
}

/** The links of those steps, drawn on `image` with `stars` arriving at the first stretch. */
export function laneLinks(image: ValuedPicture, stars: ValuedPicture, steps: readonly ChainStep[]): ChainLink[] {
  const source: Source = {
    image,
    masks: steps.map(() => undefined),
    others: steps.map((step) => (step.others ?? []).map(() => undefined)),
    flows: steps.map(() => undefined),
    stars: steps.map((_, index) => (index === 0 ? stars : undefined)),
  };
  const channels: PictureStatistics = { channels: image.statistics.channels, stretch: null };
  return linksOf(steps, source, channels, undefined);
}
