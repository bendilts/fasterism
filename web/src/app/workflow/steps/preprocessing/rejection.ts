// Which of the Stack step's rejections suits the number of frames arriving, and what the step's "By the number
// of frames" comes to for them (as the worker chooses it: server/worker/ops_preprocess.py): a clipping by sigma
// cannot reject anything of fewer than about six values, so the few are clipped by percentile; the generalized
// ESD test wants many values, and has them from 50 frames; between, Winsorized sigma clipping, Siril's own
// default. Of the others Siril's documentation says that sigma, median sigma and MAD clipping are relatives of
// the Winsorized one, and that linear fit clipping does well with large stacks. With fewer than two frames there
// is nothing to stack.
//
// Two of the rejections take other things than a number of sigma for their two limits, and the step fails with
// sigmas in their place: percentile clipping two fractions, the ESD test a share of outliers and a significance.

/** The fewest frames Siril stacks. */
export const FEWEST_FRAMES = 2;
/** With fewer frames than this, percentile clipping. */
export const PERCENTILE_BELOW = 6;
/** From how many frames linear fit clipping does well (a "large stack": Siril gives no number, and this is a cautious one). */
export const LINEAR_FIT_FROM = 15;
/** From how many frames the ESD test works well. */
export const ESD_FROM = 50;

/** The sigma clippings that suit a stack of more than a few frames alike. */
const SIGMA_CLIPPINGS: readonly unknown[] = ['winsorized', 'sigma', 'median', 'mad'];

/** The rejection "By the number of frames" comes to for so many frames. */
export function automaticRejection(frames: number): 'percentile' | 'winsorized' | 'generalized' {
  return frames < PERCENTILE_BELOW ? 'percentile' : frames >= ESD_FROM ? 'generalized' : 'winsorized';
}

export interface RejectionSuggestion {
  /** The value of `rejection` that suits; undefined when there are too few frames to stack at all. */
  readonly rejection: string | undefined;
  /** Whether what the step has chosen suits the number of frames as well: then nothing needs saying but that. */
  readonly fits: boolean;
}

/** What suits `frames` frames, against what the step has chosen (`chosen`, a value of `rejection`). */
export function suggestedRejection(frames: number, chosen: unknown): RejectionSuggestion {
  if (frames < FEWEST_FRAMES) return { rejection: undefined, fits: false };
  if (chosen === 'auto') return { rejection: automaticRejection(frames), fits: true };
  if (frames < PERCENTILE_BELOW) return { rejection: 'percentile', fits: chosen === 'percentile' };
  const fits =
    SIGMA_CLIPPINGS.includes(chosen) ||
    (chosen === 'linear' && frames >= LINEAR_FIT_FROM) ||
    (chosen === 'generalized' && frames >= ESD_FROM);
  return { rejection: 'winsorized', fits };
}

/** The line said beside `rejection`, with the names of the algorithms as the step's control names them. */
export function rejectionNote(frames: number, chosen: unknown, label: (value: string) => string): string {
  const { rejection, fits } = suggestedRejection(frames, chosen);
  const arrive = `${frames} ${frames === 1 ? 'frame arrives' : 'frames arrive'}`;
  if (rejection === undefined) return `${arrive}: a stack needs at least ${FEWEST_FRAMES}.`;
  if (chosen === 'auto') return `${arrive}: they are stacked with ${label(rejection)}.`;
  const esd = frames >= ESD_FROM && chosen !== 'generalized' ? `; ${label('generalized')} also does well from about ${ESD_FROM}` : '';
  if (fits) return `${arrive}: ${label(typeof chosen === 'string' ? chosen : rejection)} suits that many${esd}.`;
  return `${arrive}: ${label(rejection)} is the usual choice for that many${esd}.`;
}

/** The two limits a rejection that takes no sigmas is usually given, and what they are. */
export const USUAL_LIMITS = {
  percentile: { sigmaLow: 0.2, sigmaHigh: 0.1, what: 'Percentile clipping takes two fractions between 0 and 1 for its limits, not sigmas' },
  generalized: {
    sigmaLow: 0.3,
    sigmaHigh: 0.05,
    what: 'The ESD test takes no sigmas: its low limit is the largest share of the frames that may be outliers, and its high limit the significance of the test, both between 0 and 1',
  },
} as const;

/**
 * The rejection of a step whose two limits are not what that rejection takes (the step would fail): percentile
 * clipping or the ESD test, chosen by name, with limits that are not fractions. Undefined where they are fine.
 */
export function limitsRefused(params: Readonly<Record<string, unknown>>): keyof typeof USUAL_LIMITS | undefined {
  const { rejection, sigmaLow, sigmaHigh } = params;
  if (typeof sigmaLow !== 'number' || typeof sigmaHigh !== 'number') return undefined;
  if (rejection === 'percentile') return sigmaLow > 0 && sigmaLow <= 1 && sigmaHigh > 0 && sigmaHigh <= 1 ? undefined : 'percentile';
  if (rejection === 'generalized') return sigmaLow > 0 && sigmaLow < 1 && sigmaHigh > 0 && sigmaHigh < 1 ? undefined : 'generalized';
  return undefined;
}
