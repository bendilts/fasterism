# Generating

Select one or more steps and press **Generate** in the top bar. A selected step becomes one **generation**: a
request to produce that step's output, with everything it needs on the way. Several are queued in reading
order (column by column) and run one after another, or as many at once as steps may run ("Steps at once"
([engine.md](engine.md))). A selected composite step means everything inside it.

**The fewest generations** that do all the selected steps are queued (`coveringTargets` in
`shared/src/execution/plan.ts`, by the plans the server would make): a selected step that another selected one
reads, however far before it, is generated on the way to that one and is not queued by itself, so two steps of
one chain are one generation, of the later. A composite step is left out only when everything inside it leads
to the other selected steps. The button still counts the selected steps, and its tooltip says how many
generations they make. One difference from asking for a step by itself: the files of a step that was cached
and then let go to keep the cache small are made again only where a step that has to run needs them
("A record without its files" ([engine.md](engine.md))).

**All**, next to it, generates everything without a selection: every step at the top of the document that
nothing else reads (the last steps: a JPEG, a TIFF, a write-up), each with all that leads to it. It works from
wherever the canvas is, the inside of a composite included, so the final picture can be made again without
leaving it.

The **execution history** (the last button of the editor's toolbar, which counts the generations queued or
running; generating does not open it, and it takes the place of the workflow history if that is open) lists
the generations, newest on top, each as a card (`web/src/app/execution/`): the step asked for, its state and
total time, and the flat list of the steps done to get there, each with its time, its status line
("86 of 131 frames registered") and a dot for its status:

| dot | status |
|-----|--------|
| empty ring | not started (also what is left after a step failed) |
| pulsing, blue | working |
| green ring | completed from cache |
| green | completed |
| dash | skipped: nothing arrived on an input it needs (see "Empty inputs" ([tools.md](tools.md))) |
| red | error, with the message |

**Hide cached** and **Hide skipped**, at the top of the history, leave the steps done from the cache and those
skipped out of every card's list, which then says how many it leaves out ("4 from cache and 1 skipped not
shown"); its summary still counts them. Both are on to begin with, so a card lists what was worked on and what
is still to be (`hideCached` and `hideSkipped` of `Generations`, for as long as the page is open).

