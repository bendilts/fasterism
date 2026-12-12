# Changelog

What changed in each version of Fasterism, newest first, for the people who use it. Versions follow
[semantic versioning](https://semver.org/): while the first number is 0, the second is raised for new features
and the third for fixes.

## 0.5.0 (2026-12-12)

### Reduce stars

- **The reduced stars come out by themselves**, on a new output, Reduced stars: the stars made smaller, in the
  colour asked for, without the nebula. Into the Stars input of a stretch of the starless image, they are
  carried through that stretch and put back with Blend images. Every Reduce stars step runs once more the next
  time it is generated.
- **StarXTerminator can do the separation.** "Separate the stars with" chooses between StarNet and RC Astro's
  StarXTerminator; everything after the separation is the same.

### Fixes and warnings

- **A step given a JPEG or PNG no longer gives a black image.** Siril saved what it made of such a picture in the
  picture's 8 bits, which left nothing of it. A step that already ran this way stays black until it is run
  again ("Run again" on the step).
- **A JPEG brought to a step that works on its image is a warning**, on the line and on the step: a JPEG has lost
  detail to its compression, so the processing belongs before it.

## 0.4.1 (2026-12-11)

### The write-up

- **Channels that took the same steps are one line.** Generalised hyperbolic stretch steps one after the other
  (a black point, a stretch, a contrast pass) are said once, and a gradient correction against a sky survey no
  longer names the survey, which differed by the filter and kept the channels' lines apart.
- **Stars taken from one channel are a line of their own** ("Stars (from Hα)"), with the steps only they went
  through, and the blend that puts them back says "stars added back". Stars carried through the stretches of a
  starless image stay the stars' line, which says "stretched with the starless image" once.
- **Less is said twice, or at all.** A star removal whose stars nothing uses is a removal, not a separation; a
  channel extraction that only Pixel math reads is part of the Pixel math, as are the blurs, channels and masks
  inside a composite of Pixel math, which is said by its name; a mirroring or a rotation by quarter turns is
  not said; the weighting of a subframe selection is said once, by the stack; a gradient correction against
  another image says which channel's.

### Stretches

- **The result's histogram is enlarged with the arriving one**, in the Histogram transformation and the
  Generalised hyperbolic stretch: it shows the levels in sight and where the curve puts them, so a channel
  stretched alone can be compared with those left as they are.

## 0.4.0 (2026-12-07)

### Combinations

- **A missing channel is black.** Channel combination no longer needs an image on each of R, G and B, and LRGB
  combination no longer needs all three beside its luminance: a channel with nothing connected is taken as
  black, so two channels make a picture. A weight of 0 gives a black channel too, where the step failed before.

### Live pictures

- **"Live picture of" goes through a Channel combination.** A stretch of one channel can be set on the
  combined picture, or on a step after it, and the combination's own picture can be switched to a later step.
- **And through a Pixel math of several images**, whichever of its images is the one that changes.
- **A Background neutralization along the way measures its sky** in what the step before it gives, where it
  said to generate that step first.
- **The list offers only what can be drawn.** A step that needs the whole image arriving (Flatten large
  scales, Saturation with a background factor, a formula with a statistic) starts the drawing where it can, and
  the steps past it are not offered where it cannot.

### Fixes

- **Tidy keeps each channel in its lane.** After a step that carries several channels (a common crop), each
  channel's steps go on in that channel's own lane, and a lane is placed under every step above it in its
  columns, not the nearest alone.

## 0.3.4 (2026-12-05)

- **Three icons are drawn again.** "Show more" and "Show less" on a step, and one other, showed the icon's name
  in letters since 0.3.3: they were left out of the smaller icon font.

## 0.3.3 (2026-12-05)

- The app carries only the icons it uses: its icon font is 12 kB where it was half a megabyte, which matters to
  whoever opens a shared workflow in the viewer on fasterism.com.

## 0.3.2 (2026-12-05)

- **A composite step shown alone does not enlarge its picture.** In the viewer of one composite step, a click on
  the step's picture opened it large in a frame only as large as the step, which broke the view. The picture
  there is no longer clickable.

## 0.3.1 (2026-12-05)

- **The viewer draws every line.** A line that turns on its way from one step to another was not drawn in the
  viewer of a shared workflow: only the straight ones were. The editor itself was not affected.

## 0.3.0 (2026-12-05)

### The viewer

- The viewer can show one composite step from outside, alone: the step as it stands on a canvas, with its ports,
  the settings it shows and its picture, at its own size, with no zoom and no help. fasterism.com shows a
  published composite this way, at the top of its page and in its list.
- It can be told to be light or dark whatever the browser prefers, and in a frame the step stands on the page's
  own background.

## 0.2.0 (2026-12-04)

### Composites

- **Drop a composite to install it.** A `.composite` file dropped anywhere on Fasterism's window, whatever page
  is showing, is added to your composites. A dialog then says what was installed and how to use it: add a step,
  and pick it under "Your composites". A file with the name of a composite you have asks before it replaces it.
  This is how a composite downloaded from fasterism.com is added.
- **A composite says when to use it.** Each of your composites can carry a text of your own: what it is for,
  what to connect to it, which settings matter. "Save composite for re-use" asks for it with the name (so it now
  always opens its dialog); the Composites tab of the start page shows it beside each composite, and **Notes**
  changes it. It is kept in the composite's file, so it goes with the composite when you give it to someone,
  and one you install comes with its author's words.
- **The assistant goes by those words.** Claude reads what each of your composites says when it starts, and
  uses a composite where its words fit the work. When it saves a composite for you, it can write them.

### The viewer

- The viewer can show one composite of a shared workflow and nothing around it, which is how fasterism.com shows
  a published composite: its steps as the workflow ran them, with every setting and picture.

## 0.1.0 (2026-12-04)

### Sharing a workflow

- **Share this workflow…** (in the menu, while a workflow is open) makes one `.fasterism` file of the workflow:
  every step and setting, the picture and the numbers of every step, the finished JPEG, the write-up, and the
  masters its processing starts from. The frames stay behind, so a night's work of tens of gigabytes is shared
  as roughly a hundred megabytes. The dialog says what goes into the file and how big it will be before it is
  downloaded. Nothing is generated to share: generate the workflow first.
- **Import a shared workflow…** (in the menu) adds such a file to your workflows. The steps up to the masters
  come as they were run: they show their pictures, status and settings, say "Shared", and cannot be changed,
  deleted or run again, since their frames are not there. Everything after the masters is yours to change and
  generate. A composite that holds such steps still opens, and shows their settings disabled with why.
- **Masters fetched when they are needed.** A workflow downloaded from fasterism.com is a few megabytes: it comes
  without its masters, and each is fetched from the site the first time a step needs it, and checked against
  the workflow before it is used. The step says how far the download is.
- The folders of your frames are left out of a shared workflow: where you keep them is nobody else's to know.
- What came with an imported workflow is removed once the workflow is deleted from the trash, and is no part of
  the cache: "Clear cache" does not touch it.

### The viewer

- A read-only build of the editor (`npm run build:viewer -w web`), which fasterism.com shows shared workflows
  with: the whole workflow fitted to the height of its window, composites that open, pictures that enlarge, the
  write-up's text on its step, and a setting's help wherever the pointer rests on its name. It has no server
  behind it and nothing in it can be changed.

### Changed

- **Separate stars is now Reduce stars**, and is found under Stars, not Masks. Workflows that use it open as
  before.
- A step's rename keeps everything else the step carries.

### For developers

- `docs/sharing.md` describes the shared file, importing, the steps that came with a shared workflow, files
  fetched when they are needed, and the viewer.
- The website keeps a built copy of the viewer: after a change to a tool, a step or the editor, build it again
  there (`npm run viewer` in the website's repository) and release the site (see `CLAUDE.md`).
