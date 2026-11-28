---
guide: empty-channel
title: A channel has no signal
summary: A master that is noise and gradient with no subject in it - how to tell, and changing a three-channel palette to two channels.
reviewed: false
sources:
  - knowledge/workflows/narrowband.md
  - knowledge/tools/rgbcomp.md
  - knowledge/tools/rmgreen.md
  - knowledge/tools/linear_match.md
---

Read this when one channel's master shows no subject: in `measure`, its brightest blocks stand no higher above
its sky than a noise or two, where the strongest channel's stand many times that; in the picture, the target
cannot be made out. Usual causes: a thin stack, cloud, or subs taken at dusk (`session-frames`). OIII is the
usual victim.

Combined into a three-colour palette, that channel adds only blotches of its colour, and no gradient work
removes them: there is nothing under them. Linear match makes it worse, lifting the noise to the strong
channel's level. **Tell the user and propose two channels**; do not deliver the three-colour image as the
result, and do not drop the channel unasked when they asked for that palette.

**What to offer.** With Hα and SII left: HSS (Hα on red, SII on green and blue: a red nebula) or HHS (Hα on
red and green, SII on blue: gold). With Hα and OIII: HOO. `narrowband` has the palettes.

**What changes with it**, as one save the user can read in the history:

1. Remove the dead channel's steps: its Channel block, its slot of the Common crop, its gradient removal,
   Linear channel block and Linear match, and the frame around them (`unframe`).
2. Rewire Channel combination: one master on two of `in_r`, `in_g`, `in_b`. Rename the step and its frame for
   the palette.
3. Anything that read all three channels (a composite that compares them, a Pixel math): take the dead channel
   out of its expression and its inputs, in this workflow's copy only. A saved composite of the user's is not
   changed.
4. Remove green noise goes where two inputs are the same channel: there is no green cast to take out, and it
   would only pull green below blue and tint. Say that you removed it.
5. The stretch was tuned on other colours: check it again from the first pass (`stretch`).

The raw frames stay where they are. Say what the channel would need to be usable (how many more subs, taken in
a dark sky), so the user can add them another night and put the channel back from the workflow's history.
