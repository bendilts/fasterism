// For the specs of chains of steps (Sketcher.drawChain): a step whose drawing is made from the statistics of the
// image arriving at it.
import type { PictureStatistics } from '@fasterism/shared/picture/values';
import type { ValuedPicture } from '../live-values-picture';
import type { KernelName, KernelParams } from './kernels';
import type { ChainDrawing, ChainLink } from './sketcher';
import { liveStageOf } from './stages';

/** A GHS step that finds its black point and stretch from the image arriving: made from that image's statistics. */
export function automaticGhs(image: ValuedPicture): ChainLink {
  const stage = liveStageOf('tool_siril_ght');
  if (!stage) throw new Error('no GHS stage');
  const params = { autoStretch: true, targetBackground: 0.25, intensity: 6 };
  const drawing = (statistics: PictureStatistics): ChainDrawing => {
    const { kernel, params: own } = stage.request(params, statistics);
    return { kernel, params: own as KernelParams<KernelName> };
  };
  if (stage.readsStatistics?.(params) !== true) throw new Error('an automatic GHS reads the statistics of its image');
  return { ...drawing(image.statistics), given: drawing };
}
