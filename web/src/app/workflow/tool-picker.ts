import { afterNextRender, Component, computed, ElementRef, inject, InjectionToken, input, output, signal, viewChild } from '@angular/core';
import {
  AUTO_CROP,
  BLEND,
  BLURX,
  CURVES,
  DISPLAY_IMAGE,
  DISPLAY_STATUS,
  FILES,
  INPUT,
  JPEG,
  TIFF,
  OUTPUT,
  PICK,
  REDUCE_STARS,
  SELECT,
  SELECT_SUBFRAMES,
  WRITE_UP,
} from '@fasterism/shared/tool/custom';
import { allTools, withTools, type Tool } from '@fasterism/shared/tool/registry';
import { AUTOSTRETCH, GHT, LINEAR_MATCH, LRGB, MTF, PLATESOLVE, RGBCOMP, RMGREEN, SATU } from '@fasterism/shared/tool/siril';
import type { CompositeSteps } from '@fasterism/shared/workflow/composites';
import type { NewStep } from '@fasterism/shared/workflow/edit';
import { splitLibraryPath } from '@fasterism/shared/workflow/library';
import { SavedComposites } from '../composites/saved-composites';
import { keepFocusIn, listMove, onScreen, popupId, POPUP_HEIGHT, POPUP_WIDTH } from './popup';
import {
  standardWorkflows,
  unavailableStandardWorkflows,
  type StandardWorkflow,
  type UnavailableStandardWorkflow,
} from '@fasterism/shared/workflow/standard';

/**
 * The parts of the list shown while nothing is typed, in order, by the title each is shown under. The last part,
 * every tool there is, has no title of its own: it is under the titles of the tools' categories (`Choice.group`).
 */
const SECTIONS = { custom: 'Your composites', standard: 'Standard workflows', common: 'Common steps', tools: 'All tools' } as const;
type Section = keyof typeof SECTIONS;

/**
 * The categories of the tools in the order the list of all tools has them: roughly the order a workflow goes
 * through them, from the frames to the picture, then what serves the rest. A category that is not here comes
 * after these, by name.
 */
export const CATEGORY_ORDER: readonly string[] = [
  'Sources',
  'Preprocessing',
  'Stretch',
  'Background',
  'Colour',
  'Channels',
  'Noise reduction',
  'Sharpening',
  'Stars',
  'Geometry',
  'Cosmetic',
  'Astrometry',
  'Filters',
  'Masks',
  'Pixel math',
  'Output',
  'Structure',
];

/** Orders categories as the list of all tools has them. */
export function byCategory(a: string, b: string): number {
  const place = (category: string): number => {
    const at = CATEGORY_ORDER.indexOf(category);
    return at < 0 ? CATEGORY_ORDER.length : at;
  };
  return place(a) - place(b) || a.toLowerCase().localeCompare(b.toLowerCase());
}

/**
 * Something the search box offers: a tool, a standard workflow (a ready-made composite step), or a composite the user saved for re-use.
 * A standard workflow this build cannot make is listed too, greyed out and with the reason (`unavailable`), and cannot be picked.
 */
export interface Choice {
  /** Unique in the list: a tool that is also a common step is in it twice, under two ids. */
  readonly id: string;
  readonly name: string;
  readonly categories: string;
  /** What picking it adds; nothing for one that cannot be picked. */
  readonly step?: NewStep;
  /** Why it cannot be picked, in a few words shown next to its name (`description` has the whole of it). */
  readonly unavailable?: string;
  /** Shown on hover. */
  readonly description?: string;
  readonly section: Section;
  /** For a tool in the list of all tools: the category it is listed under there (a tool of two categories is there twice). */
  readonly group?: string;
  /** For a saved composite that is in a folder: which. */
  readonly folder?: string;
  /** Lower case, for matching. */
  readonly nameKey: string;
  readonly allKey: string;
}

function choice(
  from: Pick<Choice, 'id' | 'name' | 'categories' | 'step' | 'description' | 'section' | 'group' | 'folder' | 'unavailable'>,
): Choice {
  return { ...from, nameKey: from.name.toLowerCase(), allKey: `${from.name} ${from.categories}`.toLowerCase() };
}

const byName = (a: Choice, b: Choice): number => a.nameKey.localeCompare(b.nameKey);

