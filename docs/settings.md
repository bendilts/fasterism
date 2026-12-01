# Settings

The settings are one versioned JSON document (`shared/src/settings.ts`), kept in
`~/.config/fasterism/settings.json` (`$XDG_CONFIG_HOME`, or `%APPDATA%` on Windows; `--settings` to use
another file) and edited on the app's Settings page (the ☰ menu, `web/src/app/settings/`), one tab per part:
General (the home directory), Write-up, Filters, Cache, Siril (which Siril, how many steps at once, and a
check of everything the app works with: below) and Claude (the panel: "The Claude panel"
([assistant.md](assistant.md))), with Save and Cancel below every tab. Beside the settings file, in its
directory whichever that is (`shared/src/configdir.ts`), are the two other things that are the app's and not
in the home directory: `python/`, the Python environment the worker runs in, and `siril.ini`, the
configuration file Siril is run with ("The programs" ([engine.md](engine.md))).

Besides the home directory they hold the Write-up defaults (what a Write-up step says for a line it leaves
empty: "The write-up" ([generating.md](generating.md))), the cache limits (see "The cache"
([engine.md](engine.md))) and the user's filters (`shared/src/filters.ts`: name in the `FILTER` header,
wavelength, bandwidth, narrowband, and `spccName`, what the filter is called in Siril's database of sensors
and filters, where spectrophotometric colour calibration reads its transmission from), which the filter
choices of composites offer; a new installation has L, R, G, B and 3 nm S, H, O, none with a name in Siril's
database. The Filters tab also holds the sensor (`sensor`: what Siril's database calls it, and whether it is a
colour sensor). The names are typed as Siril lists them, by hand: the app does not read Siril's database. A
filter's name there reaches a step through a filter choice that writes it (a part of the filter like the
others: "filter choice" ([tools.md](tools.md))); the sensor's is what a new spectrophotometric colour
calibration step starts with, as a mono or a colour sensor as the settings say, and so do the ones inside a
new standard block or saved composite (the Linear colour block's) whose sensor is still the tool's default
(`newStepUnder`, which the editor makes every new step through; any other step, and all of them while no
sensor is named, is as its tool makes it; the assistant's `add` does not go through it). Siril's console lists
the names it knows: `spcc_list monosensor`, `redfilter`, `greenfilter`, `bluefilter`, `oscsensor`,
`oscfilter`, `osclpf`, `whiteref`. The Cache tab has the limits, **Image files** (Original or Compact: the
setting `cache.imageFiles` below), and shows how big the cache is and how much of the disk is free (`GET /api/cache`:
`{ entries, bytes, withoutFiles, uncompressedFiles, uncompressedBytes, freeBytes, diskBytes }`, `withoutFiles`
being the entries of which only the record is kept, `uncompressedFiles` and `uncompressedBytes` the images that
are still plain, which the page says while the setting is Compact: they are compressed in the background while
nothing is being generated, "Compact image files" ([engine.md](engine.md))), and has "Apply limits now" (`POST /api/cache/apply-limits`, the saved limits, leaving what the library's workflows
are made for alone ("What a workflow is made for" ([engine.md](engine.md))): it is off while the limits on the
page are not saved) and "Clear cache" (`POST /api/cache/clear`, every entry, that too, once confirmed). Both answer `{ removed, emptied, freedBytes, entries, bytes }`, and 409 while a generation runs.
`GET` / `PUT /api/settings` read and save them; `GET /api/directories?path=` lists folders for the page's
folder chooser (`directory-browser.ts`), which goes where it is clicked, or to a path typed or pasted into the
box on top (Enter); a path that cannot be shown is said so there, and the folder stays. "Up" goes to whatever
the listing names as its `parent`, an empty path included (what is above the drives of a system that has
several); only `null` is the top.

For the server (`server/src/directories.ts`) the path that is empty is the top of the file system. On Windows,
where each drive is a top of its own, its listing is the drives that are there, and it is the `parent` of
every drive's root (and of a network share's), which is the way from one drive to another; elsewhere it is
`/`. Confined to the home directory (`within=home`) there is nothing above that directory, the drives
included. A path that cannot be listed, whatever was typed, is answered with why in words: 404 no such folder,
400 not a folder, not an absolute path, or not a path at all, 403 no permission, or outside the home
directory.

**The Siril tab** has the path, with what it stands for said under it as it is typed
(`GET /api/siril/executable?path=`: `{ executable, exists }`), "Steps at once", and **Check**
(`POST /api/siril/check`, `{ path }`: the path as the page has it, saved or not; `server/src/sirilapi.ts`),
which tries each thing the app works with, for real, and answers
`{ ok, executable, version, checks: [{ label, ok, optional, detail, recommended?, link? }] }`, one finding for
each (`SirilFindings`, `web/src/app/settings/siril-findings.ts`, lays them out: what is needed and not there in
the error colour, what is recommended and not there in the warning colour with its tag "recommended", what is
optional and not there in the accent colour; `link` is where to get what is missing, shown after the detail):

- Siril: that the program is there and says a version of 1.4.0 or newer (`MINIMUM_SIRIL` in
  `server/src/sirilpath.ts`);
- Scripts: that it runs a script of commands to its end, with the app's own configuration file, which is made
  here if it is not there yet (given on its standard input and ended as the steps end it: "How Siril is run"
  ([engine.md](engine.md)));
- the app's Python environment: made now if it is not there, which takes a minute or two the first time and
  needs the network; where no Python 3.10 or newer is found to make it with, the finding says so and what to
  do;
- StarNet (optional, but `recommended`: the app counts on separating the stars in many places, the workflows
  that "Start from your frames" builds, the standard workflows and the help among them; with a `link` to its
  command line program, `STARNET_DOWNLOAD`, when none is named): the program the app's Siril configuration names, if it is there, with the version it
  says in its help, and StarNet.py, the script of StarNet's authors that runs it, where Siril keeps its copy
  of its scripts repository or in a script folder of the configuration (`starnetScript` in
  `server/src/sirilconfig.ts`). There only with both; the finding says in words which is missing and where to
  get it. Without them star removal and Separate stars fail when they are generated;
- RC Astro's tools (optional): its command line tool, if it is installed, with what it says of the licences on
  this computer (`rc-astro license --json`: each product licensed or not).

`ok` is that everything not optional is there. One check runs at a time (409 for a second). The StarNet finding
alone, without running StarNet (no version asked), is `GET /api/siril/starnet` (`{ ok, detail, link }`), which the
editor asks when a workflow needs StarNet ("StarNet missing" ([editor.md](editor.md))).

| setting | what |
|---------|------|
| `homeDirectory` | the folder with the user's raw input files, where the app also keeps its workflows, its saved composites and its cache directory; `null` until chosen. A folder in a Files step that is not an absolute path is inside it (the standard workflows' `calibration/darks` and `calibration/biases`) |
| `writeup` | `telescope`, `mount`, `notes`: what a Write-up step says for a line of its own that it leaves empty |
| `filters`, `sensor` | the user's filters and sensor (above) |
| `cache` | `maxSizeGB`, `maxAgeDays`: the limits the cache is kept within (100 and 7 unless changed); `imageFiles`: how the images steps give are stored, `"compact"` (tile-compressed, about a quarter of the room, not bit for bit) unless changed, or `"original"` ("Compact image files" ([engine.md](engine.md))). Steps write their images plain either way; compact, the compactor compresses them in the background while nothing is being generated or previewed. Read each time the compactor looks and before each of its batches, so a change takes effect without a restart; it leaves what is cached cached, and going back to original leaves what was compressed compressed; settings of version 1, from before there was a choice, are read as compact |
| `siril.path` | the Siril the app runs: its command line program (`siril-cli`), the application, or the folder it is installed in (on macOS `Siril.app` or the folder that holds it, which the folder chooser can pick), the program then looked for inside; `null` for `SIRIL_BIN`, else where the installer puts it (`server/src/sirilpath.ts`). Read for each job, so a change takes effect at the next step |
| `siril.parallel` | how many steps are generated at once, each a job with a Siril of its own, and how many generations run at once: a whole number from 1 (one step at a time) to 8 (`MAX_PARALLEL`); "Steps at once" on the Siril tab. Read each time a step wants a slot, so a change takes effect without a restart ("Steps at once" ([engine.md](engine.md))). Whatever it says, the tools that take the graphics processor for themselves run one at a time ("One at a time on the graphics processor" ([engine.md](engine.md))) |
| `claude.enabled` | whether the Claude panel can be opened; off in a new installation (it needs Claude Code). Off, the toolbar's Claude button and the menu's Show Claude are disabled and the server refuses the panel's socket |
| `setup` | `filtersChosen`, `claudeChosen`: the two decisions of the setup wizard that nothing else in the settings shows as made ([setup.md](setup.md)) |

Three environment variables say where a program is when nothing else does: `SIRIL_BIN` (Siril, when the
setting names none), `FASTERISM_PYTHON` (the Python the app's environment is made from) and `RC_ASTRO_BIN`
(RC Astro's command line tool).

To change the shape of the settings, keep the old version's validator, add the new one, bump
`SETTINGS_VERSION` and add an upgrade from the old version to `upgrades`. `shared/src/versioned.ts` runs the
upgrades one version at a time when an older file is read, and refuses a file written by a newer app.
