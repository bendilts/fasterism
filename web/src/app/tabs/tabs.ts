import { Location } from '@angular/common';
import { Component, DestroyRef, ElementRef, inject, input, output, signal, type Signal } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';

/** One tab: `problem`, when there is one, marks it and says what is wrong in there. */
export interface TabItem<T extends string = string> {
  readonly id: T;
  readonly label: string;
  /** A Material Symbols name. */
  readonly icon: string;
  readonly problem?: string | undefined;
}

/**
 * The tab bar of a page: the arrow keys, Home and End move between the tabs, as in any tab list. The page shows
 * the panel of the tab selected, as `<div role="tabpanel" [id]="'panel-' + id" [attr.aria-labelledby]="'tab-' + id">`.
 */
@Component({
  selector: 'app-tabs',
  styleUrl: './tabs.scss',
  template: `
    <div class="tabs" role="tablist" [attr.aria-label]="label()" (keydown)="move($event)">
      @for (item of tabs(); track item.id) {
        <button
          type="button"
          role="tab"
          [id]="'tab-' + item.id"
          [attr.aria-selected]="selected() === item.id"
          [attr.aria-controls]="'panel-' + item.id"
          [tabIndex]="selected() === item.id ? 0 : -1"
          [title]="item.problem ?? ''"
          (click)="chosen.emit(item.id)"
        >
          <span [attr.data-icon]="item.icon" aria-hidden="true"></span>
          {{ item.label }}
          @if (item.problem) {
            <span class="problem" data-icon="error" aria-hidden="true"></span>
          }
        </button>
      }
    </div>
  `,
})
export class Tabs {
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);

  readonly tabs = input.required<readonly TabItem[]>();
  /** What the tab list is of, for a screen reader. */
  readonly label = input.required<string>();
  readonly selected = input.required<string>();
  readonly chosen = output<string>();

  protected move(event: KeyboardEvent): void {
    const tabs = this.tabs();
    const at = tabs.findIndex((tab) => tab.id === this.selected());
    const to =
      event.key === 'ArrowRight'
        ? (at + 1) % tabs.length
        : event.key === 'ArrowLeft'
          ? (at - 1 + tabs.length) % tabs.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? tabs.length - 1
              : undefined;
    const next = to === undefined ? undefined : tabs[to];
    if (!next) return;
    event.preventDefault();
    this.chosen.emit(next.id);
    this.host.nativeElement.querySelector<HTMLElement>(`#tab-${next.id}`)?.focus();
  }
}

/** The tab a page shows, kept in its address (`?tab=`) so that a reload, or going back to the page, shows it again. */
export interface UrlTab<T extends string> {
  readonly current: Signal<T>;
  select(tab: T): void;
}

/**
 * The tab of the page being made, out of `ids`: the one its address names, else `fallback`, which the address
 * then leaves out. Choosing another replaces the address rather than adding to the history: Back leaves the
 * page, it does not go through its tabs. (Through Location, not the router: a tab is no navigation, and the
 * guards and titles of the route have nothing to say about it.) A navigation that stays on the page, such as a
 * link to it without `?tab=` while it is open, keeps the page but shows the tab its new address names. In an
 * injection context.
 */
export function tabInUrl<T extends string>(ids: readonly T[], fallback: T): UrlTab<T> {
  const router = inject(Router);
  const location = inject(Location);
  const inAddress = (): T => {
    const named = router.parseUrl(location.path()).queryParamMap.get('tab');
    return ids.find((id) => id === named) ?? fallback;
  };
  const current = signal<T>(inAddress());
  const navigations = router.events.subscribe((event) => {
    if (event instanceof NavigationEnd) current.set(inAddress());
  });
  inject(DestroyRef).onDestroy(() => navigations.unsubscribe());
  return {
    current: current.asReadonly(),
    select(tab: T): void {
      current.set(tab);
      const url = router.parseUrl(location.path());
      const { tab: _, ...others } = url.queryParams;
      url.queryParams = tab === fallback ? others : { ...others, tab };
      location.replaceState(router.serializeUrl(url));
    },
  };
}
