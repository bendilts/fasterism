---
guide: trail
title: A trail or blemish survives stacking
summary: A faint satellite or plane trail left in a master - finding the one sub it is in, and leaving that out.
reviewed: false
sources:
  - knowledge/workflows/diagnosing-problems.md
  - knowledge/tools/tool_app_stack.md
  - server/src/engine/engine.ts
  - server/worker/ops_preprocess.py
---

Read this when a master, or the final image, shows a straight faint line or a blemish that the stack should
have rejected.

**A bright trail that survives means rejection is not biting.** Look at the Stack step's status line: next to
nothing rejected high. Then, on that step: more frames if there are any to add; or a `rejection` chosen by
hand in place of `auto`, with a lower high limit (Winsorized at a `sigmaHigh` of 2.5, then 2; the Stack card
has what each algorithm's limits are). Sky levels that differ between subs defeat rejection too: Local
normalization before the stack, or the stack's own `normalization`. The step's "High rejection map" output,
once a line leaves it, shows where pixels were thrown out: a trail that was caught is a line in it.

**A faint trail in one sub** is below any per-pixel rejection: the only cure is to leave that sub out.

1. **Find which channel** it is in: `picture --large` of each channel's master.
2. **Find the sub.** The registered subs are files in the cache: in `<home directory>/.fasterism/cache/
   <key>/files/`, where the key is the Registered step's outputs id (from `status`) up to its dot. They are
   32-bit FITS files. In each sub, measure the mean along the trail's path, against the same measure on
   parallel lines beside it. Compare means, not maxima: the brightest of a few pixels reads high on pure
   noise, and every sub then looks guilty.
3. **Check every channel's subs** before concluding: a trail seen in the colour image can come from any.
4. **Give the user the file name** to look at and leave out (the Select subframes step's table drops a frame
   by hand; or the file moved out of the folder). Never delete raw frames unasked, and if they ask, say that
   `rm` does not use the Trash.
