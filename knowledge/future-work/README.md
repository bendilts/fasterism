# Future work

Things the app does not support yet, found while the tool cards were written for the Siril tools. This
directory is for whoever develops the app, not for the assistant: nothing here is loaded as guidance. One file
per feature or workflow, each with the same four parts: what it would make possible, what is missing today,
what it would take, and which files of the knowledge base say today that it cannot be done and would have to
change.

Nearly everything under "missing today" was read from the code (`shared/src/tool/siril.ts`,
`shared/src/tool/sirilscript.ts`, `shared/src/tool/custom.ts`, `server/worker/`,
`shared/src/workflow/standard.ts`, `shared/src/execution/linearity.ts`). What was run says so. Confirm with a
run before building on the rest.

| File                                                           | In one line                                                                   |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [standard-workflow-settings.md](standard-workflow-settings.md) | What is still open in the standard blocks                                     |
| [one-shot-colour.md](one-shot-colour.md)                       | Colour cameras: the switches are there, no block uses them, nothing was tried |
| [drizzle.md](drizzle.md)                                       | Drizzle is an option of Register; untried, and CFA drizzle with it            |
| [mosaics.md](mosaics.md)                                       | Registration by plate solution, mosaics, frames with few stars in common      |
| [hdr.md](hdr.md)                                               | Merging long and short exposures for a core the long ones saturate            |
| [background.md](background.md)                                 | Background work Siril's command cannot do: placed samples, a model, a region  |

## Smaller items

- **Camera raw frames.** Files lists camera raw formats, and Calibrate, Register, Stack and Pick one frame (by
  stars) refuse anything but FITS ("convert it first"). No step converts. Siril's `convert` would do it on a
  set. Said in `tools/tool_app_files.md`, `tools/tool_app_calibrate.md`, `fixes/session-frames.md`,
  `workflows/calibration-and-stacking.md`.
- **The app's copy of the Siril configuration is made once.** Where StarNet and the star catalogues are is
  taken over from the user's Siril later too (where the copy names none); anything else set up there
  afterwards is not seen until the copy is removed and made again. A "copy again" in Settings › Siril would
  settle it. `fasterism/concepts.md`.
- **The assistant's `add` does not take the sensor's name** from the settings, as the editor does
  (`newStepUnder` in `shared/src/settings.ts`): a spectrophotometric calibration step or a Linear colour block
  added that way keeps the tool's default sensor until it is set inside. `tools/spcc.md`,
  `fasterism/standard-workflows.md`, the skill's first draft.
- **Resample and Binning drop a plate solution** (seen in Siril 1.4.4 on a test image; Crop, Rotation and
  Mirror keep it). A step after them that needs one fails until the image is solved again; the app could warn
  on the line. `tools/resample.md`, `tools/binxy.md`.
- **Demosaicing one image.** `debayer` exists only inside Calibrate, on a set. A mosaic made by Merge CFA
  channels, or a single raw frame, cannot be demosaiced by a step. `tools/merge_cfa.md`.
- **Tools Siril has that the app does not offer.** Among them: its bilateral filter (stops part-way in 1.4.4),
  manual colour calibration with a chosen background and white region (no commands), comet
  registration, star recomposition. `tools/epf.md`.
- **DeepSNR.** StarNet's authors keep a second script for Siril, DeepSNR.py, a neural-network denoiser run
  like StarNet.py (`pyscript DeepSNR.py --linear …`, free command line program `deepsnr` from
  starnetastro.com). No tool runs it yet: it would be a step of its own beside Denoise (NL-Bayes), told from a
  failed run the way Star removal is. `tools/starnet.md`.
- **Per-frame caching of a step over a set.** A step run over a set is one job with one cache key, made of the
  whole set: one frame added or changed runs every frame again. Said in `fasterism/concepts.md`.
- **The step editors.** The live pictures and previews named in `fasterism/concepts.md` were taken from
  `shared/src/tool/siril.ts`, `shared/src/tool/custom.ts` and `shared/src/tool/realpreview.ts`, not from a
  survey of the editor: which steps have an editor of their own wants checking against the editor once it is
  settled, and that section corrected.
