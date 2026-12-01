import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  isClaudeCheck,
  isExecutableCheck,
  isFilterScan,
  isSirilCheck,
  type ClaudeCheck,
  type ExecutableCheck,
  type FilterScan,
  type SirilCheck,
  type SirilCheckRequest,
} from '@fasterism/shared/api';
import { defaultFilters, FILTER_KINDS, filterOfKind, guessKind, kindOf, type FilterKind, type UserFilter } from '@fasterism/shared/filters';
import { DEFAULT_CACHE_LIMITS, SETUP_STEPS, type SetupStep } from '@fasterism/shared/settings';
import { duplicates } from '@fasterism/shared/validator';
import { apiGet, apiPost, errorMessage } from '../api';
import { ClaudePanel } from '../claude/claude-panel';
import { DirectoryBrowser } from '../settings/directory-browser';
import { SirilFindings } from '../settings/siril-findings';
import { SetupState, sirilExecutableUrl } from './setup-state';

type Page = SetupStep | 'done';

const STEP_LABELS: Record<SetupStep, string> = {
  siril: 'Siril',
  home: 'Home folder',
  filters: 'Filters',
  claude: 'Claude',
};

/** One filter as the wizard edits it: what kind, and the filter it was, to keep what the wizard does not show (what Siril calls it). */
interface FilterRow {
  readonly name: string;
  readonly kind: FilterKind;
  readonly bandwidth: number;
  readonly original?: UserFilter;
}

const rowOf = (filter: UserFilter): FilterRow => ({
  name: filter.name,
  kind: kindOf(filter),
  bandwidth: filter.bandwidth,
  original: filter,
});

/** The filter a row stands for: the one it was, renamed and with its bandwidth, while its kind is unchanged. */
function filterOf(row: FilterRow): UserFilter {
  const name = row.name.trim();
  if (row.original && kindOf(row.original) === row.kind) {
    return { ...row.original, name, bandwidth: row.original.narrowband ? row.bandwidth : row.original.bandwidth };
  }
  return filterOfKind(name, row.kind, row.bandwidth);
}

/** What to do about each thing the Claude panel needs, when it is missing. */
const CLAUDE_HELP: Readonly<Record<string, string>> = {
  'For this computer only': 'Start Fasterism again without --host.',
  'Terminal support (node-pty)': 'Run npm install again in the Fasterism folder. If that does not help, the panel cannot run here.',
  'Claude Code installed': 'Install Claude Code from claude.com/claude-code, then check again.',
  'Signed in': 'Open a terminal, run claude, sign in when it asks, then check again.',
};

/**
 * The setup wizard: until it is done, the only page there is (setup-state.ts). One step at a time, each saved as
 * it is done, starting at the first not done: Siril found and everything the app needs of it there, the home
 * folder, the filters (or none yet), and Claude taken or declined.
 */
@Component({
  imports: [DirectoryBrowser, SirilFindings],
  selector: 'app-setup-wizard',
  styleUrl: './setup-wizard.scss',
  templateUrl: './setup-wizard.html',
})
export class SetupWizard {
  private readonly router = inject(Router);
  private readonly claude = inject(ClaudePanel);
  protected readonly state = inject(SetupState);
  protected readonly settings = this.state.settings;

  protected readonly steps = SETUP_STEPS.map((id) => ({ id, label: STEP_LABELS[id] }));
  protected readonly page = signal<Page | undefined>(undefined);
  protected readonly error = signal<string | undefined>(undefined);
  protected readonly busy = signal(false);

  // Siril
  protected readonly path = signal('');
  protected readonly fallback = signal<string | undefined>(undefined);
  protected readonly executable = signal<ExecutableCheck | undefined>(undefined);
  /** What the check found, of the Siril the box names; undefined before it is made and once the box names another. */
  protected readonly sirilCheck = signal<SirilCheck | undefined>(undefined);
  /** Why the check could not be made at all. */
  protected readonly checkError = signal<string | undefined>(undefined);
  protected readonly browsingSiril = signal(false);
  /** What the app needs and the check did not find. */
  protected readonly lacking = computed(() => (this.sirilCheck()?.checks ?? []).filter((check) => !check.ok && !check.optional));
  /** Something it can do without is not there. */
  protected readonly optionalAbsent = computed(() =>
    (this.sirilCheck()?.checks ?? []).some((check) => !check.ok && check.optional && !check.recommended),
  );
  /** StarNet, when it is not there: not needed to go on, but asked for firmly (docs/setup.md). */
  protected readonly recommendedAbsent = computed(() =>
    (this.sirilCheck()?.checks ?? []).filter((check) => !check.ok && check.optional && check.recommended === true),
  );

