import { booleanAttribute, Component, computed, input, output, signal, type OnInit } from '@angular/core';
import { isDirectoryListing, type DirectoryListing } from '@fasterism/shared/api';
import { apiGet, errorMessage } from '../api';
import { Modal } from '../modal/modal';

const MAX_FILES_SHOWN = 500;

/**
 * A modal folder chooser for the machine the backend runs on; `chosen` emits the absolute path of the
 * folder being shown when the user picks it. The files of that folder are listed too, to show what is in
 * it; they cannot be picked. The path of the folder stands in a box on top, where another can be typed or
 * pasted: Enter shows that folder.
 *
 * By default it stays inside the home directory of the settings: it opens there and cannot go above it
 * (if none is set, or it no longer exists, it behaves as with `unconfined`). With `unconfined`, which is
 * for choosing that home directory, it opens on the user's system home directory and can go anywhere.
 */
@Component({
  selector: 'app-directory-browser',
  imports: [Modal],
  styleUrl: './directory-browser.scss',
  templateUrl: './directory-browser.html',
})
export class DirectoryBrowser implements OnInit {
  readonly unconfined = input(false, { transform: booleanAttribute });
  readonly chosen = output<string>();
  readonly cancelled = output<void>();

  /** The folder being shown; undefined until the first listing arrives. */
  protected readonly listing = signal<DirectoryListing | undefined>(undefined);
  /** The files of that folder that are shown: they are only there to tell what the folder holds, so not all of a huge one. */
  protected readonly shownFiles = computed(() => this.listing()?.files.slice(0, MAX_FILES_SHOWN) ?? []);
  protected readonly hiddenFiles = computed(() => (this.listing()?.files.length ?? 0) - this.shownFiles().length);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | undefined>(undefined);
  /** What stands in the path box: the path of the folder shown, until it is typed over. */
  protected readonly typed = signal('');

  ngOnInit(): void {
    void this.open(undefined);
  }

  /** Shows the folder whose path was typed. One that cannot be shown leaves the box as typed, to be put right. */
  protected go(event: Event): void {
    event.preventDefault();
    const path = this.typed().trim();
    if (path !== '' && !this.loading()) void this.open(path);
  }

  /**
   * Shows the folder above the one shown, where there is one: `parent` is null at the top. Any string is
   * somewhere to go, the empty one too (what is above the roots of a system that has several: its drives).
   */
  protected up(): void {
    const parent = this.listing()?.parent;
    if (parent !== null && parent !== undefined) void this.open(parent);
  }

  /** Shows a folder; without a path, the one the chooser starts in. On failure the current folder stays. */
  protected async open(path: string | undefined): Promise<void> {
    this.loading.set(true);
    this.error.set(undefined);
    try {
      const query = new URLSearchParams();
      if (!this.unconfined()) query.set('within', 'home');
      if (path !== undefined) query.set('path', path);
      const suffix = query.size > 0 ? `?${query}` : '';
      const listing = await apiGet(isDirectoryListing, `/api/directories${suffix}`);
      this.listing.set(listing);
      this.typed.set(listing.path);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }
}
