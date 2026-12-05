# Working on workflows with an AI assistant

An assistant such as Claude Code works on the same workflows the same way a second window does: through the
API, each save made to the revision it read. `npm run workflow` (`server/src/assistant/main.ts`) is the
command it does that with, and `.claude/skills/fasterism-workflows/SKILL.md` tells it how; `knowledge/` is
what it reads to decide what to build. The skill is read whole every time, so it holds the procedure and, for
each phase of a workflow from the frames to the final image, a check of the result
("Quality checks, phase by phase"); what to do when a check fails is in `knowledge/fixes/`, one file per
failure, read only then (`knowledge/README.md`, "Fix guides"). The knowledge base has a card for every tool
(`knowledge/tools/<command>.md` for a Siril tool, `knowledge/tools/<tool id>.md` for one of the app's own) and
guides that span tools; `server/src/knowledge.ts` reads them, and `server/test/knowledge.test.ts` holds them
and the skill against this build: every tool has a card and every card is of a tool there is, a card names
only settings its tool has, every file the skill and the fix guides send a reader to is there, and the
operations the skill shows are operations whose tools and settings exist. Both are distributed with the app,
so neither names a file or a workflow of the machine it was written on.

| Command | |
| --- | --- |
| `list`, `create <path>`, `move <path> <new path>`, `copy <path> <new path>`, `open <path>` | the workflows of the library, and apart from them those in the trash; a new, empty one; a rename or move; a copy of one as it is now (not its history); the workflow opened in the user's browser |
| `delete <path>`, `restore <path>` | puts a workflow in the trash; takes one out of it ("A deleted workflow goes to the trash first" ([workflow-files.md](workflow-files.md))). Nothing in the command deletes a workflow for good or empties the trash, and every other command refuses a path in the trash: the skill has the assistant delete the temporary workflows it made to experiment in, and nothing else unasked |
| `frames [<folder>] [--all]` | the folders of the home directory that hold image files, with how many and how new, the one written last first (the `FOLDERS_SHOWN` written last unless `--all`: a home directory worked in for a while holds hundreds, and the question is which is new); or, of one folder, what its frames are by their headers (`frames.ts`: type, filter, exposure, gain, temperature, size, object, dates), each kind once with its count. The exposure is as the header has it, not rounded, so that it can be given to Select by header, which compares numbers by value. Then, of the lights by object and filter, where they were pointed (`RA`/`DEC` in degrees, or `OBJCTRA`/`OBJCTDEC`), how far the subs spread round that and how far the pointing went from the first sub to the last, and the camera angles (`ROTATOR`, `ROTATANG`, `ROTANGLE`, or the "…_57deg_…" of a capture program's file names): `pointingSummary` warns where the RA climbs at about the sidereal rate over stretches of five minutes (a mount reports its RA now and then, so from one sub to the next it stands, then jumps), which is a mount that was not tracking and subs that are trails, or where the pointing drifts steadily; and a folder with lights of two objects is said, with how far apart their centres are |
| `show <path> [--in <steps>] [--json]` | the workflow and its revision as an outline (`describe.ts`): the frames, each with its cells and the steps in it, and each step with its id, cell, the frame it is in, tool, the settings not at their default, its ports and their lines |
| `tools [<text>]`, `tool <id> [--filter <text>]` | the user's saved composites, each with what its file says of when to use it ("When to use it" ([composites.md](composites.md)): the skill has the assistant read them all as it starts, and follow them), the standard workflows and the tools of this build; one tool with every setting, its range or options and default (laid out as its step shows it: see "A step on screen" ([editor.md](editor.md))), or one ready-made composite (`standard_…`, `composite:<path>`) with what is inside |
| `apply <path> --base <revision> [--label <text>] [--ops <file>] [--dry-run]` | does a list of operations and saves the result as one save |
| `save-composite <path> --step <steps> --as <composite path> [--replace] [--guidance <text>]` | saves a composite step of a workflow to the library of composites, with when it is to be used (without `--guidance`, what the composite it replaces said) |
| `generate <path> --steps <a,b> [--wait <seconds>] [--brief]` | generates steps of the workflow as it is saved, waits (100 s unless told), and reports each generation step by step: status, status line, files given, what the run measured, the ids of pictures, logs and outputs, and the end of the log of a step that failed. `--brief`: a step that was not run (cached, skipped, never started) is its one line, and no step says what it measured |
| `generation <id> [--wait <seconds>] [--brief]`, `generations`, `cancel <id>` | one generation (waiting for it to end), all of them, stopping one |
| `status <path> [--steps <a,b>] [--brief]` | how the last attempt at each step of the workflow as it is now ended (`POST /api/steps/statuses` with the fingerprints), with the id of its log (`StepRecord.log`, kept since) and the warnings of "Nothing picked" ([tools.md](tools.md)), which `generate` says too; `--steps`: of those steps and of what is inside them; `--brief`: without what the runs measured |
| `log <id>`, `picture <id> [--large]`, `output <outputs id> <port>` | what Siril and the other programs printed while a step was done; the picture of an image, or the file a step gave, saved to a temporary file whose path is printed |
| `picture <path> --step <steps> [--port <port>] [--large]` | the picture of what a step of the workflow, as it is now, last gave (found as `status` finds it), so that no id has to be picked out of a report. Of a composite step, the picture it shows: of what its "Image to display" names (`shownOn`), and the answer says which step inside that is |
| `measure <id>`, `measure <path> --step <steps> [--port <port>]` | the image a picture is of in numbers (below); a composite step as `picture` takes it |

The operations (`operations.ts`: `add` (a tool, a standard workflow or a saved composite), `connect`,
`disconnect`, `set`, `rename`, `remove`, `resize`, `move`, `group`, `ungroup`, `promote`, `unpromote`,
`frame`, `reframe`, `unframe`, `tidy`, each optionally `in` a composite; `add` takes a `frame` to put the step
into, and `move` moves a `frame` in the place of a `step`: "Frames" ([canvas.md](canvas.md))) are a JSON
array, done with the editor's own edits (`shared/src/workflow/edit.ts`), all or nothing: ids are given out, a
line that cannot be drawn is refused with the editor's reason, settings are checked against their tool.
`apply` reads the workflow first and refuses (exit status 2) if it is not at `--base`, as the server would:
whoever changes a workflow has read it as it is. The save then shows at once in every window that has the
workflow open (above), where it is no step of that window's undo, and is in the workflow's history under
`--label`.

**The reports are long where a workflow is.** What a run measured (`measured:`, as JSON: every frame of a
registration or a selection) is most of the 100 000 and more characters that `status` gives of a whole
processing chain, and an assistant reads every character it asks for. So `--steps` and `--brief` cut a report
down to what is asked, and `picture` and `measure` take a step in the place of an id. The full reports are
unchanged: the skill has the assistant read a `measured:` line where it is the point (which subs were dropped,
and why).

**An image in numbers** (`measure`, `measure.ts`). A picture of a linear image is stretched for showing, each
by itself, so two pictures cannot be compared by eye for how even their backgrounds are, and neither says
whether a stretch clipped. `measure` reads what the engine keeps beside every picture ("The real values"
([engine.md](engine.md)): the statistics and the histogram of the image at its full size, and its values
reduced as the small picture is), runs nothing, and prints for each channel: its levels (minimum, the 1 %
level, median, 99 %, 99.9 %, maximum), the share of its pixels at 0 and at `BLOWN` (0.99) or above, and its
noise (1.4826 × MAD); the sky and the subject, as the medians of the darkest tenth and the brightest twentieth
of the blocks of the reduced image (12 across; a block is the median of its pixels, so a star in it does not
count), each with its colour as every channel's distance from the mean of the three; and a map of the blocks
less the sky in units of the noise, with how far the darker half of them spans, which is where a gradient
shows. The skill has the assistant judge a gradient correction and a stretch by these, before and after, and
has it iterate on a stretch until nothing is blown or crushed and the sky is dark, neutral and even. The
shares, the blocks, the sky and the subject are `shared/src/picture/health.ts`, which the editor says the same
by under its live pictures and on the steps' pictures ("The health of the result" ([editor.md](editor.md))).

**Who made a save** is kept with it. A save may name its `source` (`{ kind: "assistant", agent? }`,
`isSaveSource`); one without is the user's own, from the editor. `apply` always sends one, with the `agent` it
can tell: `--agent` or `FASTERISM_AGENT`, or else what the environment gives away (Claude Code, Gemini CLI
and Codex set variables of their own in the shells they run commands in). The history line of the save has it
(`workflowhistory.ts`), the list of saves gives it back, and the history panel marks such an entry with
"Made by Claude" (or "an AI assistant" where it is not known which) on the assistant's own logo where the app
has one (`web/public/agents/`, which says where each file is from and how to add one), or else on the icon for
any AI. `groupSaves` never puts saves by different hands into one entry: the user's, an assistant's, another
assistant's.

## The Claude panel

The first button of the editor's toolbar (Claude's mark), and "Show Claude" in the ☰ menu (which is on every
page: the list of workflows has no toolbar) open Claude Code in a terminal at the left of every page
(`web/src/app/claude/`), running in the app's own folder, as the user, with the skill above and a note before
every prompt of what the user is looking at. The terminal is a pseudo-terminal (`node-pty`, an optional
dependency: its native part may not build everywhere, and the rest of the app needs none of it) held by a
process of its own (`server/src/claudehost.ts`), so that the session outlives the server's restarts; the
server passes the panel's socket on to it (`server/src/claudeapi.ts`). It is only there while the service
listens on the loopback address.

Whether the panel is open and how wide it is are remembered in the browser (`ClaudePanel`, local storage). The
width is shared by every tab of the app, live: each step of a drag of the panel's edge (or of its arrow keys)
is written at once, and the other tabs' panels follow it by the `storage` event, each fitted to its own
window, so that going from one workflow's tab to another's the panel is the same.

It is turned on and off on the Settings page (Claude tab, `claude.enabled`): off in a new installation, as it
needs Claude Code installed and signed in. Off, the menu's entry is disabled (never hidden) and the server
tells a panel that connects anyway so. The tab says what the panel is for, how it runs and what it needs, and
"Check" (`POST /api/claude/check`, `server/src/claudecheck.ts`) tries each need in turn, for real, stopping at
the first that fails: the service only for this computer; a pseudo-terminal, opened on a small program; Claude
Code, found where the panel looks for it and run for its version; and signed in, which only an answer can
tell, so it sends Claude one short message (`claude -p`, in a temporary folder).
