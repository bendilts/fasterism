---
guide: session-frames
title: The session's frames are not what a workflow expects
summary: Thumbnails, raw formats, stray flats, subs shot without tracking, two targets in one folder, a rotated camera, missing darks.
reviewed: false
sources:
  - knowledge/workflows/calibration-and-stacking.md
  - knowledge/fasterism/app-steps.md
  - knowledge/fasterism/standard-workflows.md
  - knowledge/tools/tool_app_stack.md
  - server/worker/ops_preprocess.py
  - server/src/assistant/frames.ts
---

Read this when `frames "<folder>"` shows something other than, per filter, one group of lights and one group
of flats, with darks in the library that match; when it warns about the pointing or names two objects; and
when Register cannot match the stars of a whole filter. Each entry: what is seen, what it is, what to do.

**Files with "no header keywords".** Usually not frames: some capture programs write a thumbnail (`…_thn.jpg`)
beside every `.fit`, and those count as image files. Look at the file names before calling them unreadable
frames or missing flats. Nothing to do: Select by header passes them over.

**The frames are camera raw files, TIFFs or anything but FITS.** Calibrate, Register and Stack take FITS
frames only, and the app has no step that converts. Say so before building: the frames have to be converted
outside the app (Siril itself does it) and the FITS copies put in the session folder.

**A filter's flats in two groups** (another exposure, or a few taken warm before the camera had cooled). The
small group is test frames. Mixed in, they spoil the master flat quietly. Leave them out before the first run:
on the Select by header that picks the flats inside that channel's block (`show --in <block>` finds it), add a
row to `where` ("Other keywords") with `EXPTIME` and the value of the good group **exactly as `frames` prints
it**. Numbers are compared by value, so a header's `2.4166660308838` is not matched by `2.4`. Tell the user;
never move or delete the files.

**More than one rotation angle in a night.** `frames` prints the camera angles of each object and filter
(from the rotator's header, or the angle a capture program writes into file names). Half a turn is a meridian flip and
harmless; anything else means the groups cover different sky. What follows from it, and what to do, is in
`calibration-and-stacking` ("A camera rotated during the night"): a reference picked from the largest group
with clean sky (Pick one frame by `name`, inside the block), a common area much smaller than the frame, and a
gradient that differs between the groups. Tell the user before building: they may prefer to leave a small
group out.

**Subs taken at dusk or dawn**, by their times: a bright, banded sky. If they are most of a channel, that
channel may come out with no signal (`empty-channel`). Say so early.

**More than one `OBJECT` in a folder, or one that is not the folder's target.** Never assume the folder is
right: a capture program often files a whole night under one folder while it moves between targets (often at
another camera angle too), and lights of two targets stacked together give a smeared, doubled master or fail
registration. Look at the pointing `frames` prints per object and filter. Centres more than a few arcminutes
apart, or another camera angle, are two targets, whatever the folder says: separate them by `OBJECT`, with a
row of `where` (`OBJECT` and the value exactly as `frames` prints it) on the lights' Select by header inside
each Channel block, and ask the user which target the workflow is for. The same centre and angle under two
names is one target whose `OBJECT` was left over from the last one (the header keeps the capture program's
last target until someone changes it): then the names may be stacked together, and the master, by the picture,
confirms it. Say which you did.

**Subs taken without tracking.** The mount stopped tracking (parked, lost power, hit a limit) and the camera
went on taking subs. Seen as: `frames` warns that the RA climbs at about the sidereal rate (15° an hour,
fewer arcminutes on the sky away from the equator) and gives the time range, or the pointing of a group
drifts steadily by far more than a dither; the subs' thumbnails (`…_thn.jpg`, `picture` of a Pick one frame)
show every star as a streak; and later, Register refuses every one of them ("Cannot perform star matching")
or Select subframes drops them for eccentricity. Nothing rescues them: lowering `starSigma` or `minPairs`
only lets trails register badly. Leave those subs out before the first run, by the time range `frames` gives:
rows of the block's Select subframes `overrides` (`name`, `keep` off), one per file, or another `where` row
where they differ by a header. Tell the user which subs and why. If a filter keeps none, or too few to stack
(see "Too few lights" below), that channel is gone for this session: change the palette to what is left
(SHO without SII → HOO; `narrowband`, `empty-channel`), say so, and offer to add the channel from another
night later.

**No darks in the library for the lights' exposure, gain or temperature.** The Channel block then subtracts no
dark ("No Dark frames fit" in its status line), and with no flats either its Calibrate step passes the lights
on as they are ("… frames passed on as they are"), so the master keeps the amp glow, hot pixels and
vignetting. Say what is missing (the exact exposure, gain and temperature to shoot); do not widen the
temperature tolerance past a few degrees to make something fit.

**Flats, but no dark-flats and no bias frames.** The block's "Calibrated flats" step then has no master and
passes the flats on with the camera's offset still in them; a master flat made of those overcorrects (bright
corners). Give that step a bias level inside the block (`biasLevel`: the camera's offset in its own units,
which the user knows or the flats' header says as `OFFSET`), or ask for bias frames. Say which you did.

**Flats there, but the block calibrated without them** (`status` warns that its flats' Select by header picked
none of the files, and that Calibrate ran "without flats"). The Select is filtering on something this session
lacks: a filter name spelled otherwise, or a `where` row brought by a copied workflow. Compare its settings
(`show --in <block>`) with what `frames` prints for the flats, and fix the row or remove it.

**No flats for a filter.** Leave that block's Flats input unconnected and say so: vignetting and dust will be
in the master, and gradient removal will have more to do (`uneven-sky`).

**Too few lights in a filter.** Under about a dozen, expect noise, and weak rejection. The block's stack
chooses its rejection by the number of frames (percentile clipping under six), so nothing need be set; with
two or three frames a trail cannot be rejected at all. Say so.

**A filter name the user's filters lack.** A block's Filter can only be set to one of the user's filters
(Settings page). Ask them to add it; do not set the steps inside by hand to get around it unasked.

**Frames with no `FILTER` at all** (a colour camera, a camera with no wheel). The block's Select by header
steps look for a filter: empty their `filter` inside the block (`set` with `in`), which a filter choice cannot
do from outside. Say that you did.