/**
 * The entries for the standard workflows: the ones this build can make in their own order (the order they are
 * used in), then the ones it cannot, which say why (a tool or a setting this build does not have) and cannot be
 * picked.
 */
export function standardChoicesFrom(
  available: readonly StandardWorkflow[],
  unavailable: readonly UnavailableStandardWorkflow[],
): readonly Choice[] {
  return [
    ...available.map((workflow) => choice({ ...workflow, categories: 'Standard workflow', section: 'standard' })),
    ...unavailable.map(({ id, name, errors, missingTools }) =>
      choice({
        id,
        name,
        categories: 'Standard workflow',
        section: 'standard',
        unavailable: missingTools.length > 0 ? `Needs ${missingTools.join(', ')}` : 'Not available',
        description: `Not available: ${errors.join('; ')}`,
      }),
    ),
  ];
}

/**
 * The standard workflows (standardChoicesFrom). Made when the search box first lists them and not when the page
 * loads: building them takes a moment (standard.ts).
 */
const standardChoices = withTools((): readonly Choice[] => standardChoicesFrom(standardWorkflows(), unavailableStandardWorkflows()));

/** The standard workflows the search box lists: the app's, made the first time a search box opens; a test provides others. */
export const STANDARD_CHOICES = new InjectionToken<readonly Choice[]>('the standard workflows the search box lists', {
  providedIn: 'root',
  factory: standardChoices,
});

/**
 * The composites the user saved for re-use (SavedComposites), in the order of their library. Picking one adds
 * its step as it is: a copy, which has nothing to do with the saved one from then on.
 */
export function customChoices(composites: CompositeSteps['composites']): readonly Choice[] {
  return composites.map(({ name, path, step }) => {
    const folder = splitLibraryPath(path).parent;
    return choice({
      id: `custom:${path}`,
      name,
      categories: folder === '' ? 'Your composite' : `Your composite · ${folder}`,
      step,
      section: 'custom',
      ...(folder === '' ? {} : { folder }),
    });
  });
}

/** The steps that only mean something inside a composite: its ports, and what it shows of its run. */
const INSIDE_TOOLS = [INPUT, OUTPUT, DISPLAY_IMAGE, DISPLAY_STATUS] as const;

/** The tools a step can be added for at the top level of a workflow: all but the ones for the inside of a composite. */
const topLevelTools = withTools((): readonly Tool[] => allTools().filter((tool) => INSIDE_TOOLS.every((inside) => inside.id !== tool.id)));

/** Those tools by name, each once: what a search looks through. */
const toolChoices = withTools((): readonly Choice[] =>
  topLevelTools()
    .map((tool) => choice({ id: tool.id, name: tool.name, categories: tool.categories.join(', '), step: tool.id, section: 'tools' }))
    .sort(byName),
);

/**
 * Those tools as the list of all tools has them: category by category (CATEGORY_ORDER), by name within one. A
 * tool is under every category it has, so one of two categories is there twice, under two ids; one of none is
 * under "Other", after the rest.
 */
const catalogueChoices = withTools((): readonly Choice[] => {
  const UNCATEGORISED = 'Other';
  const listed = topLevelTools().flatMap((tool) =>
    (tool.categories.length > 0 ? tool.categories : [UNCATEGORISED]).map((group, index) =>
      choice({
        id: index === 0 ? tool.id : `${tool.id}@${group}`,
        name: tool.name,
        categories: tool.categories.join(', '),
        step: tool.id,
        section: 'tools',
        group,
      }),
    ),
  );
  const order = (a: Choice, b: Choice): number => {
    if (a.group === b.group) return byName(a, b);
    if (a.group === UNCATEGORISED) return 1;
    if (b.group === UNCATEGORISED) return -1;
    return byCategory(a.group ?? '', b.group ?? '');
  };
  return listed.sort(order);
});

/** The ports of a composite and what it shows, offered inside one (and only there: they mean nothing at the top level). */
const PORT_CHOICES: readonly Choice[] = INSIDE_TOOLS.map((tool) =>
  choice({ id: tool.id, name: tool.name, categories: tool.categories.join(', '), step: tool.id, section: 'common' }),
);

/**
 * The tools worth having next to the standard workflows, roughly in the order a workflow uses them: where
 * the frames come from and the result goes, the combine steps, and what is done by hand between the blocks.
 */
