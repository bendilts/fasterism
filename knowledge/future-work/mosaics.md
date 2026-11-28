# Mosaics and registration by plate solution

## What it would make possible

Joining several panels of one target into a single image; stacking frames from different setups; registering
frames that share too few stars with the reference for star matching.

## Missing today

- Register is Siril's global star alignment onto one frame. Siril can also register by each frame's plate
  solution (solve the sequence, then apply the registration), which is its way for mosaics and for sets with
  little overlap; the app has no step for it. Plate solve works on single images or image by image over a set,
  and nothing applies the solutions as a registration.
- Register has no bounding-box framing (Siril's `max`, frames left at their own sizes for a stack that
  enlarges its canvas): the app's Stack writes its own sequence file without the shifts and never asks for the
  larger canvas, so the option was taken out (a step that still says it is refused, saying why).
- Stack has `feather` (blending of frame edges) but not Siril's normalization on overlaps, which goes with the
  larger canvas.
- Soft subs that fail star detection have no rescue beyond the detection settings: registering untouched
  frames by the stars of sharpened copies needs a way to apply one set's transformations to another.

## What it would take

- A "Register by plate solution" step: `seqplatesolve`, then `seqapplyreg` with a framing, on a set.
- Stack keeping the registration's shifts and offering the enlarged canvas and overlap normalization.
- A standard block. Per panel: gradient removal and a correct-only pass of BlurXTerminator before joining (RC
  Astro's advice), then sharpening on the assembled mosaic.
- Then `framing` `max` offered again on Register, with Stack honouring it.

## Documentation to update

- `tools/tool_app_register.md` (the `framing` setting and gotcha), `tools/tool_app_stack.md`.
- `fixes/subs-lost.md`, "Lost in registration".
- `workflows/calibration-and-stacking.md`, "Not possible in the app today".
