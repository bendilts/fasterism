import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  isCacheCleanup,
  isCacheSummary,
  isClaudeCheck,
  isExecutableCheck,
  isSirilCheck,
  type CacheCleanup,
  type CacheSummary,
  type ClaudeCheck,
  type ExecutableCheck,
  type SirilCheck,
  type SirilCheckRequest,
} from '@fasterism/shared/api';
import type { UserFilter, UserSensor } from '@fasterism/shared/filters';
import { isSettings, MAX_PARALLEL, WRITEUP_DEFAULTS, type ImageFiles, type Settings } from '@fasterism/shared/settings';
import { WRITE_UP } from '@fasterism/shared/tool/custom';
import { duplicates } from '@fasterism/shared/validator';
import { apiGet, apiPost, apiPut, errorMessage } from '../api';
import { ClaudePanel } from '../claude/claude-panel';
import { SetupState, sirilExecutableUrl } from '../setup/setup-state';
import { tabInUrl, Tabs, type TabItem } from '../tabs/tabs';
import { DirectoryBrowser } from './directory-browser';
import { SirilFindings } from './siril-findings';

/** The tabs of the settings page, in order. */
const TABS = [
  { id: 'general', label: 'General', icon: 'folder' },
  { id: 'writeup', label: 'Write-up', icon: 'edit_note' },
  { id: 'filters', label: 'Filters', icon: 'filter_alt' },
  { id: 'cache', label: 'Cache', icon: 'database' },
  { id: 'siril', label: 'Siril', icon: 'build' },
  { id: 'claude', label: 'Claude', icon: 'smart_toy' },
] as const satisfies readonly TabItem[];
type Tab = (typeof TABS)[number]['id'];
const TAB_IDS = TABS.map((tab) => tab.id);

/** A number of bytes as a person reads it: TB, GB, MB or kB (powers of ten, as the cache limit is). */
export function formatBytes(bytes: number): string {
  if (bytes >= 1e12) return `${(bytes / 1e12).toFixed(2)} TB`;
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  return `${Math.round(bytes / 1e3)} kB`;
}

/**
 * The settings page, one tab per part. Save and Cancel, below every tab, both lead back to the home page;
 * nothing is stored until Save. The cache buttons act at once, on the cache as the saved settings have it, and
 * the checks (of Siril, of Claude) on what the page says, saved or not.
 */
@Component({
  imports: [DirectoryBrowser, SirilFindings, Tabs],
  selector: 'app-settings',
  styleUrl: './settings.scss',
  templateUrl: './settings.html',
})
export class SettingsPage {
  private readonly router = inject(Router);

  /** The settings being edited: the saved ones plus the user's unsaved changes. undefined until loaded. */
  protected readonly settings = signal<Settings | undefined>(undefined);
  protected readonly error = signal<string | undefined>(undefined);
  protected readonly saving = signal(false);
  protected readonly browsing = signal(false);

  /** The filters tab says when the filters keep the settings from being saved. */
  protected readonly tabs = computed((): readonly TabItem<Tab>[] =>
    TABS.map((tab) =>
      tab.id === 'filters' && this.filtersProblem() ? { ...tab, problem: 'The filters need fixing before the settings can be saved' } : tab,
    ),
  );
  private readonly urlTab = tabInUrl(TAB_IDS, 'general');
  protected readonly tab = this.urlTab.current;

  /** The cache limits as they are saved: what "Apply limits now" applies. */
  private readonly savedCache = signal<Settings['cache'] | undefined>(undefined);
  /** The limits on the page differ from the saved ones: they would have to be saved to be applied. */
  protected readonly limitsUnsaved = computed(() => {
    const shown = this.settings()?.cache;
    const saved = this.savedCache();
    return !!shown && !!saved && (shown.maxSizeGB !== saved.maxSizeGB || shown.maxAgeDays !== saved.maxAgeDays);
  });
  /** How big the cache is; undefined while it is measured or when it cannot be (`cacheError`). */
  protected readonly cacheSize = signal<CacheSummary | undefined>(undefined);
  protected readonly cacheError = signal<string | undefined>(undefined);
  /** The cleanup under way, if any. */
  protected readonly cacheWorking = signal<'apply' | 'clear' | undefined>(undefined);
  protected readonly confirmingClear = signal(false);
  /** What the last cleanup did, or why it failed. */
  protected readonly cacheDone = signal<string | undefined>(undefined);
  protected readonly cacheFailed = signal<string | undefined>(undefined);
  protected readonly formatBytes = formatBytes;

