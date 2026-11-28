import { computed, DestroyRef, Directive, ElementRef, inject, Injectable, InjectionToken, input, signal } from '@angular/core';
import { HoverHelp } from './hover-help';
import type { FieldDefinition } from '@fasterism/shared/tool/field';
import {
  fieldHelp,
  toolAbout,
  type AboutIndex,
  type FieldHelp,
  type HelpIndex,
  type ToolAbout,
  type ToolHelp,
} from '@fasterism/shared/tool/help/help';
import type { ToolDefinition } from '@fasterism/shared/tool/definition';
import { hideFullText, showFullText } from '../full-text';
import { hideHelp, hideHelpSoon, showHelp, showingHelpFor, showToolHelp } from '../help-panel';

/** The tool of the step a setting is shown in: given by the frame of each step of the canvas (NodeFrame), like STEP_ID. */
export const STEP_TOOL = new InjectionToken<() => ToolDefinition | undefined>('the tool of the step a setting belongs to');

/**
 * The help of every tool and of its settings (shared/src/tool/help/). It is text, a good part of a megabyte of
 * it, and nobody needs it before they point at a label: it is loaded on its own, as soon as the editor has a moment.
 */
@Injectable({ providedIn: 'root' })
export class SettingHelp {
  private readonly loaded = signal<{ readonly index: HelpIndex; readonly common: ToolHelp; readonly about: AboutIndex } | undefined>(
    undefined,
  );

  constructor() {
    const load = (): void => {
      import('@fasterism/shared/tool/help/index').then(
        ({ HELP_INDEX, COMMON_HELP, ABOUT_INDEX }) => this.loaded.set({ index: HELP_INDEX, common: COMMON_HELP, about: ABOUT_INDEX }),
        (error: unknown) => console.warn('the help for tools and settings could not be loaded', error),
      );
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(load, { timeout: 2000 });
    else setTimeout(load, 0);
  }

  /** The help for setting `field` of `tool`, once it is loaded, if there is some. */
  of(tool: ToolDefinition | undefined, field: string | undefined): FieldHelp | undefined {
    const help = this.loaded();
    if (!help || !tool || tool.kind === 'composite' || field === undefined) return undefined;
    return fieldHelp(help.index, help.common, tool, field);
  }

  /** What `tool` is, once the help is loaded, if that is written down. */
  about(tool: ToolDefinition | undefined): ToolAbout | undefined {
    const help = this.loaded();
    return help && tool ? toolAbout(help.about, tool) : undefined;
  }
}

/**
 * On the label of a setting: its help, in a panel beside the step (help-panel.ts), as soon as the pointer is on
 * it, unless the help is turned off (the action bar's Help button: hover-help.ts). The panel stays while the pointer goes over to it, to be scrolled or read at leisure. A setting with no
 * help gets what any text cut short gets: its whole label in a tip (FullText), if the label does not fit.
 */
@Directive({
  selector: '[appLabelHelp]',
  host: {
    // (no hint of help, the cursor or the underline, while the help is turned off)
    '[class.has-help]': 'appLabelHelp() !== undefined && hoverHelp.on()',
    '(pointerenter)': 'show()',
    '(pointerleave)': 'leave()',
    '(pointerdown)': 'hideFullText(host)',
  },
})
export class LabelHelp {
  /** The help of the setting, if it has some. */
  readonly appLabelHelp = input.required<FieldHelp | undefined>();
  /** The setting: its label is the heading, and what values it takes is said under it. */
  readonly helpField = input.required<FieldDefinition>();

  protected readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly hideFullText = hideFullText;
  protected readonly hoverHelp = inject(HoverHelp);

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      hideFullText(this.host);
      if (showingHelpFor(this.host)) hideHelp();
    });
  }

  protected show(): void {
    const help = this.appLabelHelp();
    // (with the help turned off, only what a label cut short shows: its whole text)
    if (help && this.hoverHelp.on()) showHelp(this.host, help, this.helpField());
    else showFullText(this.host);
  }

  protected leave(): void {
    hideFullText(this.host);
    hideHelpSoon(this.host);
  }
}

/**
 * On the tool's name in a step's title bar: what the tool is, what it is for and what else does its job, in the
 * same panel beside the step and under the same Help button as the help of a setting (LabelHelp). The title
 * bar says how a step is moved and renamed in a tip of the browser's own; while the help is there to show, the
 * tool's name has an empty one, so that the two are not shown over each other.
 */
@Directive({
  selector: '[appToolHelp]',
  host: {
    '[class.has-help]': 'shows()',
    '[attr.title]': "shows() ? '' : null",
    '(pointerenter)': 'show()',
    '(pointerleave)': 'leave()',
  },
})
export class ToolHelpTip {
  /** The tool the step is of. */
  readonly appToolHelp = input.required<ToolDefinition | undefined>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly hoverHelp = inject(HoverHelp);
  private readonly help = inject(SettingHelp);
  private readonly about = computed(() => this.help.about(this.appToolHelp()));
  /** There is something to say about the tool, and the help is not turned off. */
  protected readonly shows = computed(() => this.about() !== undefined && this.hoverHelp.on());

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      if (showingHelpFor(this.host)) hideHelp();
    });
  }

  protected show(): void {
    const about = this.about();
    const tool = this.appToolHelp();
    if (about && tool && this.hoverHelp.on()) showToolHelp(this.host, about, tool);
  }

  protected leave(): void {
    hideHelpSoon(this.host);
  }
}
