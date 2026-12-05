# Saved composites

A composite step can be kept for re-use, in other workflows and by other people. **Save composite for re-use**
in the ☰ menu (there while a workflow is open, enabled while one composite step is all that is selected;
`web/src/app/composites/composite-saver.ts`) writes it to `Composites/<its name>.composite` in the home
directory, beside `Workflows` (the folder is made when the first one is saved). A dialog asks first what to
call it, starting with what the step is called, and when it is to be used ("When to use it" below, which may
be left empty). A step with no name of its own is then called what was typed (an edit, undone like any other);
if there already is a saved composite of that name, the dialog asks whether to replace it or to save under
another name.

A `.composite` file is JSON (`shared/src/workflow/composites.ts`): the composite step, whole, with its
sub-workflow and its promoted settings, and what is said of when to use it. As with workflows, its name is the name of its file, whatever the step
in the file is called, and it is checked like a workflow when it is read (and gets the settings its tools
gained since). A file put into the folder by other means is a saved composite like any other.

**When to use it.** A file may say when and how its composite is to be used (`guidance`, a text of up to
`MAX_GUIDANCE_LENGTH` characters; left out where there is none): what it is for, what to connect to it, which
settings matter. It is the file's, not the step's: no workflow the composite is put into has it. The dialog of
"Save composite for re-use" always asks for it with the name (starting with what the composite it would
replace says); the start page shows it beside each composite and changes it with **Notes**
(`POST /api/composites/guidance`, which writes the file again with it and the step as it was read); a file
that is uploaded or dropped keeps what it says, and the dialog after a drop shows it. It is written for two
readers: the user, and an assistant, which reads every composite's words when it starts (`tools` of
`npm run workflow` prints them under each composite, and the skill has it follow them:
[assistant.md](assistant.md)).

The saved composites are the first part of the tool search, "Your composites", in the order of their folders.
**Picking one puts a copy of the step into the workflow**, as for a standard workflow: no workflow refers to
the file, and renaming, changing or deleting the saved composite changes none.

On the start page, under the workflows, **Composites** (`composite-library.ts`) is the folder as a tree: a
composite or a folder is renamed where its name stands, deleted after asking (a folder only when empty), and
moved by dragging onto a folder or with "Move to…", as workflows are. **Upload…** takes `.composite` files
from the computer (into the top, or into a folder from its line), each under the name of its file. One that is
no composite, or uses a tool this build does not have, is not taken, and the page says which and why; one with
the name of a composite that is there asks whether to replace it. **Download** hands the browser a composite's
file as it is on disk. A file that cannot be used here is listed with the reason, can be downloaded, moved and
deleted, and is not offered in the tool search.

**Dropping a file** (`composite-installer.ts`, `composite-install-dialog.ts`). A `.composite` file dropped
anywhere on the app's window, whatever page is showing, is installed: saved to the top of the Composites folder
under the name of its file, as Upload… does (`POST /api/composites/save`). While files are dragged over the
window it is covered with where to drop them; the window takes the drop before anything in the page hears of it
(a listener on the document, in the capture phase), so the browser never opens a dropped file in place of the
app, and a drag of the app's own (a line of a list, which carries no files) is left to its list. A dialog then
says what was installed and how it is used (add a step, and pick it under "Your composites"), with a picture of
the tool search (`web/public/help/install-composite.png`: taken from the app with one composite installed; take
it again if the tool search changes its look). A file with the name of a composite that is there is asked about
first (replace it, or keep the one there); one that is no composite, or that the server does not take, is said
with why. The tool search and the start page's list have it at once (`SavedComposites.refresh`,
`CompositeInstaller.changes`). This is how a composite downloaded from fasterism.com is added.

**The site makes these files too.** fasterism.com publishes composites of the workflows shared with it, each on a
page of its own, and writes each one's `.composite` file itself, from the workflow (its
`server/src/examples/composites.ts`): the step in this envelope, with `COMPOSITE_FORMAT` and the version that
goes with the workflow's. So a change to the envelope, or a new `COMPOSITE_VERSION`, is not finished until the
site knows it (`FILE_VERSION` there), as with the viewer ([sharing.md](sharing.md), "The viewer").

| route | what |
|-------|------|
| `GET /api/composites` | every saved composite and folder, each composite with when it was written, what it says of when to use it and, if it cannot be used here, why |
| `GET /api/composites/steps` | the ones that can be used, each with its step and what it says of when to use it: what the tool search offers, and what an assistant reads |
| `GET /api/composites/file?path=` | `{ fileName, text }`: the file as it is, to download |
| `POST /api/composites/save` | `{ path, composite, replace }`: writes the file; `composite` is the parsed content of a `.composite` file, checked by the server (422); 409 if there is one already and `replace` is false |
| `POST /api/composites/guidance` | `{ path, guidance }`: what the composite's file says of when to use it, from now on ("" for nothing) |
| `POST /api/composites/folder` | `{ path }`: a new folder |
| `POST /api/composites/move` | `{ kind, from, to }`: rename, move, or both (`kind`: `composite` or `folder`) |
| `POST /api/composites/delete` | `{ kind, path }` |

Each answers with all of them, as `GET /api/composites` does, except the two other GETs.
