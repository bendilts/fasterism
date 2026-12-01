# Canvas principle

No free x/y per step. The workflow's data structure carries enough spatial structure for an automatic layout
that makes room when blocks grow or steps are inserted, yet connecting or disconnecting a line must never
reshuffle the canvas: where a step sits is the user's choice, how much space it takes is the layout's job.

The structure (`shared/src/workflow/`): a workflow is a `graph` (nodes, and edges between their ports) plus a
`layout` that the executor never reads, and a `title` (the name of its file, see "Workflow files"
([workflow-files.md](workflow-files.md)); changed in the toolbar, which renames the file; the JPEG of a JPEG
step with no file name of its own is downloaded under it). The layout is an ordered list of columns, an
ordered list of rows, and each (column, row) cell holds one node or nothing; pixel positions and sizes are
computed from that. Edge edits touch only the graph, so they cannot move anything.

Each kind of id has its own prefix and its own template-literal type (`node_`, `edge_`, `in_`, `out_`, `col_`,
`row_`, `frame_`), so mixing them up, or using a string nothing has validated, is a compile error. After the
prefix an id is letters, digits, `_` and `-` only (`ids.ts`): ids are joined into longer names (a step inside
composites is `node_a/node_b`), which no id may be mistaken for. Every id the app makes is of that form
(`node_7`, `node_light_frames`); a file from elsewhere with any other is refused when it is read.

## Rows and spans

Every row of the canvas is of one height (`ROW_HEIGHT`, 96 pixels, in `shared/src/workflow/span.ts`), and a
step is as many rows tall as its **span** says: `layout.spans` has it by step (a whole number from 1 to
`MAX_SPAN`; a step with no entry spans one row). A step's cell is its top one, and the cells under it as far
as it spans are covered by it: nothing else is in them, the rows are rows of the layout, and a layout where
two steps lie on one cell is not a layout (`consistency.ts`). `placed`, `spanOf` and `occupants` in
`layout.ts` are how the rest of the code asks. So a step never makes its row taller, and a tall step leaves
the rows beside it to whatever is there: no room is empty because of a step in another column.

