import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { CustomTool, ToolDefinition } from '@fasterism/shared/tool/definition';
import type { FieldHelp, ToolAbout } from '@fasterism/shared/tool/help/help';
import { fakeBackend } from '../files/fake-backend';
import { hideHelp } from '../help-panel';
import { Field } from './field';
import { HoverHelp } from './hover-help';
import { SettingHelp, STEP_TOOL, ToolHelpTip } from './label-help';
import { Promotion, STEP_ID } from './promotion';

const TOOL: CustomTool = {
  id: 'tool_app_sample',
  kind: 'custom',
  version: 1,
  name: 'Sample',
  categories: [],
  inputs: [],
  outputs: [],
  fields: {
    amount: { type: 'number', label: 'Amount', integer: false, min: 0, max: 1, default: 0.5 },
    plain: { type: 'boolean', label: 'Plain', default: false },
  },
};
const AMOUNT: FieldHelp = { text: ['How much of it.'] };
const ABOUT: ToolAbout = { text: ['A sample of a tool.', '**Instead:** a real one.'] };

/** The help as SettingHelp would have it, loaded: for the sample tool's Amount only. */
class LoadedHelp {
  readonly loaded = signal(true);
  of(tool: ToolDefinition | undefined, field: string | undefined): FieldHelp | undefined {
    return this.loaded() && tool?.id === TOOL.id && field === 'amount' ? AMOUNT : undefined;
  }
  about(tool: ToolDefinition | undefined): ToolAbout | undefined {
    return this.loaded() && tool?.id === TOOL.id ? ABOUT : undefined;
  }
}

/** A title bar, as far as the tool's name goes. */
@Component({
  imports: [ToolHelpTip],
  template: `<header title="Drag to move">
    <span class="tool" [appToolHelp]="tool()">{{ tool()?.name }}</span>
  </header>`,
})
class TitleBar {
  readonly tool = signal<ToolDefinition | undefined>(TOOL);
}

describe('the help of a setting', () => {
  beforeEach(() => {
    fakeBackend(() => undefined);
    TestBed.configureTestingModule({
      providers: [
        { provide: SettingHelp, useClass: LoadedHelp },
        { provide: STEP_ID, useValue: () => 'node_1' },
        { provide: STEP_TOOL, useValue: () => TOOL },
      ],
    });
  });
  afterEach(() => hideHelp());

  const show = async (name: string) => {
    const fixture = TestBed.createComponent(Field);
    fixture.componentRef.setInput('field', TOOL.fields[name]);
    fixture.componentRef.setInput('value', TOOL.fields[name]?.default);
    fixture.componentRef.setInput('name', name);
    await fixture.whenStable();
    const label = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.name');
    if (!label) throw new Error('no label');
    return label;
  };
  const panel = () => document.querySelector<HTMLElement>('.help-panel');

  it('is shown beside the step as soon as the pointer is on the label', async () => {
    const label = await show('amount');
    expect(label.classList.contains('has-help')).toBe(true);
    label.dispatchEvent(new PointerEvent('pointerenter'));
    expect(panel()?.hidden).toBe(false);
    expect(panel()?.querySelector('.help-title')?.textContent).toBe('Amount');
    expect(panel()?.textContent).toContain('How much of it.');
  });

  it('is not shown while the help is turned off, and the choice is remembered', async () => {
    const help = TestBed.inject(HoverHelp);
    const label = await show('amount');
    label.dispatchEvent(new PointerEvent('pointerenter'));
    expect(panel()?.hidden).toBe(false);
    // turning it off takes away what is shown, and the label's hint of it (the help cursor, the underline)
    help.set(false);
    expect(panel()?.hidden).toBe(true);
    TestBed.tick();
    expect(label.classList.contains('has-help')).toBe(false);
    label.dispatchEvent(new PointerEvent('pointerleave'));
    label.dispatchEvent(new PointerEvent('pointerenter'));
    expect(panel()?.hidden).toBe(true);
    expect(localStorage.getItem('fasterism.hover-help')).toBe('off');
    help.set(true);
    TestBed.tick();
    expect(label.classList.contains('has-help')).toBe(true);
    label.dispatchEvent(new PointerEvent('pointerenter'));
    expect(panel()?.hidden).toBe(false);
    expect(localStorage.getItem('fasterism.hover-help')).toBe('on');
  });

  it('is shown on the name box of a setting shown on the composite, which stands for its label', async () => {
    // (the canvas is the inside of a composite, and Amount is shown on it by another name)
    TestBed.overrideProvider(Promotion, {
      useValue: {
        possible: () => true,
        composite: () => 'Outer',
        of: (_node: string, field: string) => (field === 'amount' ? { name: 'Strength', linked: 1 } : undefined),
      },
    });
    const fixture = TestBed.createComponent(Field);
    fixture.componentRef.setInput('field', TOOL.fields['amount']);
    fixture.componentRef.setInput('value', 0.5);
    fixture.componentRef.setInput('name', 'amount');
    await fixture.whenStable();
    const box = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.hoisted');
    if (!box) throw new Error('no name box');
    expect(box.classList.contains('has-help')).toBe(true);
    box.dispatchEvent(new PointerEvent('pointerenter'));
    expect(panel()?.hidden).toBe(false);
    expect(panel()?.querySelector('.help-title')?.textContent).toBe('Amount');
  });

  it('is not there for a setting with nothing to say about it', async () => {
    const label = await show('plain');
    expect(label.classList.contains('has-help')).toBe(false);
    label.dispatchEvent(new PointerEvent('pointerenter'));
    expect(panel() === null || panel()?.hidden).toBe(true);
  });

  it('is shown for the tool itself with the pointer on its name in the title bar, unless turned off', async () => {
    const fixture = TestBed.createComponent(TitleBar);
    await fixture.whenStable();
    const name = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.tool');
    if (!name) throw new Error('no tool name');
    expect(name.classList.contains('has-help')).toBe(true);
    // (an empty tip of its own, so that the title bar's is not shown over the help)
    expect(name.getAttribute('title')).toBe('');
    name.dispatchEvent(new PointerEvent('pointerenter'));
    expect(panel()?.hidden).toBe(false);
    expect(panel()?.querySelector('.help-title')?.textContent).toBe('Sample');
    expect(panel()?.querySelector('.help-value')?.textContent).toBe('Fasterism tool');
    expect(panel()?.textContent).toContain('A sample of a tool.');

    TestBed.inject(HoverHelp).set(false);
    await fixture.whenStable();
    expect(panel()?.hidden).toBe(true);
    expect(name.classList.contains('has-help')).toBe(false);
    expect(name.hasAttribute('title')).toBe(false);
    name.dispatchEvent(new PointerEvent('pointerenter'));
    expect(panel()?.hidden).toBe(true);
    TestBed.inject(HoverHelp).set(true);

    // a tool nothing is written about has no help to hint at
    fixture.componentInstance.tool.set({ ...TOOL, id: 'tool_app_other' });
    await fixture.whenStable();
    expect(name.classList.contains('has-help')).toBe(false);
  });
});
