# Workflow files

Workflows are kept in the `Workflows` folder of the home directory (created when first needed), in whatever
folders the user sorts them into. A workflow's file name is its title: `Workflows/Nebulae/Wizard SHO.workflow`
is the workflow "Wizard SHO", whatever the file's content says, and renaming it in the app renames the file.
The API names a workflow by its library path, the folders and the name without the extension
(`Nebulae/Wizard SHO`; shapes and rules for names in `shared/src/workflow/library.ts`, the files in
`server/src/library.ts`).

**The start page** (`web/src/app/files/workflow-selector.ts`, at `/`) is the whole library: the workflows
edited last as cards on top, then the tree of folders. A click opens a workflow in the editor
(`/workflow?path=Nebulae/Wizard SHO`); each folder offers a new workflow or folder inside it; a workflow or a
folder is renamed where its name stands, deleted (a workflow goes to the trash at once, with Undo; a folder,
only when empty, after asking), and moved by dragging it onto a folder, or with "Move to…", which lists the
folders to choose from (the way that needs no dragging: for the keyboard and for a touch screen). What can be
done with a line shows when the pointer or the keyboard is on it, and always where there is no pointer to
hover with.

**A deleted workflow goes to the trash first**: the library's `Trash` folder, under the path it had
(`Nebulae/Wizard SHO` → `Trash/Nebulae/Wizard SHO`, "name (2)" if that is taken), with its history. The start
page lists the trash below everything else and never opens it by itself; in it a workflow can be restored (to
where it was, or beside it if that name is taken by now) or deleted for good after asking, and the whole trash
emptied. Nothing is created or saved in the trash, nothing moved into it or out of it but by deleting and
restoring, and the trash itself is not renamed, moved or deleted. The library of composites has a trash of its
own that works the same way.

**A folder is deleted only when it is empty on disk.** The library shows workflows and folders and nothing
else, so a folder that looks empty there may hold notes, pictures or a hidden folder, and none of that is
deleted unseen: the delete is refused (409) with the names of up to three of the things in the way. Only what
file managers leave behind (`.DS_Store`, `Thumbs.db`, `desktop.ini`) does not count, and goes with the folder.

**Every change is saved.** There is no Save button: whenever the editor's document is not the one the server
has, `WorkflowFile` (`web/src/app/files/workflow-file.ts`) sends it whole, one request after another, and the
toolbar says "Saving…" or "Saved". Undo and redo are changes like any other.

**A save that fails is tried again**, by itself: after 1 s, then after twice as long each time, up to 30 s,
and at once when the server is heard from again (the stream of generation events reconnects) or the document
changes. So it is when the server did not answer or said that it failed (5xx, as while there is no home
directory); what it refused as wrong (4xx) is not sent again until "Try again" in the toolbar, and once the
workflow can no longer be saved from here (below) never. A failure leaves open whether the server wrote the
save (its answer may be all that was lost), so when the workflow then turns out to be one revision on and to
be what was sent, that save went through, and there is nobody else's change to take in.

**Nothing unsaved is left behind without asking.** Leaving the editor (a guard on its route), opening another
workflow in it, and moving or deleting the open workflow from the start page all wait for what is still to be
saved (`WorkflowFile.mayLeave`). Only if that save fails is the user asked, in a dialog of the app shell:
"Stay", which keeps the changes and goes on trying to save them, or "Leave and lose the changes". A save that
goes through while the dialog is open answers it. Closing the tab asks the browser's own question, as before.

**Several can edit one workflow at once**: other windows and tabs, and whatever else saves it through the API
or writes its file (a script, an AI such as Claude Code). A workflow has a revision (how many saves its
history has), given when it is opened. Every save says which revision it is a change to (`base`); if the
workflow is at another one by then, or its file is not what that revision left (changed by other means),
nothing is written and the save is refused with 409, and the refusal has what was missed: `current`, the
workflow as it is now with its revision (a file changed by other means is in the history, and so has a
revision, by the time the refusal says so). The editor then **rebases**: the changes it has that the server
does not are made to that document instead, and saved again, to that revision (up to five times in a row;
somebody who saves faster than that is waited for like a server that fails). Nobody's work is undone and
nothing is asked.

**Rebasing** (`shared/src/workflow/rebase.ts`) is a three-way merge of workflows: of the last revision both
sides had, mine and theirs it makes theirs with what I did on top. Different steps, and different settings of
one step, are all kept; of the very same setting, mine stays. Ids are counted up, so steps and lines that both
added under one id are both there, mine under another id. A step is where I moved it or else where they have
it, and goes to the next free cell below if that one is taken by now (with the cells under it that it spans;
how many rows it spans is theirs unless this editor resized it); a step either side deleted is gone with its
lines; a frame is mine if I changed it and else theirs, and one of mine that no longer fits beside theirs is
left out; composites both changed are merged inside the same way. The result is checked like any workflow:
lines of mine that no longer fit beside theirs (both connected the one input) are left out, and a part that
still does not hold together is theirs as it is. The store rebases its whole undo history
(`WorkflowStore.rebase`), so undo takes back what was done here and leaves what they did.

