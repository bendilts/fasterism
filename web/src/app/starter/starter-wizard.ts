import { Component, computed, input, output, signal, type OnInit } from '@angular/core';
import type { UserFilter } from '@fasterism/shared/filters';
import { isObject } from '@fasterism/shared/validator';
import {
  channelLabel,
  defaultChoices,
  isFrameScan,
  isLightFolders,
  palettesFor,
  planColour,
  planOutline,
  starterPlan,
  type FrameScan,
  type LightFolders,
  type StarterChoices,
} from '@fasterism/shared/workflow/starter';
import { isWorkflow, type ReadonlyWorkflow } from '@fasterism/shared/workflow/workflow';
import { apiGet, apiPost, errorMessage } from '../api';
import { Modal } from '../modal/modal';
import { DirectoryBrowser } from '../settings/directory-browser';

const isBuilt = isObject({ workflow: isWorkflow });

/** A length of time as a person says it: "2 h 40 min", "45 min", "30 s". */
function integration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return minutes % 60 === 0 ? `${minutes / 60} h` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/**
 * "Start from your frames" (docs/starting.md): a dialog that asks for a folder of lights, says what is in it and
 * around it (the filters, the flats that could serve them, the darks, what is wrong with the frames), asks the
 * few things the frames cannot tell (what the subject is like, the sky, the palette), says what it will build,
 * and builds it: `built` gives the workflow, which the editor puts on its empty canvas. Every decision is
 * shared/src/workflow/starter.ts's; this shows them.
 */
@Component({
  selector: 'app-starter-wizard',
  imports: [Modal, DirectoryBrowser],
  styleUrl: './starter-wizard.scss',
  templateUrl: './starter-wizard.html',
})
export class StarterWizard implements OnInit {
  /** The user's filters, from the app's settings. */
  readonly filters = input.required<readonly UserFilter[]>();
  readonly built = output<ReadonlyWorkflow>();
  readonly cancelled = output<void>();

  protected readonly page = signal<'folder' | 'choices'>('folder');
  protected readonly folders = signal<LightFolders['folders'] | undefined>(undefined);
  protected readonly foldersError = signal<string | undefined>(undefined);
  protected readonly browsing = signal(false);
  /** The folder being scanned, while it is. */
  protected readonly scanning = signal<string | undefined>(undefined);
  protected readonly scanError = signal<string | undefined>(undefined);
  protected readonly scan = signal<FrameScan | undefined>(undefined);
  protected readonly choices = signal<StarterChoices | undefined>(undefined);
  protected readonly building = signal(false);
  protected readonly buildError = signal<string | undefined>(undefined);