  // home
  protected readonly browsingHome = signal(false);
  protected readonly cacheLimit = DEFAULT_CACHE_LIMITS.maxSizeGB;

  // filters
  protected readonly kinds = FILTER_KINDS;
  protected readonly scan = signal<FilterScan | undefined>(undefined);
  protected readonly scanning = signal(false);
  protected readonly usesFilters = signal<boolean | undefined>(undefined);
  protected readonly rows = signal<readonly FilterRow[]>([]);
  protected readonly filtersProblem = computed(() => {
    if (this.usesFilters() !== true) return undefined;
    const names = this.rows().map((row) => row.name.trim());
    if (names.length === 0) return 'Add the filters you use, or choose “I don’t use filters yet”.';
    if (names.some((name) => name === '')) return 'Every filter needs the name your frames give it.';
    const [twice] = duplicates(names);
    return twice === undefined ? undefined : `“${twice}” is there twice: each name once.`;
  });
  /** Names found in the frames that are not in the list yet. */
  protected readonly unlisted = computed(() => {
    const listed = new Set(this.rows().map((row) => row.name.trim()));
    return (this.scan()?.filters ?? []).filter((found) => !listed.has(found.name));
  });

  // Claude
  protected readonly claudeCheck = signal<ClaudeCheck | undefined>(undefined);
  protected readonly claudeHelp = CLAUDE_HELP;

  constructor() {
    void this.state.load().then((settings) => {
      this.path.set(settings?.siril.path ?? '');
      void this.go(this.state.missing()?.[0] ?? 'done');
    });
    apiGet(isExecutableCheck, sirilExecutableUrl(null)).then(
      (found) => this.fallback.set(found.executable),
      () => undefined,
    );
  }

  /** Whether a step is done: those before the first one missing, and any not missing. */
  protected done(step: SetupStep): boolean {
    return !(this.state.missing() ?? SETUP_STEPS).includes(step);
  }

  protected async go(page: Page): Promise<void> {
    this.error.set(undefined);
    this.page.set(page);
    if (page === 'siril') void this.findExecutable();
    if (page === 'filters') await this.startFilters();
  }

  /** The step after this one, in order (four is few enough to walk through again), or the end. */
  protected next(): Promise<void> {
    const current = this.page();
    if (current === undefined || current === 'done') return this.go('done');
    return this.go(SETUP_STEPS[SETUP_STEPS.indexOf(current) + 1] ?? 'done');
  }

  protected back(): Promise<void> {
    const current = this.page();
    const index = current === 'done' || current === undefined ? SETUP_STEPS.length : SETUP_STEPS.indexOf(current);
    return this.go(SETUP_STEPS[Math.max(0, index - 1)] ?? 'siril');
  }

  // Siril

  protected setPath(value: string): void {
    this.path.set(value.trim());
    this.sirilCheck.set(undefined);
    this.checkError.set(undefined);
    // (another Siril than the one that was checked: this one has yet to be)
    this.state.sirilChecked(false);
    void this.findExecutable();
  }

  protected chooseSirilFolder(path: string): void {
    this.browsingSiril.set(false);
    this.setPath(path);
  }

  /** Asks which program the box stands for, and whether it is there. */
  private async findExecutable(): Promise<void> {
    const path = this.path();
    this.executable.set(undefined);
    try {
      const found = await apiGet(isExecutableCheck, sirilExecutableUrl(path));
      if (this.path() === path) this.executable.set(found);
    } catch {
      // (said by the check, if it is tried)
    }
  }

