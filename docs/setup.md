# Setup

Until the app is set up, the setup wizard (`web/src/app/setup/`, at `/setup`) is the only page there is: every
other route's `setupDone` guard sends there, and the ☰ menu is disabled. What has to be done is `setupMissing`
(`shared/src/settings.ts`), in order: Siril found, a home directory, the filters listed or "none yet"
(`setup.filtersChosen`), and Claude taken or declined (`setup.claudeChosen`). Nothing in the settings says
that Siril's check passed, so whoever asks says whether Siril counts as found (`SetupState` in
`setup-state.ts`): its check has passed since the page was loaded, or the wizard was taken past it before (a
home directory is chosen, the step after) and the program the settings name is still there. The wizard starts
at the first step not done, saves each step as it is done, and keeps every explanation to a line or two, with
what to do when a check fails.

- **Siril**: where Siril is (empty for where its installer puts it; what the value stands for, and whether it
  is there, is said under the box as on the Settings page), and "Check Siril": the same check as the Siril tab
  of the Settings page ("The Siril tab" ([settings.md](settings.md))), which runs Siril on a short script and
  makes the app's own Python environment, a minute or two the first time. Its findings are laid out as there;
  what is marked optional (StarNet, RC Astro's tools) does not stand in the way and can be added later. StarNet
  is marked recommended rather than optional: missing, it gets a note of its own under the findings, saying
  that Fasterism counts on separating the stars in many places, with the link to its download, that one can
  go on without it and add it later (`recommendedAbsent` in `setup-wizard.ts`). A
  check that passes saves the path, and Next is there once it has.
- **Home folder**: chosen with the folder chooser; it has to be a folder that exists.
- **Filters**: `GET /api/setup/filters` (`server/src/filterscan.ts`) reads the FILTER header of the frames in
  the home folder (darks and biases left out, a large archive sampled) and the list starts from the names
  found, each of the kind its name suggests (`guessKind`, `FILTER_KINDS` in `shared/src/filters.ts`: picking a
  kind fills in the wavelength and whether it is narrowband; a narrowband filter's bandwidth is asked). With
  no names found it starts from the usual seven, and frames of a colour camera without filters suggest
  "no filters yet". What Siril's database calls each filter is not asked here: it is on the Filters tab of the
  Settings page, for when it is wanted.
- **Claude**: the Claude tab's check; passing it turns the panel on, "No thanks" turns it down.
