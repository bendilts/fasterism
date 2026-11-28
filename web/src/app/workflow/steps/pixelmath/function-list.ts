import { Component, computed, input, output, signal } from '@angular/core';
import {
  PM_CONSTANT_LIST,
  PM_FUNCTION_LIST,
  PM_OPERATOR_LIST,
  PM_STATISTIC_LIST,
  type PmEntry,
} from '@fasterism/shared/tool/sirilpm-functions';

/** Something to put into a box: the text, and where the caret goes in it. */
export interface Insertion {
  readonly text: string;
  readonly caret: number;
}

/** One line of the list. */
export interface ListEntry {
  readonly key: string;
  readonly section: string;
  /** What is shown: the name, or the operator. */
  readonly title: string;
  /** How it is written. */
  readonly form: string;
  readonly summary: string;
  readonly insertion: Insertion;
  /** What a search is matched against. */
  readonly words: string;
}

/** A call with the caret between its brackets, a statistic with the caret on the image's name. */
const insertionOf = (entry: PmEntry, operator: boolean): Insertion =>
  operator
    ? { text: entry.name, caret: entry.name.length }
    : entry.takes
      ? { text: `${entry.name}()`, caret: entry.name.length + 1 }
      : { text: entry.name, caret: entry.name.length };

const listed = (section: string, prefix: string, entries: readonly PmEntry[], operator = false): ListEntry[] =>
  entries.map((entry) => ({
    key: `${prefix}:${entry.name}:${entry.form}`,
    section,
    title: entry.name,
    form: entry.form,
    summary: entry.summary,
    insertion: insertionOf(entry, operator),
    words: [entry.name, entry.form, entry.summary].join(' ').toLowerCase(),
  }));

/** Everything Siril's PixelMath has, in order: functions, statistics of an image, operators, constants. */
export const LIST: readonly ListEntry[] = [
  ...listed('Functions', 'f', PM_FUNCTION_LIST),
  ...listed('Statistics of an image', 's', PM_STATISTIC_LIST),
  ...listed('Operators', 'o', PM_OPERATOR_LIST, true),
  ...listed('Constants', 'c', PM_CONSTANT_LIST),
];

/** An image an expression can name: one of the step's ports I1 … I10, and whether a line ends on it. */
export interface NamedImage {
  readonly name: string;
  readonly connected: boolean;
}

/** The images of the step, first in the list. */
export function imageEntries(images: readonly NamedImage[]): ListEntry[] {
  return images.map((image) => ({
    key: `i:${image.name}`,
    section: 'Images of the step',
    title: image.name,
    form: `${image.name}, med(${image.name}) …`,
    summary:
      image.name === 'I1'
        ? 'The image the step works on.'
        : image.connected
          ? `The image connected to “${image.name}”.`
          : `The image on the port “${image.name}”: connect one there to use it.`,
    insertion: { text: image.name, caret: image.name.length },
    words: [image.name, 'image', 'port'].join(' ').toLowerCase(),
  }));
}

let lists = 0;

/** The entries a search finds, in the list's order: those whose name begins with it first. */
export function search(entries: readonly ListEntry[], query: string): ListEntry[] {
  const q = query.trim().toLowerCase();
  if (q === '') return [...entries];
  const named = entries.filter((e) => e.title.toLowerCase().startsWith(q));
  const rest = entries.filter((e) => !named.includes(e) && e.words.includes(q));
  return [...named, ...rest];
}

/**
 * The list of what Siril's PixelMath has (its functions, the statistics of an image, its operators and
 * constants), after the images of the step's ports I1 … I10, with a box to search it. Choosing one (a click, or
 * Enter on it) puts it into the box that last had the caret, at the caret (`insert`): a function with the caret
 * between its brackets.
 */
@Component({
  selector: 'app-pixelmath-functions',
  styles: `
    @use 'mixins' as *;

    :host {
      @include column(0.25rem);
    }
    input {
      @include text-field(0.15rem 0.3rem);
    }
    .entries {
      @include plain-list;
      max-height: 14rem;
      overflow-y: auto;
      border: 1px solid var(--border);
      border-radius: 4px;
    }
    h4 {
      margin: 0;
      padding: 0.2rem 0.3rem 0.1rem;
      font-size: 0.85em;
      font-weight: 600;
      opacity: 0.7;
    }
    .entry {
      @include ghost-button(0.1rem 0.3rem);
      display: block;
      width: 100%;
      text-align: left;
    }
    .title {
      @include mono;
      font-weight: 600;
    }
    .summary {
      margin-left: 0.4rem;
      opacity: 0.75;
    }
    .count {
      margin: 0;
      font-size: 0.85em;
      opacity: 0.7;
    }
  `,
  template: `
    <input
      #queryInput
      type="search"
      aria-label="Search the functions"
      placeholder="Search the functions"
      [attr.aria-controls]="id"
      (input)="query.set(queryInput.value)"
      (keydown.enter)="first()"
    />
    <p class="count" role="status">{{ found().length === 1 ? '1 found' : found().length + ' found' }}</p>
    <ul class="entries" [id]="id" aria-label="Images, functions, statistics, operators and constants">
      @for (entry of found(); track entry.key; let index = $index) {
        @if (index === 0 || found()[index - 1]?.section !== entry.section) {
          <li>
            <h4>{{ entry.section }}</h4>
          </li>
        }
        <li>
          <button type="button" class="entry" [title]="entry.form" (click)="insert.emit(entry.insertion)">
            <span class="title">{{ entry.title }}</span
            ><span class="summary">{{ entry.summary }}</span>
          </button>
        </li>
      }
    </ul>
  `,
})
export class FunctionList {
  readonly insert = output<Insertion>();
  /** The images of the step's ports, which an expression names I1 … I10. */
  readonly images = input<readonly NamedImage[]>([]);

  protected readonly id = `pixelmath-functions-${++lists}`;
  protected readonly query = signal('');
  protected readonly found = computed(() => search([...imageEntries(this.images()), ...LIST], this.query()));

  /** Enter in the search box takes what was found first. */
  protected first(): void {
    const [entry] = this.found();
    if (entry) this.insert.emit(entry.insertion);
  }
}
