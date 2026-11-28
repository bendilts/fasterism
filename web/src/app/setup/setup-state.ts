import { computed, inject, Injectable, signal } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import { isExecutableCheck } from '@fasterism/shared/api';
import { isSettings, setupMissing, type Settings, type SetupStep } from '@fasterism/shared/settings';
import { apiGet, apiPut } from '../api';

/** The address that says which program a value of the Siril setting stands for, and whether it is there. */
export function sirilExecutableUrl(path: string | null): string {
  return `/api/siril/executable${path === null || path === '' ? '' : `?path=${encodeURIComponent(path)}`}`;
}

/**
 * Whether the app is set up (setupMissing): until it is, the setup wizard is the only page there is. Holds the
 * settings as the service has them, which the wizard changes and saves one step at a time.
 */
@Injectable({ providedIn: 'root' })
export class SetupState {
  readonly #settings = signal<Settings | undefined>(undefined);
  readonly settings = this.#settings.asReadonly();
  /**
   * Whether Siril counts as found, the first thing to set up. Nothing that is saved says that its check
   * passed, so this goes by what there is: the check has passed since the settings were read (`sirilChecked`),
   * or the wizard was taken past it before (a home folder is chosen, the step after) and the program the
   * settings name is still there.
   */
  readonly #siril = signal(false);
  #loading: Promise<Settings | undefined> | undefined;

  /** The steps still to do, in order; undefined until the settings are known. */
  readonly missing = computed((): readonly SetupStep[] | undefined => {
    const settings = this.#settings();
    return settings && setupMissing(settings, this.#siril());
  });

  /** Whether there is nothing left to set up; also while that is not known (the service did not answer). */
  readonly complete = computed(() => {
    const missing = this.missing();
    return missing === undefined || missing.length === 0;
  });

  /** The settings, read once (and again after `forget`); undefined if the service did not answer. */
  load(): Promise<Settings | undefined> {
    this.#loading ??= this.read().then(
      (settings) => settings,
      () => {
        this.#loading = undefined; // (asked again next time)
        return undefined;
      },
    );
    return this.#loading;
  }

  private async read(): Promise<Settings> {
    const settings = await apiGet(isSettings, '/api/settings');
    this.#siril.set(settings.homeDirectory !== null && (await this.sirilThere(settings.siril.path)));
    this.#settings.set(settings);
    return settings;
  }

  /** Whether the program the setting stands for is there. A service that does not say locks nobody out. */
  private async sirilThere(path: string | null): Promise<boolean> {
    try {
      return (await apiGet(isExecutableCheck, sirilExecutableUrl(path))).exists;
    } catch {
      return true;
    }
  }

  /** Saves a change to the settings (what is saved is what the service answers with). */
  async save(change: (settings: Settings) => Settings): Promise<Settings> {
    const current = this.#settings() ?? (await this.load());
    if (!current) throw new Error('The settings could not be read.');
    const saved = await apiPut(isSettings, '/api/settings', change(current));
    this.#settings.set(saved);
    return saved;
  }

  /** What a check of Siril found (POST /api/siril/check): whether the app can work with it. */
  sirilChecked(ok: boolean): void {
    this.#siril.set(ok);
  }

  /** Saved elsewhere (the Settings page): read again when next wanted. */
  forget(): void {
    this.#loading = undefined;
  }
}

/**
 * Every page but the wizard is there only once the app is set up. Settings that cannot be read lock nobody out:
 * the page then says what it can.
 */
export const setupDone: CanActivateFn = async () => {
  const state = inject(SetupState);
  const router = inject(Router); // (before waiting: there is no injecting after)
  const settings = await state.load();
  return !settings || state.missing()?.length === 0 ? true : router.parseUrl('/setup');
};

/** The wizard is there only while there is something to set up. */
export const setupNeeded: CanActivateFn = async () => {
  const state = inject(SetupState);
  const router = inject(Router);
  const settings = await state.load();
  return settings && state.missing()?.length === 0 ? router.parseUrl('/') : true;
};
