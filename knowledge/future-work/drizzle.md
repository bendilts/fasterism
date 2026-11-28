# Drizzle

## What it would make possible

Resolution recovered from undersampled, dithered data, and for colour cameras a stack made from the mosaic
itself (Bayer drizzle), which Siril's documentation prefers to interpolated demosaicing for colour fidelity.

## Missing today

- Drizzle is an option of Register (`drizzle`, `scale`, `pixelFraction`, `drizzleKernel`), passed to Siril's
  `register` or `seqapplyreg`. It was not run through the app.
- Siril's `-flat=` (a master flat to weight the drizzled pixels) has no port or setting.
- Drizzled frames carry pixels with no data (exactly 0), more of them with the point, turbo and Lanczos
  kernels; whether Sky matching and the stack's rejection behave on such frames was not looked at.
  Siril's own advice for drizzled colour data is MAD clipping.
- The Channel block does not show the drizzle settings.
- Scale above 1 multiplies the size of every registered frame in the cache.

## What it would take

- A run on undersampled mono data and on a colour camera's mosaic frames, compared with interpolation.
- A flat port on Register for the weighting, if it proves worth it.
- A decision whether drizzle belongs on the Channel block as a shown setting.

## Documentation to update

- `tools/tool_app_register.md`: "Untested in the app".
- `workflows/calibration-and-stacking.md`, "Dithering"; `workflows/broadband-colour.md`, "One-shot colour".