const COMMON_TOOLS: readonly Tool[] = [
  FILES,
  SELECT,
  PICK,
  SELECT_SUBFRAMES,
  JPEG,
  TIFF,
  WRITE_UP,
  LRGB,
  RGBCOMP,
  BLEND,
  LINEAR_MATCH,
  AUTOSTRETCH,
  MTF,
  GHT,
  BLURX,
  REDUCE_STARS,
  CURVES,
  RMGREEN,
  SATU,
  AUTO_CROP,
  PLATESOLVE,
];
const commonChoices = withTools((): readonly Choice[] =>
  COMMON_TOOLS.map((tool) =>
    choice({ id: `common:${tool.id}`, name: tool.name, categories: tool.categories.join(', '), step: tool.id, section: 'common' }),
  ),
);

/** What is listed while nothing is typed, with the app's standard workflows. */
const unsearchedStandard = withTools((): readonly Choice[] => [...standardChoices(), ...commonChoices(), ...catalogueChoices()]);
const unsearchedChoices = (standard: readonly Choice[]): readonly Choice[] =>
  standard === standardChoices() ? unsearchedStandard() : [...standard, ...commonChoices(), ...catalogueChoices()];
/** What a search looks through: everything once. */
const searchedStandard = withTools((): readonly Choice[] => [...standardChoices(), ...toolChoices()]);
const searchedChoices = (standard: readonly Choice[]): readonly Choice[] =>
  standard === standardChoices() ? searchedStandard() : [...standard, ...toolChoices()];

/**
 * What the search box lists. With nothing typed: the user's own saved composites (`custom`), the standard workflows, the common steps, then every tool,
 * category by category (the common ones among them again). Otherwise the standard workflows and tools matching what was typed,
 * in one list: every word must occur in the name or a category; names starting with the text come first, then
 * names containing it, then the ones found by category, and by name within each of those; any that cannot be
 * picked (`unavailable`) after all the rest.
 *
 * `inside` a composite the Input and Output steps (its ports) and the display steps (what it shows) are offered
 * too, first among the common steps. A search looks through the saved composites as well.
 *
 * `standard` is the standard workflows to list (STANDARD_CHOICES), the app's unless a test says otherwise.
 */
export function searchTools(
  query: string,
  inside = false,
  custom: readonly Choice[] = [],
  standard: readonly Choice[] = standardChoices(),
): readonly Choice[] {
  const text = query.trim().toLowerCase();
  if (text === '') {
    const rest = inside ? [...standard, ...PORT_CHOICES, ...commonChoices(), ...catalogueChoices()] : unsearchedChoices(standard);
    return custom.length > 0 ? [...custom, ...rest] : rest;
  }
  const words = text.split(/\s+/);
  const rank = (choice: Choice): number =>
    (choice.unavailable === undefined ? 0 : 3) + (choice.nameKey.startsWith(text) ? 0 : choice.nameKey.includes(text) ? 1 : 2);
  return [...custom, ...(inside ? [...searchedChoices(standard), ...PORT_CHOICES] : searchedChoices(standard))]
    .filter((choice) => words.every((word) => choice.allKey.includes(word)))
    .sort((a, b) => rank(a) - rank(b) || byName(a, b));
}

/**
 * The search box that pops up where a step is to be added. Type to narrow the list, arrow keys and Enter (or a
 * click) to pick; Escape or a click anywhere else cancels.
 *
 * To assistive technology it is a combobox: the box to type in owns the list, and says which entry is marked
 * (the focus itself never leaves the box). Besides the arrows, Page Up and Page Down move the mark a screenful
 * and Home and End to the ends. Tab stays in the popup for as long as it is open.
 */
@Component({
  selector: 'app-tool-picker',
  styleUrl: './tool-picker.scss',
  templateUrl: './tool-picker.html',
  host: { '(document:keydown.escape)': 'cancelled.emit()' },
})
export class ToolPicker {
  /** Where to appear, in viewport pixels; moved as needed to stay on screen. */
  readonly anchor = input.required<{ left: number; top: number }>();
  /** The step is for the inside of a composite, where there are Input, Output and display steps to add as well. */
  readonly inside = input(false);
  /** A tool, or the ready-made step of a standard workflow. */
  readonly picked = output<NewStep>();
  readonly cancelled = output<void>();
  /**
   * The step is being added after an output, to be connected to it: the popup then also offers to connect that
   * output to a step that is already there (`connectExisting` says that this was chosen).
   */
  readonly connectable = input(false);
  readonly connectExisting = output<void>();

