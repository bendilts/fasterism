# Developer documentation

How Fasterism is built and why it works the way it does. (What it is for, and how to install it, is the
[README](../README.md) at the root.)

Fasterism is a standalone node-graph workflow builder for astrophotography, shaped like ComfyUI: one
terminal-run Node.js service that executes the workflows and serves the Angular editor. The pixels are worked
on by Siril 1.4, run from the command line, a process for each step; by StarNet and RC Astro's command line
tool where they are installed; and by arithmetic of the app's own, in Python and in TypeScript.

```
npm install
npm run serve          # http://localhost:7400 — app + API on one port, both rebuilt/restarted on change
npm run serve -- --port 7401
```

Both `npm run serve` and `npm start` open the app in the browser once the service listens (`serve` waits for
the first build too, and does not open it again when it restarts the server); `--no-open` or
`FASTERISM_OPEN=0` does without.

A new installation opens on the setup wizard ([setup.md](setup.md)), which finds Siril and checks that it
runs, makes the app's own Python environment, asks for the home folder and the filters, and offers Claude.

| path | what |
|------|------|
| `shared/` | code used by both sides, imported as `@fasterism/shared/<file>`: the runtime validators (`src/validator.ts`), the workflow model (`src/workflow/`), the tools (`src/tool/`), what is worked out of a workflow before it is run and of a run afterwards (`src/execution/`), the arithmetic the pictures and the live previews share with the engine (`src/picture/`), the API payload shapes (`src/api.ts`, `src/generation.ts`), the settings (`src/settings.ts`) |
| `server/` | the service (TypeScript, run directly by Node ≥ 22.18, with no third-party runtime dependencies but the optional `node-pty` of the Claude panel): `/api/*` is the JSON API (`src/api.ts`, add routes with `route()`), every other path is the built Angular app (`src/static.ts`), and `src/service.ts` tells the two apart for each request; `src/engine/` executes the workflows |
| `server/worker/` | the engine's worker, in Python: one process for each job, which does the app's own arithmetic and runs Siril and the other programs ("The worker" ([engine.md](engine.md))). It runs in a Python environment of the app's own, made when it is first wanted |
| `web/` | the Angular app (the editor); built into `web/dist/web/browser`, which the server serves |
| `scripts/` | `serve.mjs`, the dev loop (`ng build --watch` + `node --watch server/src/main.ts`); `measure-steps.ts`, which measures how tall the steps are ("Rows and spans" ([canvas.md](canvas.md))); `help-index.mjs` and `help-coverage.ts`, for the help of the tools' settings ([tools.md](tools.md)); `icons.mjs`, which makes the icon font ("Icons", below) |
| `docs/brand/` | the name and its mark: what *Fasterism* and *f/asterism* mean, the icon and logo files, their colours ([brand/README.md](brand/README.md)) |
| `knowledge/`, `.claude/skills/` | not developer documentation: what an AI assistant reads to help a user process images, and how it works on their workflows ([assistant.md](assistant.md)) |