A card is open of itself only while its generation runs: queued, or once it has finished, it is folded to one
row (the step asked for and the workflow it is of, its state and time), which a click opens, and a second
folds again. The workflow's name, on a line of its own under the step's, is a link that opens the workflow:
the editor sends where the workflow is in the library with what it asks to generate (`file` of GenerateRequest,
as does the assistant's `generate`), and the server keeps it with each generation
(`Generation.file`). A generation asked for without it shows only the name. The link is where the workflow was
then: one moved since leads to nothing.

**Going to a step.** Where the card knows the workflow (`Generation.file`), the dot of each of its steps is a
button that shows that step: the workflow is opened if another is on the canvas (`GoToStep` in
`web/src/app/workflow/go-to-step.ts` holds what was asked for until the editor has it open), the composites the
step is inside of are entered (its `id` is their ids and its own), and the step is selected and put at actual
size in the middle of the window, or, where it is taller than the window less 16 pixels above and below, with
its top 16 pixels below the window's (`showStep` in `editor.ts`). A step that is no longer there changes
nothing but the workflow that is open.

**On the canvas**, the dot in a step's title bar says whether the step is generated *as it is now*
(`web/src/app/execution/step-statuses.ts`):

| dot | the step |
|-----|----------|
| grey | has not been attempted as it is now: never, or it or something upstream of it was edited since |
| blue ring | is waiting in a generation |
| pulsing, blue | is being worked on |
| green | was generated (from cache or not) |
| dash | was skipped |
| red | failed, with the message |

Under its ports a step also shows **what its last run gave**, as long as that run was of the step as it is now
(so an edit takes it off again, and undoing the edit brings it back): its status line
("86 of 131 frames registered", why it was skipped, or in red why it failed), cut to one line and whole in its
tooltip, and under that a picture of the image it gave, at one fixed height. A step of a Siril tool that ran
mostly has no status line: Siril's commands report nothing the app keeps but what they print, which is the
step's log. Two kinds say what they found: a colour calibration ("64 stars: red × 1.000, green × 0.774, blue ×
0.658", picked out of what Siril printed) and a generalised hyperbolic stretch with its automatic settings
("symmetry point 0.000187 (the sky), strength 8.212: the sky to 0.25", or "black point 0.000455, 2.8 σ
below the sky"): "What a run measured" ([engine.md](engine.md)). A picture that was stretched for the screen, its image being linear, says "Linear" in a tag on its upper
right corner, and beside its heading when it is shown large (the port is in `stretched` of the step's record:
see "Pictures" ([engine.md](engine.md))). A picture of an image that the step blew or crushed says so in a tag
on its lower right corner ("Crushed 2.1 % (was 0 %)"), which takes no room: the health of the image
(`shared/src/picture/health.ts`, the numbers and limits said under the live pictures:
"The health of the result" ([editor.md](editor.md))) as the server works it out from what it keeps beside the
picture ("The real values" ([engine.md](engine.md)); `PictureHealth` asks once for a picture), held against
the images the step's result is made of (`StepStatuses.madeOf`: what arrives on every input that is not beside
the image, of a composite on its own ports; the most any of them has). So only the step that did the damage
says so, not every step after it, and a step with nothing to hold it against (files, a stack with its black
borders) blames nobody. It is said of the step's first picture only, and not of a mask a step makes
(`makesMask`), black and white as it is meant to be. Shown large, the picture has all of it beside its
heading: blown, crushed, and of a stretched image its sky and its subject. `shownOn` in `plan.ts` says what
that is for each kind of step, and `StepStatuses.shown` finds it:

| step | status lines | picture |
|------|--------------|---------|
| a composite | the line of every step connected to a Status to display step inside it | the image connected to its (first) Image to display step, else the image leaving through its only Output |
| an Image to display step | none | the image connected to it |
| a Status to display step | the line of every step connected to it | none |
| an Input or Output step | none | the image passing through it, if it is one image |
| any other step | its own | its first output that is one image |

A step with nothing to show (never generated as it is now, a set of files, no line) is no bigger than before.
A step that gave an image on more than one output (the starless image and the stars, the three channels of an
extraction) shows the first, with the outputs' names in a row under it to show another's picture in its place
(`StepDisplay.pictures`; how the step is looked at, not an edit).

A click on the picture shows it large, in a dialog over the page (`PictureModal`,
`web/src/app/modal/picture-modal.ts`): the bigger picture of the image (2048 pixels, made along with the small
one), with a switch for one at the image's own size, which is made when it is first asked for, and the arrow
keys go on to the picture of the step before or after along the lines.

**The mask over the image.** A step with a line to its mask port (`in_mask`) has a switch on the lower right
corner of its picture (or of the room for one) that puts, in the picture's place, the image arriving at the
step with the mask arriving laid over it: red where the mask keeps the step off the image (the mask is black
there, or white with the step's "Invert mask" on). It is the image arriving and not the one the step gave, so
it is there before the step is generated, which is when a mask the wrong way round is cheapest to find; the
switch cannot be used (and says why) until the steps that give the image and the mask are generated as they
are now. It is a blend in the browser of the two small pictures (`web/src/app/workflow/mask/`: `overlay.ts` is
the arithmetic, `overlayMask` of an image and a mask in a colour, at an opacity, the mask inverted or not and
brought to the image's size; `MaskOverlay`, `<app-mask-overlay>`, loads two pictures and draws that, for any
step that wants to show a mask on its image). Like the selection it is how the step is looked at, not part of
the workflow: no edit, nothing to undo. Being made of the pictures, it shows a mask the workflow takes for
linear brighter than it is, if its picture was stretched for the screen (the switch's tooltip says when that
may be).

**Invert mask.** Every tool with a mask port has the setting "Invert mask" (`invertMask`,
`shared/src/tool/mask.ts`), written into its definition beside the port: one mask then serves two steps both
ways (protect the stars here, work only on them there) with no Invert step between. It is no setting of what
the step runs, which never sees the mask: the worker blends the step's result with the image that arrived
through the mask ("A mask" ([engine.md](engine.md))), and is told beside the settings to use it the other way
round: a job carries `maskInverted: true` (`maskJob` in `runners.ts`). The real preview is told it the same
way, and the live pictures that apply the arriving mask (`throughMask(…, inverted)` in
`web/src/app/workflow/steps/masked.ts`) and the overlay above follow it. The setting is shown by the step's
frame, under its picture, while a line ends on the mask port, so it is there whatever body the step has; no
body shows it itself, and the essentials-first layout keeps it apart (`Arrangement.mask`, with the condition
that the port is connected; `withoutMaskInversion` for a body that lists settings itself). It is promoted to a
composite like any setting. Turned on, the step is another step, generated anew.

A **JPEG** step turns the image it is given into a JPEG at full size, as it is: nothing stretched or
resampled, its values from black to white spread over 8 bits, with a colour profile in the file (sRGB for a
colour image, a grey profile with sRGB's tone curve for a grey one: `server/worker/ops_export.py`). Its one
setting besides the file name is the quality. The step gives the JPEG on its output, like any step gives its
file. Nothing is written outside the cache: once the step is generated as it is now, its **Download** button
hands the browser the file itself, named after the step's file name setting or else the workflow's title
(`jpegFileName` in `shared/src/tool/custom.ts`).

A **TIFF** step does the same with a TIFF, for a program that takes the image from here (Photoshop, for a
print): at full size, 16-bit integers or 8-bit (its one setting besides the file name), not compressed, with
the same colour profile in it. Its **Download** button names the file by `tiffFileName`. The engine makes its
pictures of FITS files ("Pictures" ([engine.md](engine.md))), so neither step has a picture of the file it
gave: the image arriving is on the step before.

**The write-up.** A **Write-up** step gives an account of the image connected to it (the finished image, or
the JPEG of it), for a post: what was captured, with what, and what was done to it, without a single
parameter. It is made from the workflow itself and the headers of the frames
(`shared/src/execution/writeup.ts`, which says what is in it and what is left out), so it is true to the run
that made the picture. It gives one file, `writeup.json`: the text as `markdown`, the same as `html`, and the
`facts` both were made from (frames, exposures and nights per filter, calibration frames, camera, the steps).
The processing is a line for each branch of the graph (each channel, the channels combined, the parts of a
star separation); a step is said by what it does with the settings it has (a step of a Siril tool whose
settings give Siril nothing to run is not said at all, nor is one that only shows the picture another way up:
a mirroring, a rotation by quarter turns), a composite of Pixel math by its name (of Pixel math alone, or with
the steps that only make what its expressions read: a blur, the channels apart, a mask), and a
Pixel math step by the name it was given, so a user's own expressions read as what they are for
("remove noise stars (pixel math)"). A part of a star separation is one line whatever joins it on the way (a
luminance combined with the starless colour image), and no two lines are called the same. Stars that the
stretches of the starless image carry along on their Stars ports are still the stars' part: their line says
"stretched with the starless image" once, and the blend that puts them back says "stars added back". Stars
taken from a star removal without its starless image, with the steps only they are made by, are a line of
their own wherever that is ("Stars (from Hα)"), and stars given to a stretch that nothing takes on are not
said. The line is kept short so that channels that took the same steps read as one: stretches of the
generalised hyperbolic stretch tool one after the other are said once, a gradient correction against a sky
survey does not name the survey, and a channel extraction that only Pixel math reads is part of the Pixel
math. A
gradient correction against another image says which channel's ("against the L image"), and frames weighed
by a subframe selection's weights are said so once, by the stack. A night is the date of its evening, from the site's longitude in the
headers, not the UTC date. The step's settings are the lines no header carries: a title (else the workflow's
title, else the frames' OBJECT; a catalogue number there is added to a title that does not say it), telescope,
mount, closing notes. The last three are the same for most images, so the Settings page has a default for each
(Write-up tab), which a step says for a line it leaves empty (`writeupDefaultsUsed` in `runners.ts`: only the
defaults a step uses are part of what it is, so a change to one that the step has a line of its own for runs
nothing again). Once it is generated as it is now, the step shows the account as it will look, with
**Copy rich text** (HTML and plain text together, so an editor that takes headings and lists keeps them) and
**Copy Markdown** (`steps/writeup-step.ts`). It is made in Node, by its runner, and needs no worker. An
account named after the workflow is made again under the new name the next time it is generated after a
rename; until then the step shows the old one.

A step is known by its **fingerprint** (`shared/src/execution/fingerprint.ts`): its tool, the tool's version
and its revision in this app, its settings, and the fingerprints of the steps that feed each input. So an edit
to a step, or to anything upstream of it, gives it another fingerprint, and nothing else does (a name, a
place, what is downstream, but a line from an output the step makes only for a line: "Extra outputs"
([engine.md](engine.md))); undoing the edit gives it the old one back. A setting a tool gains after steps of
it were made can be left out of what identifies a step while it holds the value that does what those steps did
(`keyedParams`, `GAINED_SETTINGS`: none so far). The server remembers how the last attempt at each fingerprint
ended, in `<home directory>/.fasterism/statuses.json` (`server/src/engine/statuses.ts`), so this outlives
the history and the server: the editor asks about the fingerprints of the workflow it shows
(`POST /api/steps/statuses`) when one is opened and when an edit makes new ones, and takes the rest from the
generations as they are sent. A composite step shows the status of everything inside it together (grey as long
as some of it is not generated), an Input or Output step that of what it leads to: what generating that step
would ask for.

A queued or running generation has a Cancel button, which stops it where it is: between two steps, in the
middle of hashing or reading the headers of a night of frames (no further file is started on), and in the
worker (the processes of its job are killed, Siril among them). **Clear** forgets the finished ones. All of
this state is the server's: the page shows what it is sent (`GET /api/generations/events`, a server-sent event
stream: everything on connecting, then each change), so reloading the page, or opening a second one, shows the
same history, a running generation included. It is kept in memory: restarting the server empties it (the cache
stays).

| route | what |
|-------|------|
| `POST /api/generations` | `{ workflow, targets, rerun?, file? }`: queues one generation per target (a path: the composites a step is inside of, then the step). The workflow travels with the request, so what runs is the workflow as it was then. The steps of `rerun` (paths too; a composite is every step inside it) are run again even if cached, their entries replaced: for a runner whose code changed |
| `GET /api/generations` | all of them, newest first; `DELETE` forgets the finished ones |
| `POST /api/generations/cancel` | `{ id }` |
| `GET /api/generations/events` | the event stream |
| `POST /api/steps/statuses` | `{ fingerprints }`: how the last attempt at each of those steps ended, for those that have one: status, status line, the ids of the pictures of its images by output port, the id of its outputs, and what it measured (`results`, see "What a run measured" ([engine.md](engine.md))) |
| `GET /api/pictures/<id>` | one of those pictures, a JPEG. The id is the content hash of the image, so the answer never changes and the browser keeps it. `/api/pictures/<id>/large` is the bigger one of the same, `/full` one at the image's own size, made when it is first asked for, and `/size` the size of the image itself in pixels, `{ width, height }`. `/values`, `/histogram` and `/statistics` there are the real values kept with the picture, for the step editors, and `/health` the health of the image worked out from them (see "The real values" ([engine.md](engine.md)); 404 for a picture that has none of it) |
| `POST /api/pictures/open` | `{ picture }`: shows the image a picture is of in Siril (see "Open in Siril"); answers `{ name }`, the file's name, once Siril has been started with it; 404 when the image is no longer kept, 502 when Siril could not be started |
| `GET /api/frames?from=<outputs id>/<port>` | the frames that those outputs gave together (`from` once per output), each once and in the order of their positions in the set: `{ frames: [{ name, picture, hash }] }` (`hash`: the frame's content hash). It is what the Pick one frame step shows to choose a frame from. 404 once the cache no longer has one of the outputs |
| `GET /api/frames/<outputs id>/<port>/<hash>` | the small picture of one of those frames, a JPEG, made by the worker the first time it is asked for (the engine makes pictures of single images only as it goes) and kept with the other pictures |
| `GET /api/steps/log?id=` | what Siril and the other programs printed while the worker did a step (the id is the `log` of the step, see `stepLogUrl`); 404 when it is no longer kept |
| `GET /api/outputs/<id>/<port>` | the one file a step gave on that output, whole, as the cache keeps it: a FITS image plain as the step wrote it, or compact once the compactor has come to it where the setting `cache.imageFiles` says compact (a compact one is a tile-compressed FITS file, which Siril, astropy and DS9 read as any other: "Compact image files" ([engine.md](engine.md))). The id is the `outputs` of the step in a generation or in its status (its cache key and when the entry was written); 404 when the cache no longer has it |
| `POST /api/previews` | `{ workflow, target, region, session, frame? }`: a real preview of one step (see "Real previews" ([engine.md](engine.md))): the step's own operation run on `region` of the image arriving, `{ kind: "crop", left, top, right, bottom }` in pixels of the image or `{ kind: "reduced", size }`. Answers when it is done with `{ status: "done", id, pictures: [{ name, label, url, values? }], width, height, imageWidth, imageHeight, factor, linear, message, cached }`, or with `{ status: "abandoned" }` when a later request of the same `session` took its place; 400 for a step that has none, 409 with what is missing when what it reads is not generated as it is now, 502 with the worker's reason |
| `POST /api/previews/abandon` | `{ session, stop? }`: nobody waits for that session's preview any more; with `stop`, one that the worker is on is ended (its processes are killed) |
| `GET /api/previews/<id>/<name>.jpg` | a picture of a preview (`before`, `after`, or another its tool's entry names): the id is made of everything it depends on, so the answer never changes |
| `GET /api/previews/<id>/<name>.values` | the real values of that picture, for a tool whose entry says `values` (the picture's `values` in the answer): binary, as `decodeValues` reads it |
| `POST /api/regions/statistics` | `{ from: [{ outputs, port }], hash, box: { left, top, right, bottom } }`: the median, MAD and mean (with the minimum and maximum) of each channel of a rectangle of one image at its full size, the image named by the outputs it arrives from and its content hash (the id of its picture). Answers `{ width, height, box, step, channels }`: the image's size, the rectangle measured (what of it is on the image) and every how many pixels each way one was taken (1 up to about a million pixels). 400 for a request that is not one, 404 once the cache no longer has the image, 502 with the worker's reason |
| `GET /api/regions/values/<id>/<left>,<top>,<right>,<bottom>,<most>` | the pixels of a rectangle of the image a picture is of, at the image's own size, for the live pictures' zoom (`regionValuesUrl`): binary, as `decodeValues` reads it |

## Open in Siril

The dialog a step's picture is shown large in (a click on the picture: PictureModal) has an **Open in Siril**
button in its heading. It shows the image that picture is of in Siril itself, the application with its
windows, to look at it closely or to try things on it by hand: the output the step's picture shows (of a step
with several, the one chosen under it), of the set a step is run over its first image, whichever resolution
the dialog shows. Going on to the step before or after in the dialog, the button opens that step's image.

The button asks the server (`POST /api/pictures/open`, `{ picture }`, the picture's id: the content hash of
the image). The image is there already, so nothing is generated: the server finds the file the picture was
made from (`pictureSource`, or else the cache's file of that hash) and starts the user's own Siril with it
(`SirilOpener` in `server/src/engine/open.ts`): the application beside the command line program the settings
name, with the user's own preferences, on macOS through `open -a`. The file is the one the engine keeps: a
file of the cache, or a frame of the user's own. Nothing is copied, so it is for looking and trying, not for
saving over.

**Nothing comes back** from Siril: what is settled on there is set on the steps here, by hand. The dialog says
so beside the button once Siril has been started (`OpenInSiril` in `web/src/app/workflow/open-in-siril.ts`,
a note by picture), and says why when it could not be (the image is no longer kept; Siril could not be
started).
