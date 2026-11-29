---
guide: noise-stars
title: A channel is speckled with stars that are not stars
summary: Small stars of one channel's colour that Hα lacks - noise the linear blocks sharpened - and the block that takes them out.
reviewed: false
sources:
  - shared/src/workflow/standard.ts
  - shared/src/picture/noisestars.ts
  - shared/src/execution/checks.ts
---

Read this when a palette's faint channel (SII, OIII) shows, after the stretch, a field of small stars in that
channel's colour that the strongest channel (Hα) does not have at those places, or when the editor's Checks
(Noise stars) count 15 or more lone stars a megapixel in a matched channel.

**What they are.** Noise and the hot pixels calibration left, which BlurXTerminator, NoiseXTerminator or Siril's
deconvolution sharpened into specks the size of a star. A real star is in every channel; these are in one.

**Count them first.** The Checks panel counts them on three full-size tiles of each matched channel against its
reference (lone stars a megapixel). Seen on one camera's nights: 20 to 180 a megapixel where taking them out was
wanted (1 after it), 3 to 11 where it was not. Without the panel: look at the channel's linear output large
beside the reference's, at the same places.

**Take them out.** Add Remove noise stars (`standard_noise_stars`) between the matches and the Channel
combination, never before the Linear blocks (it is their sharpening that makes the specks, so before them it
would miss what they make):

1. its Reference from the strongest channel's Linear output (what the matches have on their Reference);
2. Channel 1 and Channel 2 from the matched channels' outputs (one alone is fine: Channel 2 left empty);
3. the combination's inputs from Channel 1 cleaned and Channel 2 cleaned in place of the matches.

The Checks' fix does exactly this where the combination and the matches are on the top level. Then generate the
combination and look again.

**Tune it.** Its two settings are 3 σ each. Specks left: lower Lone star threshold (2.5). Faint real stars of the
channel gone, or holes in fine nebulosity: raise it (3.5 to 4), or Bright detail (which decides what of the
reference and the other channel counts as something there) lower, so that more of theirs protects a point.
Measure the channel's sky before and after (`measure`): the block only puts its 5 × 5 median in at the specks,
so the sky's levels should not move.
