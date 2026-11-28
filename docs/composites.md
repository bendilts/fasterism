# Saved composites

A composite step can be kept for re-use, in other workflows and by other people. **Save composite for re-use**
in the ☰ menu (there while a workflow is open, enabled while one composite step is all that is selected;
`web/src/app/composites/composite-saver.ts`) writes it to `Composites/<its name>.composite` in the home
directory, beside `Workflows` (the folder is made when the first one is saved). A step with no name of its own
is given one first, in a dialog, and the step is then called that too (an edit, undone like any other); if
there already is a saved composite of that name, the dialog asks whether to replace it or to save under
another name.

A `.composite` file is JSON (`shared/src/workflow/composites.ts`): the composite step, whole, with its
sub-workflow and its promoted settings. As with workflows, its name is the name of its file, whatever the step
in the file is called, and it is checked like a workflow when it is read (and gets the settings its tools
gained since). A file put into the folder by other means is a saved composite like any other.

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

| route | what |
|-------|------|
| `GET /api/composites` | every saved composite and folder, each composite with when it was written and, if it cannot be used here, why |
| `GET /api/composites/steps` | the ones that can be used, each with its step: what the tool search offers |
| `GET /api/composites/file?path=` | `{ fileName, text }`: the file as it is, to download |
| `POST /api/composites/save` | `{ path, composite, replace }`: writes the file; `composite` is the parsed content of a `.composite` file, checked by the server (422); 409 if there is one already and `replace` is false |
| `POST /api/composites/folder` | `{ path }`: a new folder |
| `POST /api/composites/move` | `{ kind, from, to }`: rename, move, or both (`kind`: `composite` or `folder`) |
| `POST /api/composites/delete` | `{ kind, path }` |

Each answers with all of them, as `GET /api/composites` does, except the two other GETs.