  protected readonly result = computed(() => {
    const scan = this.scan();
    const choices = this.choices();
    return scan && choices ? starterPlan(scan, choices, this.filters()) : undefined;
  });
  protected readonly outline = computed(() => {
    const plan = this.result()?.plan;
    return plan ? planOutline(plan) : [];
  });
  /** The palettes to choose among: those of the filters chosen, where they make a palette at all. */
  protected readonly palettes = computed(() =>
    this.result()?.plan?.colour === 'palette' ? palettesFor(this.choices()?.channels ?? [], this.filters()) : [],
  );
  /** What the filters chosen make, in a sentence. */
  protected readonly colour = computed(() => {
    const plan = this.result()?.plan;
    return plan ? planColour(plan) : undefined;
  });
  /** A line of the palette's that the filters chosen leave out, where a palette of two lines is made of a folder with more. */
  protected readonly lineLeftOut = computed(() => {
    const plan = this.result()?.plan;
    const chosen = this.choices()?.channels ?? [];
    if (plan?.colour !== 'palette' || this.palettes().length !== 1) return undefined;
    const all = this.lights()
      .filter((light) => light.known)
      .map((light) => light.filter);
    const more = palettesFor(all, this.filters())[0];
    const left = more ? [more.r, more.g, more.b].filter((name) => !chosen.includes(name)) : [];
    return left.length > 0 && more
      ? { labels: left.map((name) => channelLabel(name, this.filters())).join(' and '), palette: more.name }
      : undefined;
  });
  /** Whether nothing can be built of this folder whatever is chosen: no lights in it, or a colour camera's. */
  protected readonly blocked = computed(() => {
    const scan = this.scan();
    return scan !== undefined && (scan.lights.length === 0 || scan.colourLights > 0);
  });
  /**
   * Whether the sky is worth asking about: it decides between a plane and a model of the sky, which is a choice
   * only where sky surrounds the subject and StarNet is there to make the starless copy.
   */
  protected readonly skyAsked = computed(() => this.choices()?.subject === 'surrounded' && this.scan()?.tools.starnet === true);
  /** The lights of the folder, each with what the table of filters says of it. */
  protected readonly lights = computed(() =>
    (this.scan()?.lights ?? []).map((light) => {
      const known = this.filters().some((filter) => filter.name === light.filter);
      return {
        ...light,
        known,
        label: light.filter === '' ? '(no filter)' : channelLabel(light.filter, this.filters()),
        time: integration(light.exposures.reduce((sum, { seconds, frames }) => sum + seconds * frames, 0)),
        exposure: light.exposures.map(({ seconds, frames }) => `${frames} × ${seconds} s`).join(', '),
        flatFolders: (this.scan()?.flats ?? []).filter((folder) => folder.filters.includes(light.filter)),
      };
    }),
  );
  ngOnInit(): void {
    apiGet(isLightFolders, '/api/starter/folders').then(
      ({ folders }) => this.folders.set(folders),
      (err: unknown) => this.foldersError.set(errorMessage(err)),
    );
  }

  /** A count of frames, in words: "no frames", "1 frame", "30 frames". */
  protected frames(count: number): string {
    return count === 0 ? 'no frames' : count === 1 ? '1 frame' : `${count} frames`;
  }

  /** When a folder's newest file was written, as a date. */
  protected written(iso: string): string {
    return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  /** Reads what is in a folder (absolute, or inside the home directory), and goes on to the choices. */
  protected async choose(folder: string): Promise<void> {
    this.browsing.set(false);
    this.scanning.set(folder);
    this.scanError.set(undefined);
    try {
      const scan = await apiGet(isFrameScan, `/api/starter/scan?folder=${encodeURIComponent(folder)}`);
      this.scan.set(scan);
      this.choices.set(defaultChoices(scan, this.filters()));
      this.page.set('choices');
    } catch (err) {
      this.scanError.set(errorMessage(err));
    } finally {
      this.scanning.set(undefined);
    }
  }

  protected change(changed: Partial<StarterChoices>): void {
    const choices = this.choices();
    if (!choices) return;
    const next = { ...choices, ...changed };
    // (a palette that the filters chosen now cannot make gives way to the first that they can)
    const offered = palettesFor(next.channels, this.filters());
    if (!offered.some((palette) => palette.name === next.palette)) next.palette = offered[0]?.name ?? '';
    this.choices.set(next);
  }

  protected toggle(filter: string, on: boolean): void {
    const channels = this.choices()?.channels ?? [];
    this.change({ channels: on ? [...channels.filter((name) => name !== filter), filter] : channels.filter((name) => name !== filter) });
  }

  protected setFlats(filter: string, folder: string): void {
    this.change({ flats: { ...this.choices()?.flats, [filter]: folder } });
  }

  protected back(): void {
    this.page.set('folder');
    this.buildError.set(undefined);
  }

  protected async build(): Promise<void> {
    const plan = this.result()?.plan;
    if (!plan || this.building()) return;
    this.building.set(true);
    this.buildError.set(undefined);
    try {
      const { workflow } = await apiPost(isBuilt, '/api/starter/build', { plan });
      this.built.emit(workflow);
    } catch (err) {
      this.buildError.set(errorMessage(err));
    } finally {
      this.building.set(false);
    }
  }
}