**What others do shows at once.** Each window keeps a WebSocket to the server open (`/api/workflows/live`;
`web/src/app/files/live-socket.ts`, `server/src/live.ts`, and `server/src/websocket.ts` for the protocol
itself) and says on it which workflow it has open and at which revision. The server sends the workflow
whenever it is at another revision than the window has: after a save by anybody else (a save names its
`client`, who is not sent their own), when the connection opens (so nothing is missed while it was down; it is
opened again by itself), and after the file was written by other means: the folder of a workflow somebody
watches is watched, and a file found changed is read as opening it would read it, 100 ms after the last write,
so half a file is never sent and the change is a save in the history ("Changed outside Fasterism"). What
arrives is rebased onto like the `current` of a refused save. A workflow renamed or moved in the app is
followed (`moved`: the window's address and title change with it), a folder's workflows too. The socket is
opened for the app's own page only (its Origin is checked, as for every request that changes something).

**What cannot be carried on from** stops the editor with a dialog (a modal that its owner does not take away
cannot be closed: `modal.ts` opens the dialog again if the browser closes it, as a second Escape can). A
workflow that was deleted, or moved by other means than the app: a save to where it was answers 404, the
editor stops saving, and its dialog leads back to the start page. And a file that cannot be read as a workflow
when a save finds it changed (the 409 then has no `current`): the dialog's one way on is loading the page
again.

**The save history** of a workflow is `Workflows/.history/<same folders>/<name>.workflow.history`
(`server/src/workflowhistory.ts`): a log that only grows, one line per save, with the time and what was
changed ("Add Files": the label of the edit). A line holds a patch against the save before it
(`shared/src/delta.ts`, about as small as the edit), and every 50th a whole copy, deflated, so no version is
more than 49 patches away. Each line has the content hash of its version, which a version read back is checked
against. A file changed outside the app goes into the history as a save of its own when the workflow is next
opened. Moving or renaming a workflow in the app takes its history along, and so does putting it in the trash
and taking it out; deleting it for good deletes the history.

**What is written stays written.** A workflow, the settings and every other document of the user's is written
beside its file, synced to the disk and then renamed over it (`server/src/atomicwrite.ts`), and a line added
to a history is flushed before the save is answered: a power cut leaves the old file or the new one, never
half of one. On Windows a rename that is refused because another program has the file open for a moment (a
virus scanner, the indexer) is tried again for up to a second. The files the engine rewrites after every step
and can make again (`statuses.json`, the hash and keyword indexes, cache records) are renamed into place the
same way but not synced, which is what would take the time.

**A history that cannot be read** is never cut back to make it readable. The one thing ever taken out of a
history is a last line without its end, which is what a write that was cut short leaves, and in which nothing
was saved. Anything else (a line in the middle that is not a save, a first line that is not a history's) is
damage with saves after it that may be as good as ever, so the file is moved aside whole, as
`<name>.workflow.history.damaged-<time>` next to where it was, with a warning on the server's console, and the
workflow gets a new history whose first save is the file as it is, labelled
"History started again: the earlier one was damaged and set aside" (the other two labels of saves nobody made
in the editor are "Changed outside Fasterism" and "Before its history was kept"; `FOUND_LABELS`). The
workflow opens and saves as before; a window that had it open carries on from it like from anybody's save (its
revision is no more, so its next save is refused and rebased). What was set aside is the workflow's as its
history is: it moves with the workflow and is deleted with it. Nothing reads it again; it is there to get
saves out of by hand. A damaged history that cannot be moved aside is left exactly as it is, and opening the
workflow says why (422).

The **workflow history** button, the last but one of the editor's toolbar, opens the list of saves
(`workflow-history.ts`; in the place of the execution history if that is open, as that closes this one, and
with it a save being looked at), newest on top, the saves of one sitting as one entry: `groupSaves` starts a
new entry after two minutes without a save, or after twenty saves. An entry opens to show each save in it. A
click on an entry or on a save puts the workflow as it was then on the canvas, to be looked at: it scrolls and
zooms, composite steps open, but nothing can be changed (the store's `view`; `apply`, `undo` and `redo` do
nothing meanwhile), and a banner and a frame around the canvas in the colour `--history` say that this is the
past. **Revert to this version** makes it the document again as one more change: it is saved, can be undone,
and takes nothing out of the history.

| route | what |
|-------|------|
| `GET /api/workflows` | the library: every folder and workflow, with when each was last written |
| `POST /api/workflows/create` | `{ kind, path }`: a new, empty workflow, or a folder (`kind`: `workflow` or `folder`) |
| `POST /api/workflows/move` | `{ kind, from, to }`: rename, move, or both |
| `POST /api/workflows/delete` | `{ kind, path }`: a workflow in the trash, or an empty folder, for good |
| `POST /api/workflows/trash` | `{ path }`: puts a workflow in the trash; answers `{ library, path }`, its path there |
| `POST /api/workflows/restore` | `{ path }`: takes a workflow out of the trash; answers `{ library, path }`, where it is now |
| `POST /api/workflows/empty-trash` | deletes every workflow in the trash for good |
| `GET /api/workflows/file?path=` | the workflow and its revision |
| `PUT /api/workflows/file` | `{ path, workflow, label, base, client? }`: a save; answers with what it added to the history and the new revision, or 409 with `current` (the workflow now, and its revision) |
| `WS /api/workflows/live` | says `{ type: "watch", path, revision, client }` or `{ type: "unwatch" }`; hears `changed` (with `current`), `moved` (`from`, `to`) and `gone` |
| `GET /api/workflows/history?path=` | every save: version, time, label |
| `GET /api/workflows/version?path=&version=` | the workflow as that save left it |

The routes that share a workflow as one file and import one are in [sharing.md](sharing.md).

What goes wrong is answered with `{ error }` in words and a status that says what kind of thing it is: 400 for
a request that is not what the route takes, 404 for a workflow, folder or save that is not there, 409 for a
name that is taken, a folder that is not empty and a save to a revision that is no more, 422 for a file that
is there and cannot be used (a `.workflow` file that is no workflow, a damaged history, and on any route a
settings file that is not one), 503 while no home directory is set.