What does not fit in a step's rows is not shown until it is asked for ("A step on screen"
([editor.md](editor.md))): a step does not scroll. So a new step gets the span that shows what matters
most of it (everything, for most tools; of a tool whose layout puts settings under headings, as far as the
first heading, with room for the button that offers those), `expectedSpan(step)`, known from the step alone, since the server's edits need it as much as the editor's. For
a tool whose steps were measured it is the height read off the page: `scripts/measure-steps.ts` opens a
workflow with one step of every tool in Chrome (Playwright) and writes `shared/src/workflow/measured.ts`, by
tool id; run it again after a change to how steps are drawn, or after a tool is added (`npm run build -w web`,
then `node scripts/measure-steps.ts --settings <a settings file whose home directory may be written to>`). To
that are added a line of status (a step is measured before it is generated), what a step shows only once it is
generated where that is what it is for (the write-up's text), the settings the step shows beyond those a new
one shows, "Invert mask" with a line to its mask, what some bodies say of what they are brought, and room for
two of the ports a step shows only as they come into use ("Ports shown as they come into use"
([tools.md](tools.md)); a step is measured showing the ports a new one shows, and is never made taller for a
line). Anything else (a composite, whose height goes by what it shows; an Input or Output step, which shows
the picture of an image it is brought; a tool that is not in the table) gets an estimate from its ports,
whether it shows a picture and the settings it shows first, whose numbers in `span.ts` mirror what the editor
draws. Where a step is counts for some of this (`Around`: its lines), so a step that gets a line later may
come to need more than it was given. The edits that add a step take a span of their own instead where the
caller knows better. The user changes a span by the step's lower edge (the edit `resizeStep`), the assistant
with its `resize` (its `tool <id>` says how tall a new step is, and its `show` where a step is too short for
all of it), and Clean up never does.

A step that needs cells that are taken makes room downwards by whole rows, so that what was aligned stays
aligned: new rows are put in where the first taken cell is, and what is from there on moves down in every
column (`makeRoomBelow` in `edit.ts`; adding a step, and making one taller). A step that is moved or dropped
onto others pushes them right instead, as it always did, and a pushed step that spans several rows pushes what
it comes to lie on in turn (`makeWay`).

Where more lines pass between two rows than the usual gap holds, the rows on both sides are taller by what the
lines need (`rowHeights` in `canvas-lines.ts`), so a step is never less tall than its span says.

## Frames

A **frame** is a rectangle of the canvas with a title and a colour, which says what the steps in it are there
for: the lane of one filter, the stretch, the finish. It is part of the layout (`layout.frames`, by id,
`frame_…`): its first and last column and its first and last row, by their ids, its `title` and its `colour`
(one of `FRAME_COLOURS`: names, which the editor draws in its theme's colours). Nothing else says which steps
are in a frame: **a step is in it by being in its cells** (`framedSteps`, `frameMembers`, `frameAt` in
`layout.ts`). The executor never reads it, like the rest of the layout, so a frame changes no fingerprint. The
inside of a composite has frames of its own, as it has a layout of its own.

No two frames share a cell (there is no frame in a frame), and a step is in a frame with all the rows it spans
or with none (`consistency.ts`; `frameProblem` says why a rectangle cannot be a frame). A frame may be empty,
and may reach past the last step: the columns and rows it names are kept, where empty ones at the far end are
otherwise dropped.

**Every edit that moves steps carries the frames** (`edit.ts`, which does all of it by position on a `Grid`
and writes the frames back with the ids those positions have then: `laidOut`). What an edit must not do is
carry a step over a frame's edge that it was not told to:

- A step added or dropped in a cell of a frame is in that frame; one dragged out of its cells is out of it.
  The frame stays where it is.
- But **a frame whose every step is moved goes with them** (`carriedFrames`; `moveSteps`, so a drag and the
  arrow keys alike): by the same distance and as it is, its empty cells too, and what it comes to lie on makes
  way as for a frame that is moved. Into new rows it takes as many as it has. `landing` keeps such a frame on
  the grid with the steps. **Frames that are selected with the steps go the same way** (`frames` of
  `moveSteps`, `steps` of `moveFrames`: one move, whichever of them was dragged), each with every step in it
  (`movedSteps`), an empty one too. What carries a frame is not put into another: `inside` naming a frame is
  then not heeded. So the one step of a frame cannot be dragged out of it; the frame is resized or removed
  instead.
- What is pushed aside is pushed **within its frame** (`makeWay` among the frame's steps), and where one of
  them is pushed past the frame's last column the frame grows that far. Among what is in no frame,
  **a frame is pushed as a whole**, with everything in it (`bodiesOf`, `pushOutside`): by a step that lands on
  it, and by a frame that grew or was moved onto it.
- Rows put in between two rows of a frame are rows of it (it grows); right above its first row or under its
  last they are outside it. A step that grows past its frame's last row gets rows that are the frame's; one
  that grows down onto a frame from above moves the frame down (`makeRoomBelow`, `clearOfEdges`).
- **At a frame's edge the place alone does not say which side is meant**, so the edits that put something
  there take `inside`: a frame, for in it (the frame grows by the column right of it, or by the new rows right
  above or under it), or null, for outside every frame (a frame the cell is in makes way). `insertStepInRow`,
  `insertStepInNewRow` and both kinds of `MoveTarget` have it; without it, the place says.
- A row that a move leaves with nothing in it is taken out of the frames it was in too, but never the last row
  of one.
- Grouping steps leaves the frame where it is, around the composite; expanding a composite in a frame grows
  the frame around what comes out.

The frame's own edits are `addFrame` (around a rectangle; `frameAround` gives the one around steps),
`resizeFrame` (another rectangle: no step moves, the steps in the new cells are in it), `setFrame` (title,
colour), `moveFrame` (with everything in it; what it lands on makes way), `moveFrames` (several, and steps
with them, all by the distance the one that is dragged goes, and no further than keeps all of it on the grid:
`framesLanding`) and `removeFrame` (the steps stay; also `removeItems` with `frames`).

Rebasing merges frames like steps (`rebase.ts`): a frame is mine if I changed it and else theirs, gone if
either removed it, and one I added gets another id where they added one under the same. A frame of mine that
no longer fits (it would share cells with one of theirs, or cut a step where it is now) is left out.

Clean up keeps what is in each frame in it (below, and "Clean up" ([editor.md](editor.md))). The clipboard
carries the frames that go with the copied steps as a move would carry them, and the ones copied themselves
(`copySteps`); `pasteSteps` puts them down as new frames. Steps pasted without one are in the frame they are
pasted into, or in none.

A workflow file says its version (`WORKFLOW_VERSION` in `workflow.ts`: 2, the rows of one height and the spans
described here), and one of any other version is refused when it is read. What is read as a matter of course
is a file whose steps lack a setting their tool has gained since: each such setting is at its default; and a
step of a tool that has given way to another is a step of that one, with its settings at their defaults and its
lines kept (`RETIRED_TOOLS`: Local normalization is read as Sky matching) (`withNewSettings`, `upgraded` in
`file.ts`; a save in a workflow's history and a saved composite likewise,
and a `.composite` file that says version 1 is read as one of version 2: `compositeFrom` in `composites.ts`).
