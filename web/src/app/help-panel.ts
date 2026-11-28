import type { ToolDefinition } from '@fasterism/shared/tool/definition';
import type { FieldDefinition } from '@fasterism/shared/tool/field';
import { parseHelp, type FieldHelp, type HelpSpan, type ToolAbout } from '@fasterism/shared/tool/help/help';

/** How far the panel's point is from the step, how big the point is, and how near the edge of the window the panel may come, in pixels. */
const GAP = 6;
const POINT = 8;
const MARGIN = 8;
/** How high above the label's middle the panel starts, so that the text begins where the eye is (and the point is near its top). */
const LEAD = 26;
/** How long the panel waits, after the pointer has left the label or the panel, before it goes: long enough to cross to the panel. */
const LINGER = 250;
/** A bound at or above this is no bound to speak of (what a setting that takes any whole number is given, 2³¹). */
const UNBOUNDED = 1e9;

/** The one panel there is, what it is shown for now, and the timer that will take it away. */
let panel: HTMLElement | undefined;
let body: HTMLElement | undefined;
let shownFor: HTMLElement | undefined;
let hiding: ReturnType<typeof setTimeout> | undefined;
let panels = 0;

function cancelHide(): void {
  if (hiding !== undefined) clearTimeout(hiding);
  hiding = undefined;
}

/** Takes the panel away now. */
export function hideHelp(): void {
  cancelHide();
  if (!panel || !shownFor) return;
  shownFor.removeAttribute('aria-describedby');
  shownFor = undefined;
  removeEventListener('scroll', onScroll, true);
  removeEventListener('wheel', onOutside, true);
  removeEventListener('pointerdown', onOutside, true);
  removeEventListener('keydown', onKey, true);
  if (panel.matches(':popover-open')) panel.hidePopover();
  panel.hidden = true;
}

/** Takes the panel away in a moment, unless the pointer comes onto it (or onto the label again) first. */
export function hideHelpSoon(host?: HTMLElement): void {
  if (host !== undefined && host !== shownFor) return;
  cancelHide();
  hiding = setTimeout(hideHelp, LINGER);
}

/** Whether the panel is showing the help of this label. */
export function showingHelpFor(host: HTMLElement): boolean {
  return shownFor === host;
}

// what moves the label from under the panel takes the panel away; scrolling in the panel itself does not
function onScroll(event: Event): void {
  if (!(event.target instanceof Node) || !panel?.contains(event.target)) hideHelp();
}
function onOutside(event: Event): void {
  if (!(event.target instanceof Node) || !panel?.contains(event.target)) hideHelp();
}
function onKey(event: KeyboardEvent): void {
  if (event.key === 'Escape') hideHelp();
}

function create(): HTMLElement {
  const element = document.createElement('div');
  element.className = 'help-panel';
  element.id = `help-panel-${++panels}`;
  element.setAttribute('role', 'tooltip');
  // a popover is drawn in the browser's top layer: over the canvas, and over a modal dialog too
  if ('showPopover' in element) element.popover = 'manual';
  element.hidden = true;
  element.addEventListener('pointerenter', cancelHide);
  element.addEventListener('pointerleave', () => hideHelpSoon());
  body = document.createElement('div');
  body.className = 'help-body';
  element.append(body);
  document.body.append(element);
  return element;
}

function spans(parent: HTMLElement, line: readonly HelpSpan[]): void {
  for (const span of line) {
    const tag = { text: undefined, bold: 'strong', emphasis: 'em', code: 'code' }[span.kind];
    if (tag === undefined) parent.append(span.text);
    else {
      const element = document.createElement(tag);
      element.textContent = span.text;
      parent.append(element);
    }
  }
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  if (className) made.className = className;
  if (text !== undefined) made.textContent = text;
  return made;
}

function number(value: number, field: Extract<FieldDefinition, { type: 'number' }>): string {
  if (field.decimals !== undefined && !field.integer) return String(Number(value.toFixed(field.decimals)));
  return String(value);
}

/** What kind of value a setting holds, what it may be and what it starts at: the line under the heading. */
export function describeValue(field: FieldDefinition): string {
  switch (field.type) {
    case 'boolean':
      return `On or off · default ${field.default ? 'on' : 'off'}`;
    case 'number': {
      const kind = field.integer ? 'Whole number' : 'Number';
      const min = field.min !== undefined && field.min > -UNBOUNDED ? field.min : undefined;
      const max = field.max !== undefined && field.max < UNBOUNDED ? field.max : undefined;
      const range =
        min !== undefined && max !== undefined
          ? ` ${number(min, field)} to ${number(max, field)}`
          : min !== undefined
            ? `, at least ${number(min, field)}`
            : max !== undefined
              ? `, at most ${number(max, field)}`
              : '';
      return `${kind}${range} · default ${number(field.default, field)}`;
    }
    case 'enum': {
      const chosen = field.options.find((option) => option.value === field.default)?.label ?? field.default;
      return `${field.options.length} choices · default ${chosen}`;
    }
    case 'string':
      return field.default === '' ? 'Text' : `Text · default “${field.default}”`;
    case 'numbers':
      return 'A list of numbers';
    case 'table':
      return 'A table of rows';
    case 'json':
      return 'A raw value';
  }
}