  protected readonly maxParallel = MAX_PARALLEL;
  /** The two ways the cache can store images (docs/engine.md, "Compact image files"). */
  protected readonly imageFileChoices: readonly { readonly value: ImageFiles; readonly label: string; readonly hint: string }[] = [
    {
      value: 'original',
      label: 'Original',
      hint: 'As the steps write them: 32-bit floats, uncompressed, bit for bit. A 26-megapixel frame takes about 104 MB.',
    },
    {
      value: 'compact',
      label: 'Compact',
      hint:
        "Tile-compressed, as Siril's “setcompress 1 -type=rice 64” stores them: the same frame in 20 to 30 MB, compressed in the " +
        'background once nothing is being generated. Not bit for bit: each ' +
        "value is kept to within a small part of the image's own noise (about a third of a percent of it), which nothing after it can " +
        'tell from the original. Siril and other FITS programs read these files as they are.',
    },
  ];
  /** Choosing Siril's folder. */
  protected readonly browsingSiril = signal(false);
  /** The program the Siril setting on the page stands for, and whether it is there; undefined while asked. */
  protected readonly executable = signal<ExecutableCheck | undefined>(undefined);
  /** The one for an empty setting: the placeholder of the box. */
  protected readonly fallbackExecutable = signal<string | undefined>(undefined);
  /** The Siril setting as it is saved: a check of another is said to need saving. */
  private readonly savedSiril = signal<string | null | undefined>(undefined);
  protected readonly sirilUnsaved = computed(() => {
    const saved = this.savedSiril();
    return saved !== undefined && (this.settings()?.siril.path ?? null) !== saved;
  });
  protected readonly checkingSiril = signal(false);
  /** What the check started from this page found, or why it could not be made. */
  protected readonly sirilCheck = signal<SirilCheck | undefined>(undefined);
  protected readonly sirilCheckError = signal<string | undefined>(undefined);

  /** The Claude panel, told when the settings that turn it on or off are saved. */
  private readonly claude = inject(ClaudePanel);
  private readonly setup = inject(SetupState);
  protected readonly checkingClaude = signal(false);
  protected readonly claudeCheck = signal<ClaudeCheck | undefined>(undefined);
  protected readonly claudeCheckError = signal<string | undefined>(undefined);

  /** The settings of a Write-up step that have a default here, by the names they have on the step. */
  protected readonly writeupDefaults = WRITEUP_DEFAULTS.map((id) => ({ id, label: WRITE_UP.fields[id].label }));

  /** What is wrong with the filters as they are being edited, and keeps them from being saved. */
  protected readonly filtersProblem = computed(() => {
    const names = (this.settings()?.filters ?? []).map((filter) => filter.name);
    if (names.some((name) => name === '')) return 'Every filter needs the name it has in the FILTER header of your frames.';
    const [twice] = duplicates(names);
    return twice === undefined ? undefined : `Two filters are called “${twice}”: each name can be there once.`;
  });

  constructor() {
    apiGet(isSettings, '/api/settings').then(
      (settings) => {
        this.settings.set(settings);
        this.savedCache.set(settings.cache);
        this.savedSiril.set(settings.siril.path);
        void this.findExecutable();
      },
      (err: unknown) => this.error.set(errorMessage(err)),
    );
    void this.measureCache();
    apiGet(isExecutableCheck, sirilExecutableUrl(null)).then(
      (found) => this.fallbackExecutable.set(found.executable),
      () => undefined, // (the box then has no placeholder)
    );
  }

