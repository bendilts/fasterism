---
name: fasterism-workflows
description: Build, change, run and check a Fasterism workflow (the node graphs of Siril processing steps this app edits and runs) for the user - add, connect, configure, group, rearrange or remove steps, put together a whole processing chain from their saved composites and the standard ones, generate steps and look at what they gave - through the running app, so the change shows live in their browser. Use whenever the user asks for help with a workflow, a step, a tool's settings, a processing chain or a failing or disappointing result in Fasterism. Not for changing the app's own source code.
---

# Working on Fasterism workflows

The user edits workflows in the browser; you edit the same workflows through the same server, at the same
time. Everything goes through one command, run from the repository root:

```
node server/src/assistant/main.ts <command> …
```

It talks to the running app (`http://localhost:7400`; `--server <url>` or `FASTERISM_URL` for another
address). If it says the app is not answering (exit status 3), ask the user to start it (`npm run serve`); do
not start it yourself unless asked.

To save typing, define a shell **function** in each command you run, `sb() { node server/src/assistant/main.ts
"$@"; }`, and call `sb show …`. Not a variable holding the command line (`R="node …"; $R show`): zsh, the
shell on a Mac, takes the whole text as one program name and fails.

**Never write a `.workflow` file, and never call the save API yourself.** A change made any other way than
`apply` skips the checks below.

## The loop: read, then change what you read

1. `show "<path>"` prints the workflow as an outline and its **revision**.
2. Decide the change from that outline, not from memory of an earlier one.
3. `apply "<path>" --base <that revision> --label "<what this does>"` with a list of operations.
4. The answer names the new revision. That is the `--base` of your next `apply`, **only if you have nothing
   new to learn first**; when in doubt, `show` again.

`--base` is the point of the whole arrangement. The user may be changing the workflow while you think. If it
is at another revision when you apply, nothing is saved and the exit status is 2: `show` it again, look at
what they did, and redo what is still wanted on top of that. Do not repeat the same operations blindly: ids
may have changed, and what you were about to do may already be done, or no longer be wanted.

One `apply` is one save: one entry in the workflow's history, all or nothing. Keep each to one thing the user
would recognise ("Add noise reduction after the stretch"), and say that in `--label`. Several small applies
beat one enormous one: the user watches each land on the canvas.

Every save you make is recorded as made by an AI, and by which one: the command works that out from the
environment (Claude Code, Gemini CLI and Codex are recognised). If you are something else, or the history
shows your saves without a name, add `--agent <name>` to `apply` (`claude`, `gpt`, `gemini`, or your own short
lower-case name). Never pass a name that is not yours.

