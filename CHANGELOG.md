# Changelog

What changed in each version of Fasterism, newest first, for the people who use it. Versions follow
[semantic versioning](https://semver.org/): while the first number is 0, the second is raised for new features
and the third for fixes.

## 0.1.0 (2026-12-04)

### Sharing a workflow

- **Share this workflow…** (in the menu, while a workflow is open) makes one `.fasterism` file of the workflow:
  every step and setting, the picture and the numbers of every step, the finished JPEG, the write-up, and the
  masters its processing starts from. The frames stay behind, so a night's work of tens of gigabytes is shared
  as roughly a hundred megabytes. The dialog says what goes into the file and how big it will be before it is
  downloaded. Nothing is generated to share: generate the workflow first.
- **Import a shared workflow…** (in the menu) adds such a file to your workflows. The steps up to the masters
  come as they were run: they show their pictures, status and settings, say "Shared", and cannot be changed,
  deleted or run again, since their frames are not there. Everything after the masters is yours to change and
  generate. A composite that holds such steps still opens, and shows their settings disabled with why.
- **Masters fetched when they are needed.** A workflow downloaded from fasterism.com is a few megabytes: it comes
  without its masters, and each is fetched from the site the first time a step needs it, and checked against
  the workflow before it is used. The step says how far the download is.
- The folders of your frames are left out of a shared workflow: where you keep them is nobody else's to know.
- What came with an imported workflow is removed once the workflow is deleted from the trash, and is no part of
  the cache: "Clear cache" does not touch it.

### The viewer

- A read-only build of the editor (`npm run build:viewer -w web`), which fasterism.com shows shared workflows
  with: the whole workflow fitted to the height of its window, composites that open, pictures that enlarge, the
  write-up's text on its step, and a setting's help wherever the pointer rests on its name. It has no server
  behind it and nothing in it can be changed.

### Changed

- **Separate stars is now Reduce stars**, and is found under Stars, not Masks. Workflows that use it open as
  before.
- A step's rename keeps everything else the step carries.

### For developers

- `docs/sharing.md` describes the shared file, importing, the steps that came with a shared workflow, files
  fetched when they are needed, and the viewer.
- The website keeps a built copy of the viewer: after a change to a tool, a step or the editor, build it again
  there (`npm run viewer` in the website's repository) and release the site (see `CLAUDE.md`).
