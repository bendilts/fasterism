# Standard workflows: what is still open

Found while the knowledge base was written for the Siril tools (`shared/src/workflow/standard.ts`). The
knowledge base describes each block as it is (`fasterism/standard-workflows.md`); these are the points it
has to work around, or could not check.

| What | Why it is not done, or what it would take |
| --- | --- |
| The Linear blocks fail at BlurXTerminator where RC Astro's tool is not installed or licensed, and the blocks are offered all the same (read from `server/worker/ops_external.py`) | Variants of the two blocks with Siril's own tools, or the two steps skipped with a note when the tool is missing |
| A registration reference better than "most stars among twelve arbitrary subs" | Register's own two passes choose by stars and FWHM over the whole set, but only without a reference connected, and every channel must share one. A step that picks by Select subframes' measurements would do it |
| A colour-camera Channel block | [one-shot-colour.md](one-shot-colour.md) |
| The Linear blocks' Background model is a plane | On purpose (it cannot take nebulosity for sky); a gradient it leaves in is a setting of the block. On real data (masters whose flats left brighter corners) a plane left the corners in, which a stretch makes glows of: the Starless gradient removal block's spline on masked sky took them out |

Seen with Siril 1.4.4 on small synthetic frames, outside the app, while these were looked into: noise
weighting is dropped without normalization; percentile and ESD rejection refuse limits above 1; crop, rotation
and mirror keep a plate solution, resample and binning drop it. The stack and the blocks have since been
changed for the first two. Not run on real data: every block after the conversion.

## Documentation to update

- `fasterism/standard-workflows.md`: the Linear blocks without RC Astro's tool, the registration
  reference, "One-shot colour".
- `tools/tool_app_blurxterminator.md`, `tools/tool_app_noisexterminator.md`: what they say of the standard
  blocks.