Your changes are not on the user's undo stack (Ctrl+Z undoes what they did). They are in the **workflow
history** (the clock button at the right of the editor's toolbar), where any earlier save can be looked at and
reverted to. Say so if they want something back, or undo it yourself with another `apply`.

## Commands

| Command | Gives |
| --- | --- |
| `list` | the path of every workflow (`Nebulae/M42 SHO`), and apart from them those in the trash (`Trash/…`) |
| `restore "Trash/<path>"` | takes a workflow out of the trash, back where it was (or beside it, "name (2)", if that is taken): only when the user asks |
| `delete "<path>"` | puts a workflow in the trash, with its history: for the temporary workflows you made yourself, or when the user asks (see "Cleaning up after yourself") |
| `create "<path>"` | a new, empty workflow (its name is the last part of the path) |
| `move "<path>" "<new path>"` | renames a workflow or moves it to another folder; open windows follow |
| `copy "<path>" "<new path>"` | a new workflow that is a copy of one as it is now (not its history): the way to try a variant without touching the original. The copy has a revision of its own, which the answer names: that, not the source's, is the `--base` of its first `apply` |
| `open "<path>"` | opens the workflow in the user's browser, so they can follow along |
| `frames [--all]` | the folders of the user's home directory that hold image files, the one written last first: how many files, and how recently written. The 40 written last; `--all` for every one |
| `frames "<folder>"` | what the frames in a folder (and the folders in it) are, by their headers: type, filter, exposure (exactly as the header has it), gain, temperature, size, object, dates; and of the lights, per object and filter, where they were pointed, how far that drifted, the camera angles, with a WARNING where the mount was not tracking and a NOTE where one folder holds two objects |
| `show "<path>"` | revision and outline: every step with its id, cell, tool, chosen settings, ports and lines |
| `show "<path>" --in node_4` | the same for the inside of a composite step (`node_4/node_2` goes deeper) |
| `show "<path>" --json` | the raw document, when a setting was cut short in the outline |
| `tools [<text>]` | the user's saved composites (each with what it says of when to use it), the standard workflows and every tool, or those mentioning the text |
| `tool <id> [--filter <text>]` | one tool: ports, and every setting with type, range or options, and default (a long tool as its step shows it: the settings that matter first, `while …` on a setting that applies only then); for a ready-made composite (`standard_…`, `composite:<path>`): its ports, shown settings and what is inside |
| `apply "<path>" --base <n> [--label <text>] [--ops <file>] [--dry-run]` | does the operations and saves |
| `save-composite "<path>" --step node_4 --as "<composite path>" [--guidance "<text>"]` | saves a composite step to the user's library of composites; `--guidance` is what its file then says of when to use it (without it, a composite that is replaced keeps what it said) |
| `generate "<path>" --steps node_7[,node_4/node_2] [--wait <seconds>] [--brief]` | runs steps and reports (see "Generating") |
| `status "<path>" [--steps node_7,node_4] [--brief]` | how the last attempt at each step, as it is now, ended, without running anything, with each step's `log:` id and a `WARNING:` where a step picked nothing of what it was given or calibrated without flats; `--steps`: of those steps only (a composite: everything inside it) |
| `generation <id> [--wait <seconds>] [--brief]`, `generations`, `cancel <id>` | one generation, all of them, stopping one |
| `picture "<path>" --step node_7 [--port out_image] [--large]` | a JPEG of what that step last gave, as the workflow is now (a step inside a composite: `node_4/node_2`; a composite itself: the image it shows, its "Image to display", and the answer names the step inside that gave it) |
| `measure "<path>" --step node_7 [--port out_image]` | the same image in numbers (see "Measuring an image") |
| `log <id>`, `picture <id> [--large]`, `measure <id>`, `output <outputs id> <port>` | what a report's ids lead to |

`apply` reads the operations from `--ops <file>` or from standard input (a heredoc is the easy way).
`--dry-run` checks them against the current revision and saves nothing.

**Keep what you read small.** `show` and `status` of a whole processing chain are over a hundred thousand
characters, most of it the `measured:` lines (every frame of every registration and selection). Ask for what
you need: `status --steps` for the steps in question, `--brief` on `status`, `generate` and `generation` to
leave the `measured:` lines out (and, of a generation, everything about the steps that were not run), `show
--in` for one composite, `picture` and `measure` by `--step` rather than hunting for an id (a composite's id
works too: its displayed image), `log` by the `log:` id `status` prints. Read a `measured:`
line when it is the point (which subs were dropped, and why).

`delete` puts a workflow in the trash, from where it can be restored; nothing you can do deletes one for good.
There is no command that deletes a saved composite: that is the user's to do, in the app.

### Cleaning up after yourself

A workflow of your own to experiment in (a `copy` to try a variant, a small one made to test a tool or a
setting) is a good way to work, and it is yours to clear away. **Before you say you are done, `delete` every
workflow you created or copied for your own use in this piece of work**, unless the user asked for it or wants
to keep it: when an experiment gave something worth showing, say so and ask before deleting it. Keep track of
what you made as you make it (a name that says what it is, such as "M42 SHO (stretch test)", helps both of
you), and run `list` at the end to see that nothing of yours is left. If you find the work interrupted and
taken up again, leftovers of the earlier part are still yours to delete.

Delete only what you made yourself in this piece of work, or what the user asks you to delete. A workflow you
did not make stays, however temporary, old or abandoned it looks: say what you noticed and let the user
decide. What was generated in a deleted workflow stays in the cache, so results that the kept workflows share
with it are not lost.

### The trash

What the user deletes in the app goes to a trash first, under the path it had: a workflow deleted from
`Nebulae/M42 SHO` is `Trash/Nebulae/M42 SHO`, a composite in the library of composites likewise under
`Trash/`. Deleted means the user is done with it: **never read, show, copy, generate, change or build on
anything in the trash, and do not take it as an example or a source of settings**, even when it looks like the
best match for what is asked. Leave it out of what you look through and of what you suggest. The commands
refuse a `Trash/…` path, and `tools` does not offer the composites in the trash.

You do see what is in the trash (`list` shows the workflows there apart), so that you can bring one back when
the user asks for it ("restore the M42 workflow I deleted", "undo that delete"): `restore "Trash/<path>"`, and
then work on it only by the path `restore` gives. A composite in the trash is restored by the user, in the app
(Composites tab, the Trash at the bottom, Restore). If what the user wants might be in the trash but they did
not say to bring it back, ask; do not restore it on your own (taking back a `delete` of your own that turned
out wrong is the exception). Emptying the trash, or deleting anything for good, is never yours to do: `delete`
refuses a `Trash/…` path.

## Operations

A JSON array, done in order, each to what the one before left. If one cannot be done, none is, and the message
says which and why (the editor's own reason: "takes a single file, and … is a set of files").

```json
[
  { "op": "add", "tool": "tool_app_files", "ref": "lights", "label": "Lights", "params": { "path": "lights" } },
  { "op": "add", "tool": "tool_app_stack", "ref": "stack", "at": { "column": 1, "row": 0 } },
  { "op": "connect", "from": "$lights.out_files", "to": "$stack.in_frames" },
  { "op": "set", "step": "node_7", "params": { "quality": 90 } },
  { "op": "rename", "step": "node_7", "label": "Web JPEG" },
  { "op": "disconnect", "to": "node_7.in_image" },
  { "op": "move", "step": "node_7", "at": { "column": 3, "row": 0 } },
  { "op": "resize", "step": "node_7", "rows": 4 },
  { "op": "remove", "steps": ["node_5"] },
  { "op": "group", "steps": ["node_2", "node_3"], "ref": "export", "label": "Pick and export" },
  { "op": "promote", "step": "$export", "setting": "node_3.quality", "name": "JPEG quality", "min": 60, "max": 100 },
  { "op": "unpromote", "step": "node_4", "setting": "node_3.quality" },
  { "op": "ungroup", "step": "node_9" },
  { "op": "frame", "steps": ["node_11", "node_12"], "title": "Stretch", "colour": "purple", "ref": "stretch" },
  { "op": "add", "tool": "tool_app_curves", "frame": "$stretch" },
  { "op": "reframe", "frame": "frame_2", "title": "Hydrogen", "colour": "green" },
  { "op": "unframe", "frame": "frame_3" },
  { "op": "tidy" }
]
```

- **Steps** are named by id (`node_7`, from `show`). A step added earlier in the same list has no id you know
  yet: give the `add` a `ref` and write `$ref`. The answer says which id each got.
- **Ports** are `<step>.<port id>`: `node_3.out_image`, `$lights.out_files`. Port ids come from `show` (for
  steps that exist) or `tool <id>` (for ones you are about to add). A composite's ports are named after the
  Input and Output steps inside it (`in_lights`, `out_linear`); read them from `show` or `tool`, never guess
  them.
- **`add`**: `tool` is a tool id (`tool_siril_<command>` for a step that is a Siril command, `tool_app_<name>`
  for one of the app's own), or a ready-made composite: a standard workflow (`standard_channel`) or one the
  user saved (`composite:Export/Pick and export`), all from `tools`. A composite is added as an independent
  copy, which can then be changed inside like any composite. `params` holds only the settings that should
  differ from the default (for a ready-made composite, use `set` afterwards, with the names it shows). `at` is
  an empty cell, counted from 0; without it the step goes into a new row at the bottom. A step is one or more
  rows tall (`show` says `rows 2-7` for one that is in rows 2 to 7 of its column): `at` must not be a cell
  that another step reaches into, and a new step gets the rows that show all of it by itself (`tool <id>` says
  how many; `"rows": n` on the `add` gives it another number). `resize` makes a step taller or shorter: what
  does not fit in a step's rows is hidden on it behind a "more" button, never lost, and `show` says of such a
  step how many rows would show all of it. Leave the heights alone unless the user asks.
- **`set`** changes the settings named and leaves the rest. On a composite step the names are the settings it
  shows (`"Filter"`, as in the outline's "shown settings"); anything else is set on the step inside. A shown
  setting that the outline marks "a filter choice" is set to the **name of one of the user's filters** (the
  outline lists the ones it can be set to): that sets every step inside for the filter (which frames are
  picked, and whatever else of the filter the block's steps take) from the filter's row on the app's Settings
  page. A filter the frames have (`frames` prints the `FILTER` values) and that list lacks is the user's to
  add on the Settings page: say so, and do not set the steps inside by hand to get around it unasked.
- **`disconnect`** takes `edge`, or `to`, or `from`, or both ends.
- **`group`** moves steps and the lines between them into a new composite, which takes the place of the first;
  what joined them to the rest becomes its ports. It takes two steps or more, and steps with another step
  between them in the flow cannot be grouped without it. **`ungroup`** takes a composite apart again; the
  steps come out under new ids, so `show` before going on.
- **`promote`** shows a setting of a step inside a composite on the composite itself. `step` is the composite,
  `setting` is `<step inside>.<field id>`, `name` what it is called outside. Promoting two settings under one
  name makes them one control that sets both (the two dark temperature tolerances). With `"of"`, the setting
  becomes part of a **filter choice** of that name, and takes that part of the filter chosen there: `"name"`
  (a text: the `FILTER` header value), `"wavelength"`, `"bandwidth"`, `"narrowband"`, `"spccName"` (what
  Siril's database of filters calls it), or `"filter"` when the setting is itself the filter choice of a
  composite inside (that one is always shown as a filter choice, said or not). Use it for whatever depends on
  the filter, so the user chooses the filter once: `{ "op": "promote", "step": "node_4", "setting":
  "node_3.redBandwidth", "name": "Red filter", "of": "bandwidth" }`. The `filter` of Select by header takes
  its part without `"of"`, and is called "Filter" when no `name` is given; `"of": "none"` makes it a setting
  like any other. A setting already shown keeps what it takes when it is only renamed; give `"of"` to change
  it. With `"parameter"`, the setting is one **parameter of a Pixel math step** (`setting` is then that
  step's `parameters`): `{ "op": "promote", "step": "node_4", "setting": "node_2.parameters", "parameter": "k",
  "name": "Gold" }` shows the number `k` of `k=0.35, g=3` on the composite, and setting it there changes that
  number in the text and nothing else. Only a parameter whose value is a number, not a piece of formula.
  With `"min"` and `"max"` (both), a number is a **slider between those ends** on the composite, whatever it
  is in its step; a parameter is a slider only this way. Give them a range the user would sweep by feel (the
  box beside the slider still takes any value). They can be given again for a setting already shown; the
  outline says "(a slider from 1 to 6)". **A composite tuned by its result**: for a small block whose few
  numbers are set by looking at what it gives (a palette formula in Pixel math with its weights as parameters,
  and the Remove green noise after it), show those numbers on the composite as sliders, add an Image to display step
  inside (`tool_app_displayimage`), connect the block's result to it and set its `live` to true. The picture
  beside the composite is then of the composite's result and follows every slider
  (`knowledge/fasterism/app-steps.md` says through which steps that works). **`unpromote`** stops showing
  it.
- **`frame`** puts a frame on the canvas: a titled, shaded rectangle of cells that says what the steps in it
  are there for (see "Frames" below for when). `steps` names what it is to be around: it becomes the smallest
  rectangle of cells that holds them, and **every step in those cells is in the frame**, named or not, so look
  at the cells in `show` first. Or `at` gives the rectangle itself: `{ "column": 0, "row": 0, "columns": 4,
  "rows": 6 }`. No step moves. Frames share no cell (no overlapping, none inside another), and a tall step is
  in a frame with all its rows or with none; the refusal says which is in the way. `colour` is one of `red`,
  `orange`, `yellow`, `green`, `teal`, `blue`, `purple`, `grey`; `ref` names the frame for later operations of
  the list (`$ref`), as for a step. The outline lists the frames first, each with its cells and the steps in
  it, and says `in frame_2 "Hydrogen"` on each of those steps. **`reframe`** changes a frame's `title`,
  `colour`, or what it is around (`steps` or `at`, as above). **`unframe`** removes the frame; the steps stay.
  `{ "op": "move", "frame": "frame_2", "at": … }` moves a frame with everything in it, its first cell to `at`.
  A step is in a frame by being in its cells. So an `add` with `at` in a frame's cells is in it; an `add` with
  `"frame": "$stretch"` and no `at` goes into a new row of that frame (use this when a `tidy` follows: `tidy`
  keeps every step in the frame it is in, and a step added at the bottom of the canvas is in none); and a
  `move` of a step into or out of a frame's cells changes which frame it is in (but a step that is the only
  one in its frame takes the frame with it). `tidy` keeps what is in each frame together, with nothing else in
  it, and makes the frame the rectangle around its steps.
- **`in`**, on any operation: the composite steps it happens inside, outermost first: `{ "op": "set", "step":
  "node_2", "params": {…}, "in": ["node_4"] }`. Ids inside a composite are its own; read them with `show
  --in`.
- **`tidy`** lays the whole workflow (or the inside of the composite `in`) out anew. Use it on a workflow you
  are building from nothing. On one the user has arranged, leave their layout alone: place new steps with `at`
  next to what they connect to (lines run left to right, so one column to the right of the source), and `tidy`
  only if they ask.

## Frames

A frame is a signpost: it says, on the canvas, which part of the processing an area is. It changes nothing
about what the workflow does or how it is generated.

**When.** Once a workflow is big enough that the user has to hunt for a stage (roughly: more than a screen of
steps, or several channels side by side), frame it. A handful of steps in a row needs none. Frames are for the
top level of a workflow first; inside a composite only when that is itself large.

**Around what.** One frame for each thing the user thinks of as a unit:

- the processing of **one filter**: a channel's lane from its frames to where it is combined, titled with the
  filter ("Sulphur", "Hα", "Luminance"), each channel in a colour of its own;
- **a logical run of steps**: "Combine and calibrate colour", "Stretch", "Stars", "Finish and export".

A good frame is one the user can name in a word or two. Do not frame single steps, do not frame everything
into one, and leave out what belongs to no stage rather than stretching a frame over it. Keep each channel's
colour the same wherever that channel has a frame, and use `grey` for what is plumbing.

**A frame or a composite.** Both gather steps; they are for opposite things.

- A **composite** hides its steps behind one step and shows a few settings. It is for a stage that is set once
  and then left: calibration and stacking of a channel, a fixed linear chain.
- A **frame** leaves every step on the canvas with all its controls. It is for a run of steps the user works
  on **by eye**, going back and forth between the settings and the result: a stretch by hand (the Generalised
  hyperbolic stretch has a dozen controls the user will keep adjusting), curves, saturation, star reduction,
  the finish. Putting those into a composite puts the controls a click away each time and hides the pictures;
  put a frame around them instead.

So when the user asks to "group" or "tidy up" a hand-tuned stage, a frame is nearly always what they want;
when in doubt, ask which.

**How.** Frame after the steps are where they belong (after `tidy`, on a workflow you built), since a frame is
around cells. On a workflow the user arranged, frame what is there and move nothing. If the rectangle around a
stage would take in a step of another stage, say so and frame the part that is clean, rather than moving their
steps unasked.

## Choosing what to build

Look things up; do not rely on memory of Siril for ids or settings. The app's steps are its own: a Siril
tool's settings are named and scaled as the app has them, and translated into Siril's arguments when run.

**Start from what exists.** Before anything else in a session, and again before building a chain step by step,
run `tools` (or `tools <text>`) and read the first two sections: the user's saved composites, then the standard
workflows. A saved composite is one the user made or installed because they need it: their own answer to a
problem they have met before, or somebody else's that they chose, with its settings. Many say **when to use
it** under their line: words of the user, or of whoever made the composite, on what it is for, what to connect
to it and which settings matter. Read every one of them, whatever was asked: they are standing instructions
about how this user processes, and a composite whose words fit a part of the work is to be used there, as they
say, also where you would have built that part otherwise. If one fits what is asked (by those words, its name,
its ports and its shown settings; `tool composite:<path>` shows what is inside, with the words again), use it,
and say that you did.
Next best is a standard workflow. Build from single tools only what neither covers, and say why when a near
match was passed over. When something you built is likely to be wanted again, offer to save it (`group`, then
`save-composite`, with `--guidance "<when and how to use it>"` so that it says so the next time); do not save,
or replace a saved composite (`--replace`), unasked. The user reads and changes those words on the start page,
under Composites (Notes).

- `tools <text>` finds what there is. Every tool is part of the app. A few need a program of another maker and
  fail when run without it, with a message that says so: Star removal (`tool_siril_starnet`) and Reduce stars
  need StarNet (and its authors' script StarNet.py, from Siril's scripts repository); BlurXTerminator,
  NoiseXTerminator and StarXTerminator need RC Astro's command line tool, installed and licensed. The linear
  blocks come in two variants: `standard_linear_channel` and `standard_linear_colour` (RC Astro) contain the
  RC Astro steps, `standard_linear_channel_siril` and `standard_linear_colour_siril` (Siril) use Siril's own
  denoising and deconvolution and need nothing more. Settings › Siril, "Check", tells the user what the app
  found; ask before building a chain on a tool they may not have, and use the Siril variant where they lack
  RC Astro's. Never swap one for the other unasked: when an RC Astro step fails for want of the tool or its
  licence, its message names the Siril variant, and the choice is the user's.
- `tool <id>` is the authority on setting ids, ranges and enum values. Settings are validated: a wrong id or
  an out-of-range value fails the whole `apply`. Some combinations are valid settings that Siril cannot do (a
  midtones stretch with a symmetry point): those fail when the step runs, with a message that says what to
  change.
- `knowledge/` holds the judgment: read `knowledge/README.md` once for its layout, then
  - `knowledge/fixes/<what is wrong>.md` when a quality check fails (see "Quality checks, phase by phase"):
    the steps to put it right;
  - the tool's card before using or configuring a tool: `knowledge/tools/<command>.md` for
    `tool_siril_<command>` (`knowledge/tools/subsky.md`), `knowledge/tools/<tool id>.md` for an app tool
    (`knowledge/tools/tool_app_stack.md`): when to use it, where in the chain, the few settings that matter;
  - `knowledge/workflows/` for what spans tools, the order of operations above all;
  - `knowledge/fasterism/` for how this app works: ports and sets, the app's own steps, the standard
    workflows. A card may be marked `reviewed: false`: say so when your advice rests on one, and fall back on
    `tool <id>` plus what you know, flagged as such.

The rules that most often decide whether a line can be drawn:

- A port carries one file or a set. A `file` input takes exactly one line, from a `file` output; a `fileset`
  input takes any number of lines of either kind. A set never goes into a `file` input: stack it, or use Pick
  one frame. The exception is a **mappable** input (`file|fileset mappable` in `tool` and the outline): the
  image input of every Siril tool that works on one image (Background extraction, Cosmetic correction, Invert,
  ...) Pixel math's I1 among them, and of the app's Stretch, Curves, Lightness mask, Reduce stars, Measure PSF, the RC
  Astro tools, JPEG and TIFF. Given a set, the step is run on each of its files, and every output of it
  becomes a set (one file for each), extra outputs too; its other inputs (mask, reference, PSF) stay one file,
  shared by all. It takes any number of lines, of files and of sets, and more than one line is a set of all
  that arrives (two single images on two lines run the step on both). Whether it is a set is decided by the
  lines, not by the count: a set of one is a set. The outline says `run over the set on in_image` on such a
  step, and its outputs as `fileset`; a line from one of them into a plain `file` input is refused.
- No loops. Linear-only tools refuse an image known to be stretched, and the reverse.
- A required input shown as `(NOT CONNECTED)` in the outline means the step is skipped when run. Do not leave
  one behind without telling the user.
- Prefer the standard workflows and the user's composites where they do the job; they are built for running
  unattended.
- **Stretch and finish on the top level.** The standard blocks stop at the automatic stretch. The stretch by
  hand and everything after it (several Generalised hyperbolic stretch passes, star separation and stars back,
  Remove green noise, curves, saturation, JPEG) go on the top level as single steps, not inside a composite: these
  are the steps the user fiddles with, and each needs its settings and picture one click away.

## A new workflow from the user's frames

"I added last night's session of M31, look at the files and make me a workflow" is a whole job.

### First: a starting point, or a finished image?

These are two different jobs, and which one is wanted decides everything after it:

- **A starting point**: the workflow built and wired, opened for the user, nothing or little generated. They
  run it and tune it themselves. Minutes.
- **A finished image**: you build it, run it from the raw frames, and troubleshoot and tune every stage (subs
  kept, calibration, gradients, colour, stretch) until the picture at the end is as good as the data allows,
  checking each stage by measurement. An hour or more of the machine, and many generations.

If the request says which ("set up a workflow for…", "…to start from" against "process last night's data",
"get me an image", "troubleshoot it until…"), do that. **If it does not, ask before building**, in one
question: "Do you want a probably-good starting point to work from, or shall I take it as far as I can towards
a finished image, running and tuning it as I go?" Do not guess, and do not ask again later for permission to
run things once they have chosen a finished image: that choice is the permission.

### Building it

1. **Find the session.** `frames` lists the folders with image files, the one written last first; the new
   session is usually at the top. If two are plausible, ask. A night often has several targets and one folder
   of flats for all of them: look at the folders beside the one named.
2. **Read what is in it.** `frames "<folder>"` says, per folder, how many frames of each kind there are:
   lights, flats, darks and biases, per filter, with exposure, gain, temperature, and whether the sensor is
   colour (a Bayer pattern) or mono. Look at the calibration library too (`frames "calibration"`, where the
   standard Channel block expects `calibration/darks` and `calibration/biases`): matching darks need the same
   gain, exposure and temperature as the lights. Note what is missing; do not paper over it. Then run check 1
   of "Quality checks, phase by phase" on what it printed.
3. **Decide the shape.**
   - **A workflow the user built with the editor's "Start from your frames"** (its first save in the history is
     "Start from your frames"; its frames are "Calibrate, stack, crop", a lane per channel, the combination, the
     stretch, "Finish and export") is already the first draft below, built from what its folder holds. Tune it
     with the quality checks rather than building it again.
   - **When the user asks for their usual way** ("my common patterns", "like the others"), or has workflows of
     the same kind of data (same filters, same camera): `list`, `show` the most recent ones, and **`copy` the
     closest**, rather than building from the standard blocks. Then go through what belongs to the old target
     and reset it (below). Say which one you copied and what you changed.
   - **Otherwise** build the first draft below (`knowledge/fasterism/standard-workflows.md` says what is
     inside each block; `knowledge/workflows/` has the order of operations and the palettes), from the user's
     saved composites first, then the standard workflows (see "Choosing what to build"), up to the linear
     masters; the stretch and finish as top-level steps.
   - Say what you could not cover (a filter with too few frames, no flats, no matching darks, frames that are
     not FITS, a colour camera where the blocks assume mono) instead of guessing.
4. **Create and build.** `create "<folder>/<name>"` or the `copy` (name it after the object and the session,
   next to their other workflows: look at `list`), then `apply` in a few coherent saves: the Files steps
   (their `path` is the folder as `frames` printed it, relative to the home directory), the blocks with their
   shown settings (`Filter` above all), the lines between them, `tidy` at the end (not on a copy: its layout
   is the user's), then frames round each channel's lane and round the stretch and finish. `show` it and check
   that no required input is NOT CONNECTED unless you mean it.
5. **Open it for the user**: `open "<path>"`, as soon as the workflow is written and **before generating
   anything**, so they watch what follows on the canvas.
6. **A starting point** stops here, with a report: what you found in the session, the workflow's shape, what
   is not covered and why, what was carried over from another workflow and will want tuning, and what to
   generate first. Offer one cheap run that proves the wiring (one Channel block). **A finished image** goes
   on with "Quality checks, phase by phase".

Whenever you create a workflow for the user, for whatever reason, `open` it once it has its first content.

### The first draft

For a mono camera with filters. The cards and `knowledge/workflows/` have the reasons.

- **Sources.** One Files step on the session's lights and one on its flats, each into the Lights and Flats
  input of every Channel block: each block picks its own filter's frames.
- **One Channel block per filter that has lights** (`standard_channel`), its `Filter` set to that filter. The
  filter names are exactly the `FILTER` values `frames` printed, and each has to be among the user's filters
  (Settings page) for a block's Filter to be set to it. One channel is the master (Hα for narrowband, L or R
  for broadband): leave its "Reference frames" unconnected and wire its "Selected frames" to "Reference
  frames" of every other block.
- **Common crop** (`standard_common_crop`): every block's "Stacked" into "Image 1" and down, without gaps.
- **Narrowband** (SHO, HOO): each "Cropped" into a Linear channel block (`standard_linear_channel`, or
  `standard_linear_channel_siril` for a user without RC Astro's tools); every
  channel but the master through Linear match (robust) (`tool_app_linearfit`) with the master's "Linear" on
  `in_reference`; Channel combination (`tool_siril_rgbcomp`): SII, Hα, OIII on `in_r`, `in_g`, `in_b` for SHO,
  or Hα on `in_r` and OIII on both others for HOO.
- **Gradient, by how much of the frame is sky.** The Linear blocks take out a plane, which never takes
  nebulosity for sky: right where sky surrounds the subject. Where nebulosity fills most of the frame (an
  emission region larger than the field: `measure` of the master shows no clear sky, or a Background mask
  calls under a fifth of it sky), use the survey variants instead (`standard_linear_channel_survey`,
  `standard_linear_channel_survey_siril`) on every channel, each block's `Filter` (a filter choice) set to
  its channel's filter: its Survey, "By the filter", then follows (north of −16° the filter's NSNS line; DSS2 for
  L, R or B). The same Flatten on all, a Gradient scale of 1024 for a faint SII, Reference left unconnected.
  South of −16°: Survey set to DSS2 red, and OIII and SII with the Hα block's "Linear" on their `in_reference` (and their "Flatten the subject's
  large scales by" at 30). They need the network once per field and a plate solution or the
  pointing in the header; if one fails it says why, and the plane block is the user's other choice.
- **Broadband**: the R, G, B "Cropped" into one Linear colour block (`standard_linear_colour`, or
  `standard_linear_colour_siril`); L, if there is
  one, into a Linear channel block of its own. The block's colour calibration is spectrophotometric: set its
  `Red filter`, `Green filter` and `Blue filter` (filter choices) to the user's R, G and B filters, each of
  which needs its name in Siril's database on the Settings page. A block added by `add` keeps the tool's
  default sensor (the editor fills in the one named in Settings › Filters, `add` does not): ask the user for
  that name and set `monoSensor` of the "Colour calibrated" step inside (`show --in`, then `set` with `in`).
  Where a name is missing or unknown, say so (`knowledge/tools/spcc.md`); for equipment Siril's database
  lacks, replace that step with Photometric colour calibration (`tool_siril_pcc`).
- **Stars out**: Star removal (`tool_siril_starnet`, `stretch` on) on the combined linear image, or
  StarXTerminator if the user has it and prefers it. Optional for broadband; usual for narrowband.
- **Stretch**, on the starless image (or the whole image, without star removal), as three Generalised
  hyperbolic stretch steps (`tool_siril_ght`) that find their own settings from the image: a black point
  (`stretch` `linstretch`, `autoBlackPoint` true); the stretch (`autoStretch` true, `intensity` 8,
  `colourModel` `human`, or `even` for a narrowband palette, `targetBackground` about 0.12, or the default 0.25
  for a faint target); a contrast pass left at no stretch (`strength` 0) for the user, or tuned by you for a
  finished image.
- **Palette** (SHO only): Remove green noise (`tool_siril_rmgreen`) after the stretch.
- **Stars back**: the stars go through the same stretches as the starless image, not through a stretch of
  their own. Every stretch (Generalised hyperbolic stretch, Histogram transformation, Auto stretch, Arcsinh
  stretch, Curves) has a Stars input and a Stars output: connect the separated stars (the star removal's
  `out_stars`, or `out_stars_screen` where it has one) to `in_stars` of the first stretch, each stretch's
  `out_stars` to the next one's `in_stars`, and the last one's `out_stars` to `in_b` of Blend images
  (`tool_app_blend`, `mode` `screen`), the stretched starless image (through the palette and whatever comes
  after the stretches) on `in_a`. Each stretch gives the stars its own curve, with the numbers it found from the
  image, so they come back as bright as the stretch makes them in the image with its stars, and nothing about
  them is tuned. Steps after the stretches that change colour (a palette formula, Remove green noise) are left
  off the stars' path. `starsLuminance` (Stretch only luminance) on a stretch keeps the stars' colour where
  that stretch would whiten it; Blend images' weight of B (`wb`) is the one control of how strongly they come
  back. Auto generalised hyperbolic stretch has no stars ports: use the Generalised hyperbolic stretch with
  `autoStretch` instead.
- **Luminance** (LRGB): L's "Linear" through its own stretch, then LRGB combination (`tool_siril_lrgb`) with
  the stretched colour image on `in_rgb`.
- **One filter only** (an Hα stack alone, shown in a colour): Colourize (`tool_app_colorize`) after the
  stretches and before the stars go back, its `hue` and `saturation` the whole of the colour (it keeps the
  brightness, so contrast stays in the stretch). Not an LRGB combination of the one image on R, G and B with
  channel weights, nor a Saturation step after it: Colourize's saturation is that.
- **Finish**: Curves (`tool_app_curves`) left straight for the user, JPEG (`tool_app_jpeg`), Write-up
  (`tool_app_writeup`) fed by the JPEG.

The narrowband case up to the combination, as operations (the ports of a block are fixed by what is inside it,
and `tool standard_channel` prints them):

```json
[
  { "op": "add", "tool": "tool_app_files", "ref": "lights", "label": "Lights", "params": { "path": "M42/2026-01-15/lights" } },
  { "op": "add", "tool": "tool_app_files", "ref": "flats", "label": "Flats", "params": { "path": "M42/2026-01-15/flats" } },
  { "op": "add", "tool": "standard_channel", "ref": "h", "label": "Hα" },
  { "op": "set", "step": "$h", "params": { "Filter": "H" } },
  { "op": "add", "tool": "standard_channel", "ref": "o", "label": "OIII" },
  { "op": "set", "step": "$o", "params": { "Filter": "O" } },
  { "op": "connect", "from": "$lights.out_files", "to": "$h.in_lights" },
  { "op": "connect", "from": "$flats.out_files", "to": "$h.in_flats" },
  { "op": "connect", "from": "$lights.out_files", "to": "$o.in_lights" },
  { "op": "connect", "from": "$flats.out_files", "to": "$o.in_flats" },
  { "op": "connect", "from": "$h.out_cosmetic_frames", "to": "$o.in_reference_frames" },
  { "op": "add", "tool": "standard_common_crop", "ref": "crop" },
  { "op": "connect", "from": "$h.out_integrated_image", "to": "$crop.in_image_1" },
  { "op": "connect", "from": "$o.out_integrated_image", "to": "$crop.in_image_2" },
  { "op": "add", "tool": "standard_linear_channel", "ref": "hl", "label": "Hα linear" },
  { "op": "add", "tool": "standard_linear_channel", "ref": "ol", "label": "OIII linear" },
  { "op": "connect", "from": "$crop.out_cropped_1", "to": "$hl.in_image" },
  { "op": "connect", "from": "$crop.out_cropped_2", "to": "$ol.in_image" },
  { "op": "add", "tool": "tool_app_linearfit", "ref": "om", "label": "OIII matched to Hα" },
  { "op": "connect", "from": "$ol.out_linear", "to": "$om.in_image" },
  { "op": "connect", "from": "$hl.out_linear", "to": "$om.in_reference" },
  { "op": "add", "tool": "tool_siril_rgbcomp", "ref": "hoo", "label": "HOO" },
  { "op": "connect", "from": "$hl.out_linear", "to": "$hoo.in_r" },
  { "op": "connect", "from": "$om.out_image", "to": "$hoo.in_g" },
  { "op": "connect", "from": "$om.out_image", "to": "$hoo.in_b" },
  { "op": "add", "tool": "tool_siril_starnet", "ref": "starless", "label": "Stars out" },
  { "op": "connect", "from": "$hoo.out_image", "to": "$starless.in_image" },
  { "op": "add", "tool": "tool_siril_ght", "ref": "black", "label": "Black point", "params": { "stretch": "linstretch", "autoBlackPoint": true } },
  { "op": "connect", "from": "$starless.out_image", "to": "$black.in_image" },
  { "op": "add", "tool": "tool_siril_ght", "ref": "stretch", "label": "Stretch", "params": { "autoStretch": true, "intensity": 8, "colourModel": "even", "targetBackground": 0.12 } },
  { "op": "connect", "from": "$black.out_image", "to": "$stretch.in_image" },
  { "op": "tidy" }
]
```

Before relying on a block, read its entry in `knowledge/fasterism/standard-workflows.md`: it lists what
each block does when darks or flats are missing, and the settings inside that a first run most often wants
changed.

### What a copied workflow brings from its old target

Everything in a copy was tuned for another object, another night, another sky. Before the first run, go
through these, and say in the report which you reset and which you left:

- **Folders, names, titles**: the Files steps' paths and labels, the write-up's title.
- **Crops and other geometry** made for the old framing (an edge trimmed, a manual crop): remove them.
- **Selection limits** on the Channel blocks: leave them; check 3 says whether they suit this night.
- **Hidden picker filters**: the Select by header steps inside every Channel block (`show --in <block>`) may
  carry `where` rows ("Other keywords") made for the old night's frames, such as an `EXPTIME` of its flats.
  Matching nothing here, the flats are all left out and the block calibrates without them, with no error.
  Remove each row, or set it to a value `frames` prints for this session. After the first run, `status`
  warns of a Select that picked none of its files and of a Calibrate "without flats".
- **The stars' stretch**: a stretch of the stars of their own (a symmetry point, a strength, a level they
  are brought to) belongs to the old image. Replace it: the stars through the Stars ports of the stretches of
  the starless image ("Stars back" in "The first draft"), and say so in the report.
- **The stretch**: every symmetry point, black point and stretch factor belongs to the old image. Put the
  first passes back to the automatic settings that find themselves from the image
  (`knowledge/fixes/stretch.md`, "Start from the image"). Never report a copied stretch as done: check 6.
- **Gradient handling, palette, star handling**: usually right to keep; they are the user's way of working.

## Quality checks, phase by phase

A workflow is right when each phase passes its check, not when it has run. The checks are here; **what to do
when one fails is in `knowledge/fixes/`**, one file per failure: read the file named, do what it says, and run
the check again. Do not read those files before a check fails.

The editor has checks of its own (the Checks panel): checks 2 and 4 to 7 by the same numbers, with fixes the
user can press, among them "Find stretch settings", a first guess at the automatic stretch's target background
and intensity and a contrast pass. If the user has used it, its settings are a starting point to measure, not
a result to undo.

- **For a finished image**, go through every phase in order, and do not go on while a check fails: everything
  later is tuned on what the earlier phase gives. Generate one channel first (the strongest: Hα, or L), take
  it through checks 2 to 4, apply what that taught to the other channels, then run the rest.
- **For a change to an existing workflow**, or a result the user is unhappy with, run the check of the phase
  that was touched and of every phase after it.
- **A starting point** gets check 1 and the first half of check 2, and nothing is generated unasked.

Every check is a look (`picture … --large`, read the file) **and** numbers (`measure`, the status lines):
"Measuring an image" below says what `measure` prints. The thresholds are rules of thumb; when a fix file's
steps are used up and a check still fails, that is the data's limit: stop, and say so with the numbers.

| # | Phase | How to check | Passes when | If not, read |
| --- | --- | --- | --- | --- |
| 1 | **The session's frames**, before building | `frames "<folder>"`, the calibration library, the file names | Per filter: lights, one group of flats, matching darks; FITS frames; one camera rotation; one target per object and filter (no NOTE of two objects, or each selected by `OBJECT`); no pointing WARNING (a mount that was not tracking); nothing counted that is not a frame | `knowledge/fixes/session-frames.md` |
| 2 | **Wiring and calibration** | `show`: required inputs and warnings. Then `generate` one Channel block `--brief` | Nothing NOT CONNECTED that should be; no step `error` or `skipped`; darks and flats were found (the status lines count them); no `WARNING:` of a Select by header that picked none of its files or of a Calibrate "without flats" unless the session has none | `knowledge/workflows/diagnosing-problems.md`, "A step failed"; missing frames: `session-frames.md` |
| 3 | **Subs kept**, per channel | `status "<path>" --steps <block> --brief`: the lines of Selected subs, Registered, Sky matching, Stacked | Every sub dropped has a plain reason (cloud, a bump: it fails several limits); none lost in registration or normalization; the filters of one colour image kept comparable counts (one with half the others' subs is twice as noisy and tints the sky later); Sky matching's reference (its line names it) has no glow of its own | `knowledge/fixes/subs-lost.md` |
| 4 | **Each master** | `picture --large` and `measure` of the block's output (`--step <block>`: a composite gives the image it displays, and says which step inside that is), and again after its gradient step | Round stars, no trail or ring. The sky's map has no slope, band or lifted corner, and its darker half spans well under 1 of the noise. The subject stands many times the noise above the sky. Faint nebulosity the master shows is still there after the gradient step (measure it against the sky in both) | Sky: `knowledge/fixes/uneven-sky.md`. Trail: `knowledge/fixes/trail.md`. No subject: `knowledge/fixes/empty-channel.md` |
| 4b | **Noise stars**, per matched channel of a palette | the channel's Linear output large beside the reference's, at the same places; the editor's Checks count them | No field of small stars of the channel's own colour where the reference has none (under about 15 lone stars a megapixel) | `knowledge/fixes/noise-stars.md` |
| 5 | **The combined image, still linear** | `measure` of the last step before the stretch | The sky's channels within a few percent of their mean, and the three maps even and alike (no colour that changes across the frame) | `knowledge/fixes/uneven-sky.md` |
| 6 | **The stretch**, each pass, on the starless image where stars are apart | `generate` the pass, `measure` it, look | **Not blown**: next to nothing of the subject `>= 0.99` in any channel. **Not crushed**: next to nothing `at 0`, the 1 % level above 0. **Sky** dark (about 0.06–0.12), neutral (channels within a few percent) and even. **Contrast**: the bulk of the subject between about 0.3 and 0.8 | `knowledge/fixes/stretch.md` |
| 7 | **The final image** | `picture --large` and `measure` of the last image step | Check 6 still holds for the nebula with the stars back; stars small and not all white; nothing the earlier checks passed has come back | `knowledge/fixes/stretch.md`; else `knowledge/workflows/diagnosing-problems.md` |

A fix changes what later phases see: after one, run the later checks again (a gradient fix moves the stretch;
a channel dropped changes everything after the combination).

**Every draft that is generated**, a starting point that the user ran or a finished image, also goes through
the six checks of `knowledge/workflows/first-draft-quality.md` before it is called good: gradient and edges,
faint nebulosity kept, channel balance by region, star brightness, local contrast in bright regions, sky
neutrality. They are what separates a draft that runs from one that gets what the data holds: checks 1 and 2
on each master after check 4 above, check 3 after check 5, checks 4 to 6 with check 7. Each says what to
measure and which setting or block answers it; report each with its numbers.

**Report**, for a finished image: per filter the subs kept of those taken, and why the rest were not; each
check, with the numbers it ended on and what was changed to get there; what is still imperfect, and whether
that is the data's limit or a matter of taste. Taste stays the user's: get the image technically right with
their usual palette and look, name the two or three settings that move the look, and do not chase a look they
did not ask for. Then clean up ("Cleaning up after yourself").

## Measuring an image

`measure "<path>" --step <step>` (or `measure <picture id>`) gives the numbers of an image a step gave, from
what the app keeps beside every picture. Nothing is run. It prints, per channel:

- the levels of the whole image at full size: minimum, the 1 % level, median, 99 %, 99.9 %, maximum; the share
  of pixels `at 0` (black) and `>= 0.99` (blown); the noise;
- the sky (the darkest tenth of the image, in blocks whose medians ignore stars) and the subject (the
  brightest twentieth), each with its colour as every channel's distance from their mean;
- a map of the frame in blocks, each less the sky, in units of the noise, and how far the darker half of the
  blocks spans: an even sky is a map of small numbers and a span well under 1; a gradient is a slope across
  it; the subject is the patch of large ones.

**Use it wherever you would otherwise compare two pictures by eye.** Each picture of a linear image is
stretched by itself for showing, so two pictures of the same gradient, or of a better and a worse one, can
look alike. Numbers before and after are what tell whether a change helped, and they are what to give the
user. Looking is still needed for what numbers do not see: star shapes, artifacts, whether a bright patch is
nebula or gradient.

It needs the picture's values, which every generation keeps; "no such measurement" for an old result means
generate that step again (cached: it costs nothing).

For anything it does not cover, `output` saves the image file itself (a 32-bit FITS file, plain as the step
wrote it, or tile-compressed once the app has compressed it in the background, unless the user's Settings ›
Cache › Image files say Original: astropy's `fits.open` and Siril read either, the image in the first extension
of a compressed one). Read it with the Python of the app's own environment, which has numpy and astropy:
`python/bin/python` in the app's configuration directory (`~/.config/fasterism/`, or `$XDG_CONFIG_HOME/fasterism/`;
`%APPDATA%\fasterism\python\Scripts\python.exe` on Windows). Never run Siril's own Python, nor the one of its
virtual environment: on macOS only Siril may start it, and the system kills it as it starts, with a crash report
on the user's screen each time.

## Several targets, or several assistants at once

- **As many steps run at once as the user's settings say** ("Steps at once", Settings › Siril; one unless they
  raised it), for everyone: each with a Siril of its own, the steps of one generation that do not wait for
  each other (the channels) and of several generations. All generations share those slots, the one asked for
  first going first. The tools that take the graphics processor (Star removal, Reduce stars, the RC Astro
  tools) run one at a time whatever the setting. So several assistants on several workflows process faster
  only as far as that setting goes; beyond it they only think in parallel. Worth it for independent targets;
  not for parts of one workflow. Do not change the setting unasked: each Siril takes the cores and memory it
  would alone.
- **Finish one target first** when the targets are alike (one night, one set of filters), then `copy` its
  workflow for the others: what the first one taught (the limits, the flats, the gradient handling) is then in
  the copy. A copy made half way misses the rest.
- **Wait in the foreground.** A generation of yours that is queued or running is your work in progress: keep
  asking `generation <id> --wait <seconds>` until it has ended. Do not hand back "it is queued" as a result.
- **Tell the others what you learned**, in the brief or in a message: which check failed and what fixed it.
- **Names of your own** for scratch files and trial workflows (the target's name in them): assistants share
  the temporary folders.

## Generating: running steps and looking at what they gave

`generate "<path>" --steps node_7` runs that step and everything upstream of it, in the app's own Siril, in
the background, on the workflow as it is saved. A step inside a composite is `node_4/node_2`; several are
joined by commas, and each is a generation of its own. The user sees it in their execution history as it runs.

The report lists each step in the order done: `cached` (reused, free), `completed`, `skipped` (a required
input got nothing), `error`, or `pending` (after a failure, never started), with its status line ("86 of 131
frames registered"), how many files each output gave, and ids for more:

- `picture <id>` (or `picture "<path>" --step <step>`) saves a JPEG of an image output (about 2000 px with
  `--large`) and prints the file path: **read that file to look at the image.** A dark linear image is
  auto-stretched for the picture only. Judge results by looking, not by the status line alone.
- `measure`, the same way, gives the image in numbers: see "Measuring an image". Judge a change by them.
- `log <id>` is what Siril (or the other program a step runs) printed. A failed step's last lines are in the
  report already; where the message itself is short, the reason is in the lines before it.
- `output <outputs id> <port>` saves the file itself. Useful for the ones that are not images (stretch
  parameters, a table of measurements, a write-up); a FITS image is not something you can look at, so use
  `picture`.

Cost: cached steps cost nothing, so generating again after changing one setting reruns only what changed. But
calibration, registration and stacking of real frames take minutes to hours. `generate` waits up to `--wait`
seconds (default 100) and then returns with the generation still going; carry on with `generation <id> --wait
<seconds>`, or tell the user it is running and stop. Before starting something that is clearly long (a whole
channel from raw frames) when the user did not ask for a run, ask; when they asked for a finished image, they
did ("A new workflow from the user's frames"). Only as many steps run at a time as the settings allow (one,
unless the user raised it), and the user's own generations wait for a slot behind yours: `cancel <id>` what
turns out not to be wanted.

If the user says a step still shows an older picture than the one you generated, a page reload brings it.

`status "<path>"` shows what every step last gave, as the workflow is now, without running anything: start
there when asked why something failed or looks wrong, then `log` and `picture`.

After changing settings to fix or improve a result, generate the step again and compare, by `measure` and by
the pictures, before saying it is better.

## Finishing

Tell the user what changed in their terms (step names, what feeds what, which settings and why), which
revision it is now, what you generated and what it showed (with the numbers, where you measured), and anything
left for them: inputs still unconnected, folders to point a Files step at, steps still to generate. Nothing
runs unless they press Generate or you run `generate`.
