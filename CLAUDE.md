# Fasterism: notes for Claude Code

The root `README.md` is for people who install and use the app. Everything about how it is built is in
`docs/`, starting with `docs/README.md` (commands, the layout of the repository, and an index of the other
documents).

- Before changing a part of the app, read the document that covers it (the index in `docs/README.md` says
  which). The documents are precise about behaviour that is easy to break: saving and rebasing
  (`docs/workflow-files.md`), the canvas layout (`docs/canvas.md`), the engine, its cache and its worker
  (`docs/engine.md`), the tools and the Siril commands their settings become (`docs/tools.md`).
- A reference in a source comment like `(docs/tools.md, "Empty inputs")` names a heading or the bold words
  opening a paragraph in that file; `grep -rn "Empty inputs" docs/` finds it.
- When a change alters what a document says, change the document in the same piece of work. New behaviour that
  is worth knowing goes into the document of its part, in the same style.
- Fasterism is Siril's own: nothing in it may name or reproduce another astro-processing program (its name, its
  tools' names, settings or algorithms). Name a tool or setting as Siril's documentation does, or describe what
  it does; write the app's own arithmetic from first principles. `server/test/names.test.ts` fails on such names.
- `knowledge/` is not developer documentation: it is guidance for an assistant helping a user process images
  (`knowledge/README.md`), and the `fasterism-workflows` skill in `.claude/skills/` is how an assistant
  works on a user's workflows. Neither may mention this machine's own files or workflows: both are distributed.

- **The website shows workflows with this app's own editor** (`docs/sharing.md`, "The viewer"): fasterism.com
  hands out a read-only build of the editor, made from this repository and committed there. So a change here to
  a tool, a step's body, the workflow's form or anything else the editor draws is not finished until the viewer
  is built again and the site released with it: in `../fasterism.com`, `npm run viewer` (it builds this
  repository's `npm run build:viewer -w web` and copies it into `web/public/viewer/`), commit that, and deploy
  the site. Without it the site shows shared workflows with an old editor, and one made by a newer app may not
  be read at all. Say so when such a change is done, and do it when asked to commit or release.

- **The icon font holds only the icons the app uses** (`docs/README.md`, "Icons"). After using an icon that was
  not used before (a new `data-icon` name, in a template or in code), run `npm run icons` and commit
  `web/src/icons/`: without it the icon is drawn as its letters, and `npm test` fails.

Checks before calling a change done: `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm test`.
The tools are all compiled in (`shared/src/tool/`), so the tests are the same on every machine, and they need
neither Siril nor Python: those of the engine run a stand-in for the worker. What the worker's Python does
(`server/worker/`) is not under `npm test`: a change there is tried by generating a step that uses it.
