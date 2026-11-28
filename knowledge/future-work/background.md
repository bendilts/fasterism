# Background work beyond what the app does

## What it would make possible

Gradient removal where even a sky mask finds too little sky (nebulosity over the whole frame), samples placed
by hand, and multiplicative faults taken out by division.

## Done already

Background model (`tool_app_backgroundmodel`) keeps its samples off the subject by a sky mask (Background mask),
fits a spline or a polynomial and gives the model on an output; Background neutralization
(`tool_app_neutralize`) makes the sky grey from a chosen region. The Starless gradient removal block uses the
first. Survey gradient (`tool_app_surveygradient`) finds a gradient under nebulosity that fills the frame by
holding the image against a sky survey of the same field (DSS2, IPHAS or NSNS's Hα, OIII and SII, fetched from CDS once and kept).

## Missing today

- **Samples placed by hand.** Siril's dialog lets a person add and remove samples; the app places them on a
  grid and keeps them off what the mask calls subject, nothing finer.
- **Division.** Siril's dialog can divide by the model (multiplicative faults); both steps subtract.
- **Other references.** Survey gradient takes the DSS2 plates, IPHAS or NSNS; there is no survey in OIII or
  SII south of −16°, nor of their structure broader than about 3°, and a reference of the user's own can be given only registered to the image already (Survey gradient's
  Reference input, the Hα of the same frames for OIII), not a wide-field image of the region to be reprojected.
  Nothing works by multiscale separation alone; Siril's interface to GraXpert is a separate program and is not
  wired.
- **A live view of the model.** Background model has no real preview; its model is seen only once generated.

## What it would take

- Samples by hand: a list of points as a setting of Background model, drawn on its picture.
- Division: a setting of Background model (the image divided by the model, times its median).
- A reference of the user's own, wider than the master: Survey gradient's Reference reprojected to the master
  from both plate solutions, where it takes a registered image only today.

## Documentation to update

- `tools/tool_app_backgroundmodel.md`, `tools/subsky.md`, `fixes/uneven-sky.md`,
  `fasterism/standard-workflows.md` ("Starless gradient removal"), `workflows/choosing-a-tool.md`.
