import { Injectable, signal } from '@angular/core';
import type { UserFilter } from '@fasterism/shared/filters';

/**
 * The user's filters, from the app's settings: what the filter choices of the composites on the canvas offer.
 * The editor puts them here once the settings have arrived; until then there are none, and a filter choice
 * offers nothing.
 */
@Injectable({ providedIn: 'root' })
export class UserFilters {
  readonly #filters = signal<readonly UserFilter[]>([]);
  readonly filters = this.#filters.asReadonly();

  set(filters: readonly UserFilter[]): void {
    this.#filters.set(filters);
  }
}