  /** What the ids of the list and its entries begin with: the box names them (`aria-controls`, `aria-activedescendant`). */
  protected readonly id = popupId('tool-picker');
  protected readonly width = POPUP_WIDTH;
  protected readonly height = POPUP_HEIGHT;
  protected readonly query = signal('');
  private readonly saved = inject(SavedComposites);
  private readonly custom = computed(() => customChoices(this.saved.steps()));
  private readonly standard = inject(STANDARD_CHOICES);
  protected readonly results = computed(() => searchTools(this.query(), this.inside(), this.custom(), this.standard));
  /**
   * While nothing is typed the list is in parts, each under a title: the title to show above the entry at an
   * index, for the first entry of each part, and whether the part is ruled off from the one before (`rule`).
   * The parts are the saved composites, the standard workflows and the common steps, each ruled off, and then
   * every tool, ruled off as a whole and under a title for each category. Empty in search results.
   */
  protected readonly titles = computed((): ReadonlyMap<number, { readonly text: string; readonly rule: boolean }> => {
    const titles = new Map<number, { readonly text: string; readonly rule: boolean }>();
    if (this.query().trim() !== '') return titles;
    this.results().forEach((choice, index, all) => {
      const before = all[index - 1];
      const part = choice.section !== before?.section;
      if (part || choice.group !== before?.group)
        titles.set(index, { text: choice.group ?? SECTIONS[choice.section], rule: part && index > 0 });
    });
    return titles;
  });
  /** Index in `results` of the entry Enter would pick. */
  protected readonly active = signal(0);

  protected readonly position = computed(() => onScreen(this.anchor()));

  private readonly search = viewChild.required<ElementRef<HTMLInputElement>>('search');
  private readonly list = viewChild.required<ElementRef<HTMLElement>>('list');

  constructor() {
    afterNextRender(() => this.search().nativeElement.focus());
    // the saved composites as they are now: one saved or uploaded since is in the list at once (or as soon as the answer is)
    void this.saved.refresh();
  }

  /** Where the pointer last was, to tell its movement from the list moving under it. */
  private pointer: { x: number; y: number } | undefined;

  /**
   * The pointer is over an entry. Only real movement counts: the popup opens under a pointer that is at rest,
   * and the list shifts under it while the user types, neither of which says anything about what they want.
   */
  protected hover(index: number, event: MouseEvent): void {
    const moved = this.pointer && (this.pointer.x !== event.screenX || this.pointer.y !== event.screenY);
    this.pointer = { x: event.screenX, y: event.screenY };
    if (moved) this.active.set(index);
  }

  protected type(text: string): void {
    this.query.set(text);
    this.active.set(0);
  }

  /** Tab, anywhere in the popup: the focus goes round in it. */
  protected keepInside(event: KeyboardEvent, popup: HTMLElement): void {
    keepFocusIn(popup, event);
  }

  /** A key in the box: the ones that move the mark in the list do that, and Enter picks. */
  protected onKey(event: KeyboardEvent): void {
    if (event.key === 'Enter') return this.pickActive();
    const index = listMove(event.key, this.active(), this.results().length);
    if (index === undefined) return;
    event.preventDefault(); // keep the caret where it is
    this.active.set(index);
    const list = this.list().nativeElement;
    // the list holds more than the entries (the title, the rule), so entries are found by role
    const item = list.querySelectorAll('[role="option"]').item(index);
    // optional calls: not every DOM has them (jsdom)
    if (index === 0)
      list.scrollTo?.({ top: 0 }); // the first entry, and any title over it
    else if (item instanceof HTMLElement) item.scrollIntoView?.({ block: 'nearest' });
  }

  protected pickActive(): void {
    this.pick(this.results()[this.active()]);
  }

  /** Enter or a click on an entry: one that cannot be picked (a standard workflow this build cannot make) does nothing. */
  protected pick(choice: Choice | undefined): void {
    if (choice?.step !== undefined) this.picked.emit(choice.step);
  }
}
