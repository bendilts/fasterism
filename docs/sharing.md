# Sharing a workflow

A workflow is shared as one file, `<title>.fasterism`, that holds the workflow and the images its processing
starts from, without the frames those were made of: tens of megabytes where the frames are tens of gigabytes.
Whoever imports it sees every step and setting, the steps that made the masters too, and can change and
generate everything after the masters. The menu has both ways: "Share this workflow…" (while one is open) and
"Import a shared workflow…" (`web/src/app/sharing/`).

**Where a workflow is cut** (`sharedCut` in `shared/src/execution/sharing.ts`). Every Stack step, every Files
step (which reads a folder of the machine it was made on), and everything upstream of one, is **kept as it was
run**; so is a step that came with a shared workflow itself. That is decided on the flat steps
(`flatten`, [engine.md](engine.md)), so it holds whatever composites the steps are in: a composite may hold
steps of both kinds. The files that a step after the cut reads from one before it (the masters, each with its
sidecar) are what **travels**. A workflow with no Stack is cut at its Files steps, whose files travel.

**What a kept step carries** (`ImportedStep` in `shared/src/workflow/imported.ts`, the step's `imported`): how
its run ended, its status line, how many files left each output, what it measured (`results`), the ids of its
pictures, the files that travel (`files`: name, content hash, size, sidecar), and of everything else it gave
the names and hashes alone (`listed`). It is part of the step, so it goes wherever the step goes: into a
composite, out of one, through a rebase, into the save history. The step's settings stay as they were, but for
the folders: every setting that names a folder of the machine the workflow was made on (a field with a folder
chooser: a Files step's folder, and what a composite shows of one) is left empty, in every step, as the
workflow is shared and again as one is imported (`withoutFolders`). Where somebody keeps their frames is
nobody else's to know.

**The file** (`server/src/sharing.ts`) is a tar archive (`server/src/tar.ts`: the server has no dependencies,
and writes and reads the format itself, as it arrives):

| in it | what |
|-------|------|
| `workflow.json` | the workflow, its kept steps carrying what their runs gave. It comes first, and says what else is to be there |
| `keywords.json` | the header keywords of every file the kept steps gave, by content hash: the frames stay behind, and a Write-up is made of their keywords |
| `share.json` | what the file is, for whoever shows it without importing it (`ShareManifest` in `shared/src/sharing.ts`): its title, how many steps, and its finished image (the file, the id of its picture, its size in pixels) |
| `runs.json` | what the steps after the cut gave where the workflow was made, by the id of the flat step, each as a kept step says it, with no files (`ShareRuns`). An import does not read it: those steps are run where the workflow is imported. It is for showing the workflow as it was |
| `writeup.json` | what the workflow's Write-up step gave, if it has one |
| `pictures/<id>.jpg`, `.large.jpg`, `.json`, `.size.json` | the pictures of every step, as the engine keeps them ("Pictures" ([engine.md](engine.md))) |
| `final/image.jpg` | the finished image: what the first JPEG step that was generated gave |
| `files/<hash>/<name>` | the files that travel, each with its sidecar beside it, as the cache keeps them (compact or plain) |

Everything is named by its content hash, so the parts can be kept apart from the workflow without anything
else changing. **Nothing is generated to share**: the files that travel have to be there (generated as the
workflow is now, and still kept by the cache), and where one is not, sharing is refused with which (409). What
a kept step gave is read from how its last attempt ended (the statuses) and its cache record, also one whose
files the cache let go of, which still names them. The dialog shows what goes along and how big the file is
before it is downloaded (`POST /api/workflows/share/plan`).

**Importing** (`importShare`) reads the archive as it arrives. The files go to
`<home directory>/.fasterism/imports/files/<hash>/<name>` and the pictures to `imports/pictures/`
(`server/src/engine/imports.ts`), the keywords into the engine's index by hash, and the workflow into the
library under its title ("name (2)" if that is taken), with a history that begins with "Import". Nothing of an
archive is trusted: only the names `workflow.json` gives are taken out of it, each at the size it says, and
every file is hashed and must be the one it is named as, or the import is refused (422) and nothing is added to
the library. The imports are no part of the cache: neither its cleanup nor "Clear cache" touches them, since
nothing there can be made again. **They go with their workflow**
(`pruneImports`): each time a workflow is deleted for good or the trash is emptied, what no workflow of the
library names any more, the trash counted, is removed, but for what was imported in the last ten minutes (its
workflow may not be in the library yet).

**Files fetched when they are needed.** A shared workflow may come without its files: its archive then has
`source.json` (`{ files }`: the address of a folder that has each as `<hash>/<name>`, its sidecar beside it),
and the import gives every file that did not come a `from` (`ImportedFile`, `withSources`): the address of its
folder. That is how fasterism.com hands a workflow out: a few megabytes to download and import, and each
master fetched the first time a step needs it (`fetchImported` in `server/src/engine/imports.ts`, from a
generation or a real preview; the step says "Fetching Stacked.fit: 12 MB of 28 MB" meanwhile). What is fetched
is written beside its place and renamed into it once whole, takes no more bytes than the workflow says the file
has, follows no redirect, and must be the file it is named as (its content hash) or is removed again. Nothing is
fetched but over https, or from this machine (`mayFetchFrom`: a site being tried out), whatever a workflow
says. Two steps that need one file wait for the one fetch.

**A kept step is never run** (`runStep` in `engine.ts`). In a generation it is done at once ("cached"), with
the status line, counts, results and pictures it carries, and gives the files that came with it, hashed where
they are like any file: so what reads a master finds the same content hash as where the workflow was made, and
on that machine everything after it is found cached. What it gave besides (`listed`) it gives as files that are
not there, as a cache record without its files does: enough for a step that reads no pixels (a Write-up, which
goes by hashes and keywords, and so says the same as the original), while a step that has to run on them fails
with "did not come with this workflow". A real preview reads the files of a kept step the same way
(`Arriving` in `realpreview.ts`), and the picture routes look in `imports/pictures/` after the engine's own.

**A kept step is not to be changed** (`keepsImported`). The editor's store makes no change after which a
kept step would be gone, have other settings or other lines into it, or have anything upstream of it changed:
the fingerprints of the kept steps, the lines that leave them not counted, must all still be there. So lines
out of them, and every step after them, are free; so are renaming and moving them, grouping them into a
composite and expanding one. On the canvas such a step says "Shared" with a lock, is drawn back with its
pictures and status as they are, takes no pointer in its settings, and offers neither Delete nor Run again; a
composite is one when everything inside it is, and is still opened to look at what is inside. A composite that
holds kept steps and others shows the settings of the kept ones disabled, with why (`kept` in
`composite-step.ts`: a promoted setting one of whose targets is or holds a kept step). The editor shows
what the step carries as its last attempt (`importedRecord`, `StepStatuses.records`), whatever the server
knows.

## The viewer

fasterism.com shows a shared workflow with **this app's own editor**, read-only, so that nothing of a tool or a
step is written twice and what the site shows is what the app shows. `npm run build:viewer -w web` (the build
configuration `viewer` of `web/angular.json`, into `web/dist/viewer/`) builds the app from another entry point,
`web/src/viewer.ts`: the editor alone (`ViewerApp`, `web/src/app/viewer/`), with no header, menu, start page or
settings, as static files that any web server can hand out, in a frame of a page that says where the workflow's
files are (`index.html?files=<a path on the same site, ending in "/">`; anything else is no place at all).

- **The document is locked** (`WorkflowStore.locked`): `readOnly` holds for good, as it does while an earlier
  version is looked at, without the frame around the canvas that says "this is the past" (`past`). No step is
  told from another as "Shared" there: all of them are only looked at.
- **Only what looks is left.** There is no toolbar: the zoom floats in the lower right corner of the canvas
  (`editor-toolbar.scss`, `afloat`), and a setting's help is always on (`HoverHelp.on`), the names of settings
  and tools taking the pointer for that alone where a step otherwise takes none (`styles.scss`). What needs the
  app's server or the user's machine is not shown: "Browse…" beside a folder, a JPEG or TIFF step's Download,
  the Write-up step's copy buttons, and in the enlarged picture "Open in Siril" and the full-resolution switch
  (the bigger picture is all there is, whatever was last chosen in the app).
- **The canvas is the workflow and no more** (`CanvasView.bare`): none of the empty column and row beyond it
  that the editor keeps to add to, and none of the empty cells it fills the window with, which nobody could put
  anything in. Each level (the workflow, and the inside of each composite as it is opened) is first shown from
  its top left corner, zoomed out until its whole height is in the window (`fitHeight`; never in, and as far out
  as 10% there): nothing scrolls up and down until whoever looks zooms in, and a window that changes height
  meanwhile is fitted again. The place and zoom last looked at are not remembered from one visit to the next
  (`CanvasMemory.restore`): the next workflow shown there is another one as likely as not.
- **Shown on its own** (not in a frame) it has a bar of its own (`ViewerApp`): the app's name, the workflow's
  title (the tab's too), how many steps it has, and "Back" to the page it was opened from (`?back=`, a path of
  the same site or nothing). In a frame the page around it says all that, and there is the editor alone.
- **Confined to one composite** (`?inside=<the ids of the steps that lead to it, joined with "/">`,
  `insidePath`; `WorkflowStore.confine`): it shows the inside of that composite and nothing around it, which is
  how the site shows a composite as the workflow it comes from used it. The document is still the whole
  workflow, so every step inside has its settings, its picture and its status as there, and the Input steps show
  what arrived from outside; but `leaveTo` goes no further out than the composite, the breadcrumb (there only
  once a composite inside it is opened) begins at it, and the bar of the viewer on its own names it in place of
  the workflow. A workflow that has no such composite shows a line saying so, not the rest of the workflow.
- **One composite step alone** (`?step=<its place, as for ?inside=>`, `stepPath`): the composite from outside,
  as the step it is on a canvas it was added to, with its ports, the settings it shows (their ranges, their
  sliders) and the picture it displays, and nothing of the workflow around it. The stand-in makes the workflow
  of it (`stepAlone`: that step in the first cell, as tall as it was, no line to it), and answers for its
  steps with what the steps of the same places gave in the whole workflow (their fingerprints are others,
  nothing arriving at them). The site shows it at the top of a composite's page. In a frame there is no zoom,
  nothing scrolls and nothing of the viewer is behind the step (the frame is transparent, so the step stands on
  the page's own background; `?scheme=dark` or `light`, `schemeOf`, makes the viewer of the page's kind whatever
  the browser prefers, without which a browser paints a frame of the other kind opaque),
  nothing zooms the step (`CanvasView.still`), no help comes up over it and its picture is not a link to a
  larger one, for which the frame has no room (`WorkflowStore.single`: it is a
  picture of the step, and the page beside it does the explaining), and the page is told two things with `postMessage`, to its own site only
  (`viewer-app.ts`): how large the step is as drawn (`STEP_SIZE`, with as much room right of it and under it
  as the canvas leaves before it, and how much that is), so that the frame is made that large and put where
  the step is to stand; and that the step's inside was asked
  for (`STEP_OPENED`), which is not shown here: the step stays, and the page leads to where it shows the
  inside. A composite shows a picture only if it has an Image to display step inside, and settings only if
  some are promoted: one with neither is its ports and no more.
- **A stand-in answers for the server** (`stand-in.ts`). `fetch` is replaced: the workflow is the folder's
  `workflow.json`, how each step's last attempt ended is `runs.json` by the step's fingerprint (the kept steps
  say it themselves), what the Write-up step gave is `writeup.json` (so the step shows its text), the
  generations' event stream is one that opens and stays silent (the editor asks about the steps only while it is
  connected), the settings are the defaults, there are no generations, and every other request to
  `/api/` is answered "not found" without leaving the page. So nothing of the editor knows that it is the
  viewer: it shows what it would show of a workflow whose server knows no more. The pictures are files of the
  folder (`picturesFrom` in `shared/src/generation.ts`: `<id>.jpg`, `<id>.large.jpg`, and the bigger one for the
  picture at the image's own size, of which there is none), and a picture's size is `<id>.size.json`.
- The page has no inline script (no inlined critical styles: `inlineCritical` is off in the configuration), so
  that the site can let it run its own scripts and nothing else.

**The site keeps a copy of the build**, committed in its repository (`npm run viewer` there builds this and
copies it). So a change here to anything the editor draws, or to what a workflow file is, **is not on the site
until the viewer is built again and the site released**: do both with every release of the app (CLAUDE.md).

| route | what |
|-------|------|
| `POST /api/workflows/share/plan` | `{ path }`: what the file of this workflow would hold (`SharePlan`), or 409 with what has to be generated first |
| `GET /api/workflows/share?path=` | the file, made as it is sent |
| `POST /api/workflows/import` | the body is the file; `?name=` to call the workflow something else. Answers `{ path }`, or 422 with why the file cannot be used |

The last two are raw routes (`rawRoute` in `server/src/api.ts`): they read the request or write the answer
themselves, as neither fits in memory as JSON.