  protected selectTab(id: string): void {
    const tab = TAB_IDS.find((known) => known === id);
    if (tab === undefined) return;
    this.urlTab.select(tab);
    this.confirmingClear.set(false);
    if (tab === 'cache' && !this.cacheWorking()) void this.measureCache();
  }

  protected async measureCache(): Promise<void> {
    try {
      this.cacheSize.set(await apiGet(isCacheSummary, '/api/cache'));
      this.cacheError.set(undefined);
    } catch (err) {
      this.cacheSize.set(undefined);
      this.cacheError.set(errorMessage(err));
    }
  }

  protected applyLimits(): Promise<void> {
    return this.cleanUp('apply', '/api/cache/apply-limits');
  }

  protected clearCache(): Promise<void> {
    this.confirmingClear.set(false);
    return this.cleanUp('clear', '/api/cache/clear');
  }

  private async cleanUp(kind: 'apply' | 'clear', path: string): Promise<void> {
    this.cacheWorking.set(kind);
    this.cacheDone.set(undefined);
    this.cacheFailed.set(undefined);
    try {
      const done = await apiPost(isCacheCleanup, path);
      this.cacheDone.set(this.describeCleanup(done));
      // (and the disk, which has more free now)
      await this.measureCache();
    } catch (err) {
      this.cacheFailed.set(errorMessage(err));
    } finally {
      this.cacheWorking.set(undefined);
    }
  }

  private describeCleanup(done: CacheCleanup): string {
    const steps = (count: number): string => `${count} ${count === 1 ? 'step' : 'steps'}`;
    const parts = [
      ...(done.emptied > 0 ? [`Let go of the files of ${steps(done.emptied)}`] : []),
      ...(done.removed > 0 ? [`${done.emptied > 0 ? 'removed' : 'Removed'} what ${steps(done.removed)} gave`] : []),
    ];
    const removed = parts.length === 0 ? 'Nothing was removed.' : `${parts.join(' and ')} (${formatBytes(done.freedBytes)}).`;
    const limit = this.savedCache()?.maxSizeGB;
    // (what was used in the last minutes stays: something may be reading it)
    const over = limit !== undefined && done.bytes > limit * 1e9;
    return over ? `${removed} What was used in the last ten minutes is kept whatever the limits say.` : removed;
  }

  protected chooseHomeDirectory(path: string): void {
    this.browsing.set(false);
    this.settings.update((settings) => settings && { ...settings, homeDirectory: path });
  }

  protected setWriteupDefault(id: (typeof WRITEUP_DEFAULTS)[number], value: string): void {
    this.settings.update((settings) => settings && { ...settings, writeup: { ...settings.writeup, [id]: value } });
  }

  /** Changes one filter of the list. */
  protected setFilter(index: number, change: Partial<UserFilter>): void {
    this.settings.update(
      (settings) =>
        settings && { ...settings, filters: settings.filters.map((filter, at) => (at === index ? { ...filter, ...change } : filter)) },
    );
  }

  /** Changes what is known of the sensor: what Siril calls it, or whether it is a colour sensor. */
  protected setSensor(change: Partial<UserSensor>): void {
    this.settings.update((settings) => settings && { ...settings, sensor: { ...settings.sensor, ...change } });
  }

  /** A wavelength or bandwidth typed: kept if it is a number above 0; otherwise the box shows again what the filter has. */
  protected setFilterNumber(index: number, part: 'wavelength' | 'bandwidth', box: HTMLInputElement): void {
    const value = box.valueAsNumber;
    if (Number.isFinite(value) && value > 0) this.setFilter(index, { [part]: value });
    else box.value = String(this.settings()?.filters[index]?.[part] ?? '');
  }

  /** A cache limit typed: kept if it is a number above 0; otherwise the box shows again what the settings have. */
  protected setCacheLimit(part: 'maxSizeGB' | 'maxAgeDays', box: HTMLInputElement): void {
    const value = box.valueAsNumber;
    if (Number.isFinite(value) && value > 0)
      this.settings.update((settings) => settings && { ...settings, cache: { ...settings.cache, [part]: value } });
    else box.value = String(this.settings()?.cache[part] ?? '');
  }