/** Whose tool it is (for a step that is Siril commands, the command it is for), and where the toolbox files it: the line under the heading of a tool's help. */
export function describeTool(tool: ToolDefinition): string {
  const kind = tool.kind === 'siril' ? `Siril command ${tool.command}` : 'Fasterism tool';
  return tool.categories.length > 0 ? `${kind} · ${tool.categories.join(', ')}` : kind;
}

/** The heading, the line under it and the text: what the help of a setting and of a tool have in common. */
function fillText(target: HTMLElement, title: string, value: string, text: readonly string[]): void {
  target.replaceChildren();
  target.append(element('h3', 'help-title', title));
  target.append(element('p', 'help-value', value));
  for (const block of parseHelp(text)) {
    switch (block.kind) {
      case 'paragraph':
      case 'warning':
      case 'tip': {
        const paragraph = element('p', block.kind === 'paragraph' ? undefined : `help-${block.kind}`);
        if (block.kind !== 'paragraph') {
          const icon = element('span');
          icon.dataset['icon'] = block.kind === 'warning' ? 'warning' : 'lightbulb';
          icon.setAttribute('aria-hidden', 'true');
          paragraph.append(icon);
        }
        const text = element('span');
        spans(text, block.spans);
        paragraph.append(text);
        target.append(paragraph);
        break;
      }
      case 'list': {
        const list = element('ul');
        for (const item of block.items) {
          const entry = element('li');
          spans(entry, item);
          list.append(entry);
        }
        target.append(list);
        break;
      }
      case 'image': {
        const image = element('img', 'help-image');
        image.src = `help/${block.file}`;
        image.alt = block.alt;
        image.decoding = 'async';
        // drawn once it is there: the panel may need to move to keep it on the window
        image.addEventListener('load', () => shownFor && place(shownFor, stepOf(shownFor)));
        target.append(image);
        break;
      }
    }
  }
}

function fill(target: HTMLElement, help: FieldHelp, field: FieldDefinition): void {
  fillText(target, help.title ?? field.label, describeValue(field), help.text);
  if (help.options !== undefined && field.type === 'enum') {
    const explained = field.options.filter((option) => help.options && Object.hasOwn(help.options, option.value));
    if (explained.length > 0) {
      const list = element('dl', 'help-options');
      for (const option of explained) {
        const term = element('dt');
        term.textContent = option.label;
        if (option.value === field.default) term.append(element('span', 'help-default', ' (default)'));
        list.append(term);
        const description = element('dd');
        spans(
          description,
          parseHelp([help.options[option.value] ?? '']).flatMap((block) => ('spans' in block ? block.spans : [])),
        );
        list.append(description);
      }
      target.append(list);
    }
  }
}

/** The step a label is in (the frame of a step on the canvas), or the label itself where it is in none. */
function stepOf(host: HTMLElement): HTMLElement {
  return host.closest<HTMLElement>('app-node') ?? host;
}

/**
 * Beside the step, on the left where there is room (on the right where there is not), and as high as the
 * label: the point on its side is at the label's middle, wherever on the window the panel itself had to go.
 */
function place(host: HTMLElement, step: HTMLElement): void {
  if (!panel) return;
  const label = host.getBoundingClientRect();
  const frame = step.getBoundingClientRect();
  const size = panel.getBoundingClientRect();
  const leftRoom = frame.left - GAP - POINT - MARGIN;
  const rightRoom = innerWidth - frame.right - GAP - POINT - MARGIN;
  const onLeft = leftRoom >= size.width || leftRoom >= rightRoom;
  const left = onLeft ? frame.left - GAP - POINT - size.width : frame.right + GAP + POINT;
  const middle = label.top + label.height / 2;
  const top = Math.max(MARGIN, Math.min(middle - LEAD, innerHeight - MARGIN - size.height));
  panel.classList.toggle('on-right', !onLeft);
  panel.style.left = `${Math.max(MARGIN, Math.min(left, innerWidth - MARGIN - size.width))}px`;
  panel.style.top = `${top}px`;
  panel.style.setProperty('--point-y', `${Math.max(POINT + 4, Math.min(middle - top, size.height - POINT - 4))}px`);
}

/** Shows the panel for `host`, beside the step it is in, filled by `write` unless it is showing for `host` already. */
function show(host: HTMLElement, write: (target: HTMLElement) => void): void {
  cancelHide();
  panel ??= create();
  if (shownFor !== host) {
    shownFor?.removeAttribute('aria-describedby');
    if (body) {
      write(body);
      body.scrollTop = 0;
    }
  }
  panel.hidden = false;
  if (panel.popover === 'manual' && !panel.matches(':popover-open')) panel.showPopover();
  if (!shownFor) {
    addEventListener('scroll', onScroll, true);
    addEventListener('wheel', onOutside, { capture: true, passive: true });
    addEventListener('pointerdown', onOutside, true);
    addEventListener('keydown', onKey, true);
  }
  shownFor = host;
  host.setAttribute('aria-describedby', panel.id);
  place(host, stepOf(host));
}

/** Shows the help of the setting whose label is `host`, beside the step it is in. */
export function showHelp(host: HTMLElement, help: FieldHelp, field: FieldDefinition): void {
  show(host, (target) => fill(target, help, field));
}

/** Shows what `tool` is, beside the step whose title bar names it in `host`. */
export function showToolHelp(host: HTMLElement, about: ToolAbout, tool: ToolDefinition): void {
  show(host, (target) => fillText(target, tool.name, describeTool(tool), about.text));
}
