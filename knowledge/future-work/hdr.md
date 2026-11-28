# Merging exposure lengths

## What it would make possible

A core that the long exposures saturate (the Orion nebula, a bright galaxy nucleus) filled in from a stack of
short exposures of the same target, while the data are still linear.

## Missing today

- No tool composes two linear masters of different exposure into one. Siril has no command for it either.
- What can be done today is by hand: both masters registered onto one reference, the short one scaled to the
  long one (Linear match, with its upper limit below the long master's clipping level), and a Pixel math that
  takes the short master where the long one is near saturation, through a soft threshold. Nothing of this was
  tried, and the seam is where it goes wrong.
- Stack normalizes and rejects within one set; frames of two exposure lengths in one stack are not a
  substitute (the short ones are rejected or dilute the long ones).

## What it would take

- A step of the app's own: two or more registered linear masters in, one out; the scale between them fitted on
  unsaturated pixels, a mask from the longer master's bright end, feathered.
- A standard block round it: the Channel blocks of both exposure lengths sharing Reference frames.

## Documentation to update

- `fasterism/standard-workflows.md` ("Two exposure lengths of one filter cannot be merged").
- `workflows/choosing-a-tool.md`, "Local contrast and dynamic range"; `workflows/diagnosing-problems.md`, "The
  core is blown out"; `workflows/calibration-and-stacking.md`, "Not possible in the app today".