Other commands: `npm test` (shared and server: `node --test`; web: vitest), `npm run typecheck` (all three
packages, the web app's templates and specs included), `npm run lint` (ESLint; no explicit `any`),
`npm run format` (Prettier; `format:check` only looks), `npm run build && npm start` (production build, server
compiled to `server/dist`, shared to `shared/dist`), `npm run workflow` (the assistant's command:
[assistant.md](assistant.md)), `npm run build:viewer -w web` (the read-only editor the website shows shared workflows with: [sharing.md](sharing.md), "The viewer"), `npm run test:gpu` (the web app's specs of its WebGPU arithmetic, in a headless
Chrome). The tests need neither Siril nor Python: those of the engine run a stand-in for the worker
(`server/test/fake-worker.mjs`), and what the worker's Python does is not under `npm test`.

**Icons.** An icon is a Material Symbols name drawn by the font's ligatures: `<span data-icon="close"
aria-hidden="true"></span>` (`web/src/styles.scss`), or the `icon-font` mixin with the name as `content`. The
font the app carries, `web/src/icons/material-symbols-outlined.woff2`, **holds only the icons the app uses**
(about 12 kB; the whole font is half a megabyte, which the website's viewer would hand to every visitor), and
`names.json` beside it says which. **After using an icon the app did not use before, run `npm run icons`** and
commit `web/src/icons/`: an icon that is not in the font is drawn as its letters. The script
(`scripts/icons.mjs`) reads the names from the source (`iconsUsed`: `data-icon="…"`, the quoted names in an
`[attr.data-icon]` expression, a stylesheet's `content`, and any quoted text of a `.ts` file that is the name
of an icon, so that one held in the code and given to a template is found; a name put together from pieces is
not, so write names out), asks Google Fonts for a font of exactly those (`icon_names`; it needs the network,
and sends nothing but the names) and writes both files. `shared/test/icons.test.ts` fails while `names.json`
is not what the source uses, so `npm test` says when the font is behind; `npm run icons -- --check` says which
names. `@material-symbols/font-400` is still a dependency for one thing: its list of the icons there are, which
tells a name from any other text in a `.ts` file. The list lacks older names that the font still draws
(`expand_more`), so a name written in `data-icon` or a stylesheet is taken as it stands; one held in the code
must be in the list, or it is not found. The site's viewer is built from this app, so a new icon also means a new
viewer there.

Server options: `--port` (7400), `--host` (127.0.0.1), `--web-dir`, `--settings`, `--no-open`; or
`FASTERISM_PORT` / `FASTERISM_HOST` / `FASTERISM_SETTINGS` / `FASTERISM_OPEN=0`. The service
has no login. What keeps other web pages out is `refusal` in `server/src/api.ts`: a request that changes
something must come from the app's own page (its `Origin` is the host it was sent to), and while the service
listens on the loopback address only it answers to `localhost`, `127.0.0.1` and `[::1]` and to no other `Host`
(403 otherwise).

The server and shared sources use only erasable TypeScript with `.ts` import extensions, so Node runs them
without a build step. In dev the browser does not reload by itself after a rebuild: refresh the page.

## The documents

| File | What it covers |
| --- | --- |
| [canvas.md](canvas.md) | The canvas principle: a graph plus a layout of columns and rows, no free x/y; ids; rows of one height and the rows a step spans; frames around areas of the canvas |
| [workflow-files.md](workflow-files.md) | The library of workflows on disk, the start page, saving, the trash, history, several editors at once, rebasing, live updates |
| [starting.md](starting.md) | Start from your frames: the scan of a folder of lights, the choices, the plan, and the workflow built of it |
| [checks.md](checks.md) | Checks: what a generated workflow gave measured phase by phase, the stretch guess, noise stars, and the fixes offered |
| [sharing.md](sharing.md) | Sharing a workflow as one file without its frames, importing one, and the steps that came with one: kept as they were run, never run again, not to be changed; files fetched when they are needed; the viewer, the read-only build of the editor that fasterism.com shows workflows with |
| [composites.md](composites.md) | Saved composites: the library of composites and how one is reused |
| [assistant.md](assistant.md) | AI assistants on the same workflows (`npm run workflow`), the knowledge base and the skill, and the Claude panel |
| [editor.md](editor.md) | The editor: a step on screen, the steps with editors of their own and their live pictures, selecting, copying, moving, lines, the keyboard |
| [tools.md](tools.md) | Tools: the Siril tools and what their commands are, the app's own, steps over sets, empty inputs, settings shown on a composite, live previews, second images |
| [generating.md](generating.md) | Generating steps, what a run gives, the mask, JPEG, TIFF and the write-up, Open in Siril |
| [engine.md](engine.md) | The engine: execution, the cache, the worker and how Siril is run, pictures, real previews, extra outputs |
| [settings.md](settings.md) | The settings document and its tabs, and the check of what the app works with |
| [setup.md](setup.md) | The setup wizard of a new installation |
| [conventions.md](conventions.md) | Shared code between server and editor, no `any`, and event handlers in templates |

The documents name each other's parts by their headings or by the bold words that open a paragraph, in quotes
("Empty inputs", "A step on screen", "The cache"): `grep -rn "Empty inputs" docs/` finds the place. Source
comments refer to them the same way, with the file (`docs/engine.md, "The cache"`).

`knowledge/` is something else: guidance for an AI assistant about processing astrophotography with the app
(its own [README](../knowledge/README.md)).