  protected setImageFiles(imageFiles: ImageFiles): void {
    this.settings.update((settings) => settings && { ...settings, cache: { ...settings.cache, imageFiles } });
  }

  protected addFilter(): void {
    const added: UserFilter = { name: '', wavelength: 550, bandwidth: 100, narrowband: false, spccName: '' };
    this.settings.update((settings) => settings && { ...settings, filters: [...settings.filters, added] });
  }

  protected removeFilter(index: number): void {
    this.settings.update((settings) => settings && { ...settings, filters: settings.filters.filter((_, at) => at !== index) });
  }

  /** How many steps run at once, typed: a whole number from 1 to MAX_PARALLEL, or the box goes back to what it was. */
  protected setParallel(box: HTMLInputElement): void {
    const value = box.valueAsNumber;
    if (Number.isInteger(value) && value >= 1 && value <= MAX_PARALLEL)
      this.settings.update((settings) => settings && { ...settings, siril: { ...settings.siril, parallel: value } });
    else box.value = String(this.settings()?.siril.parallel ?? '');
  }

  /** The Siril setting typed or chosen: kept as it is, or null when empty (the default place). */
  protected setSirilPath(value: string): void {
    const path = value.trim() === '' ? null : value;
    this.settings.update((settings) => settings && { ...settings, siril: { ...settings.siril, path } });
    this.sirilCheck.set(undefined);
    this.sirilCheckError.set(undefined);
    void this.findExecutable();
  }

  protected chooseSirilFolder(path: string): void {
    this.browsingSiril.set(false);
    this.setSirilPath(path);
  }

  /** Asks which program the setting on the page stands for, and whether it is there. */
  private async findExecutable(): Promise<void> {
    const path = this.settings()?.siril.path ?? null;
    this.executable.set(undefined);
    try {
      const found = await apiGet(isExecutableCheck, sirilExecutableUrl(path));
      if ((this.settings()?.siril.path ?? null) === path) this.executable.set(found);
    } catch {
      // (said by the check, if it is tried)
    }
  }

  /**
   * Tries the Siril the page names (saved or not) and everything else the app works with (POST
   * /api/siril/check): one finding for each thing it needs or can use.
   */
  protected async checkSiril(): Promise<void> {
    const settings = this.settings();
    if (!settings) return;
    this.checkingSiril.set(true);
    this.sirilCheck.set(undefined);
    this.sirilCheckError.set(undefined);
    try {
      const request: SirilCheckRequest = { path: settings.siril.path };
      this.sirilCheck.set(await apiPost(isSirilCheck, '/api/siril/check', request));
    } catch (err) {
      this.sirilCheckError.set(errorMessage(err));
    } finally {
      this.checkingSiril.set(false);
    }
  }

  protected setClaudeEnabled(enabled: boolean): void {
    this.settings.update((settings) => settings && { ...settings, claude: { enabled } });
  }

  /** Tries what the Claude panel needs, one thing after another (POST /api/claude/check). */
  protected async checkClaude(): Promise<void> {
    this.checkingClaude.set(true);
    this.claudeCheck.set(undefined);
    this.claudeCheckError.set(undefined);
    try {
      this.claudeCheck.set(await apiPost(isClaudeCheck, '/api/claude/check'));
    } catch (err) {
      this.claudeCheckError.set(errorMessage(err));
    } finally {
      this.checkingClaude.set(false);
    }
  }

  protected async save(): Promise<void> {
    const settings = this.settings();
    if (!settings) return;
    this.saving.set(true);
    this.error.set(undefined);
    try {
      const saved = await apiPut(isSettings, '/api/settings', settings);
      this.claude.setEnabled(saved.claude.enabled);
      this.setup.forget();
      await this.goHome();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  protected cancel(): Promise<boolean> {
    return this.goHome();
  }

  private goHome(): Promise<boolean> {
    return this.router.navigateByUrl('/');
  }
}