  /**
   * Tries the Siril the box names and everything else the app works with (POST /api/siril/check). When all it
   * needs is there, where Siril is is saved and the step is done.
   */
  protected async checkSiril(): Promise<void> {
    this.busy.set(true);
    this.sirilCheck.set(undefined);
    this.checkError.set(undefined);
    try {
      const path = this.path() === '' ? null : this.path();
      const request: SirilCheckRequest = { path };
      const result = await apiPost(isSirilCheck, '/api/siril/check', request);
      if (result.ok) await this.state.save((settings) => ({ ...settings, siril: { ...settings.siril, path } }));
      this.state.sirilChecked(result.ok);
      this.sirilCheck.set(result);
    } catch (err) {
      this.checkError.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  // home

  protected async chooseHome(path: string): Promise<void> {
    this.browsingHome.set(false);
    this.error.set(undefined);
    try {
      await this.state.save((settings) => ({ ...settings, homeDirectory: path }));
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  // filters

  /** Looks through the frames of the home folder for the names of the filters, and starts the list from them. */
  private async startFilters(): Promise<void> {
    const settings = this.settings();
    if (settings?.setup.filtersChosen) {
      this.usesFilters.set(settings.filters.length > 0);
      this.rows.set(settings.filters.map(rowOf));
    }
    if (this.scan() !== undefined || this.scanning()) return;
    this.scanning.set(true);
    let scan: FilterScan | undefined;
    try {
      scan = await apiGet(isFilterScan, '/api/setup/filters');
      this.scan.set(scan);
    } catch {
      scan = undefined; // (the list then starts from the usual filters)
    } finally {
      this.scanning.set(false);
    }
    if (settings?.setup.filtersChosen) return;
    const found = scan?.filters ?? [];
    if (found.length > 0) {
      this.usesFilters.set(true);
      this.rows.set(found.map((one) => this.foundRow(one.name)));
    } else {
      // frames of a colour camera and none of a filter: most likely no filters
      if (scan && scan.colourFrames > 0) this.usesFilters.set(false);
      this.rows.set(defaultFilters().map(rowOf));
    }
  }

  private foundRow(name: string): FilterRow {
    const kind = guessKind(name) ?? 'broadband';
    const values = FILTER_KINDS.find((one) => one.id === kind);
    return { name, kind, bandwidth: values?.bandwidth ?? 100 };
  }

  protected setRow(index: number, change: Partial<FilterRow>): void {
    this.rows.update((rows) =>
      rows.map((row, at) => {
        if (at !== index) return row;
        const changed = { ...row, ...change };
        // a new kind brings its own bandwidth, unless the old one was the user's
        if (change.kind !== undefined && change.kind !== row.kind) {
          const kind = FILTER_KINDS.find((one) => one.id === change.kind);
          if (kind) return { ...changed, bandwidth: kind.bandwidth };
        }
        return changed;
      }),
    );
  }

  protected setBandwidth(index: number, box: HTMLInputElement): void {
    const value = box.valueAsNumber;
    if (Number.isFinite(value) && value > 0) this.setRow(index, { bandwidth: value });
    else box.value = String(this.rows()[index]?.bandwidth ?? '');
  }

  protected kindOfId(value: string): FilterKind {
    return FILTER_KINDS.find((kind) => kind.id === value)?.id ?? 'broadband';
  }

  protected narrowband(kind: FilterKind): boolean {
    return FILTER_KINDS.find((one) => one.id === kind)?.narrowband ?? false;
  }

  protected addRow(name = ''): void {
    this.rows.update((rows) => [...rows, name === '' ? { name, kind: 'broadband', bandwidth: 100 } : this.foundRow(name)]);
  }

  protected removeRow(index: number): void {
    this.rows.update((rows) => rows.filter((_, at) => at !== index));
  }

  protected async saveFilters(): Promise<void> {
    if (this.usesFilters() === undefined || this.filtersProblem()) return;
    const filters = this.usesFilters() ? this.rows().map(filterOf) : [];
    this.busy.set(true);
    this.error.set(undefined);
    try {
      await this.state.save((settings) => ({ ...settings, filters, setup: { ...settings.setup, filtersChosen: true } }));
      await this.next();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  // Claude

  /** Tries what the panel needs; turns it on if all of it is there. */
  protected async checkClaude(): Promise<void> {
    this.busy.set(true);
    this.claudeCheck.set(undefined);
    this.error.set(undefined);
    try {
      const result = await apiPost(isClaudeCheck, '/api/claude/check');
      this.claudeCheck.set(result);
      if (result.ok) await this.chooseClaude(true);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected async chooseClaude(enabled: boolean): Promise<void> {
    this.error.set(undefined);
    try {
      await this.state.save((settings) => ({ ...settings, claude: { enabled }, setup: { ...settings.setup, claudeChosen: true } }));
      this.claude.setEnabled(enabled);
      await this.next();
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  protected failedChecks(check: ClaudeCheck): ClaudeCheck['checks'] {
    return check.checks.filter((one) => !one.ok);
  }

  // done

  protected finish(): Promise<boolean> {
    return this.router.navigateByUrl('/');
  }
}
