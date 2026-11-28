# One-shot-colour preprocessing

## What it would make possible

Taking the subs of a colour camera from raw frames to a colour master inside the app with a ready-made block,
and dual-band narrowband from a colour camera.

## Missing today

- The pieces exist and were not tried on colour data: Calibrate has `cfa`, `debayer`, `equalizeCfa` and
  `fixXtrans`, passed to Siril as they are; Extract Hα, Extract Hα and OIII, Extract green and Split CFA
  channels run over a set of mosaic frames; Register and Stack take colour frames.
- The Channel block sets none of it, and its Select by header steps look for a `FILTER` a colour camera's
  frames may not have (a filter choice cannot be set to "any").
- The Linear colour block takes three mono channels; there is no linear block for a colour master.
- Select subframes and Sky matching measure a colour frame on the mean of its channels or channel by
  channel; neither was run on debayered frames. Select subframes on mosaic frames (before `debayer`) was not
  considered.
- Cosmetic correction's `cfa` and Background extraction on mosaic frames (Siril supports Bayer patterns) are
  offered and untried.
- A dual-band channel needs the split (two sets out of one calibrated set) inside the chain, which one Channel
  block cannot do: it has one set of frames to register and stack.
- Merge CFA channels takes four single images: a split set cannot be merged back frame by frame (sets have no
  order).

## What it would take

- A "Colour channel" standard block: calibrate as a mosaic and demosaic, select, register, normalize, stack.
- A linear block for a colour master: the Linear colour block without its combination step.
- A "Dual-band channel" block: calibrate as a mosaic, extract, then two register-and-stack lanes on one
  reference.
- A run of each on real colour-camera data, and of CFA drizzle ([drizzle.md](drizzle.md)).

## Documentation to update

- `fasterism/standard-workflows.md`, "One-shot colour".
- `workflows/broadband-colour.md` and `workflows/narrowband.md`, the one-shot-colour and dual-band sections.
- `tools/tool_app_calibrate.md`, `tools/extract_Ha.md`, `tools/extract_HaOIII.md`, `tools/extract_Green.md`,
  `tools/split_cfa.md`, `tools/merge_cfa.md`, `tools/find_cosme.md`: every "not tried on real colour-camera
  data".
