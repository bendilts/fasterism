import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { FieldDefinition } from '@fasterism/shared/tool/field';
import type { LaidOutGroup } from '@fasterism/shared/tool/layout';
import { fakeBackend } from '../files/fake-backend';
import { at } from './lookup';
import { SettingGroups, type SettingChange } from './setting-groups';

const number = (label: string, fallback = 0): FieldDefinition => ({ type: 'number', label, integer: false, default: fallback });
const flag = (label: string): FieldDefinition => ({ type: 'boolean', label, default: false });
const slider: FieldDefinition = { type: 'number', label: 'Amount', integer: false, min: 0, max: 1, slider: {}, default: 0.5 };

const GROUPS: readonly LaidOutGroup[] = [
  {
    title: 'Pixel rejection',
    fields: [
      { id: 'sigmaLow', field: number('Sigma low', 4) },
      { id: 'sigmaHigh', field: number('Sigma high', 3) },
    ],
  },
  { title: 'Region of interest', fields: [{ id: 'useROI', field: flag('Use ROI') }] },
  { title: 'Not used in a step', note: 'The app sets these itself.', fields: [{ id: 'amount', field: slider }] },
];

describe('SettingGroups', () => {
  let fixture: ComponentFixture<SettingGroups>;
  let host: HTMLElement;
  let committed: SettingChange[];
  let drafts: SettingChange[];

  const show = async (groups: readonly LaidOutGroup[], values: Record<string, unknown>, open?: readonly string[]) => {
    fixture = TestBed.createComponent(SettingGroups);
    fixture.componentRef.setInput('groups', groups);
    fixture.componentRef.setInput('values', values);
    if (open) fixture.componentRef.setInput('open', open);
    committed = [];
    drafts = [];
    fixture.componentInstance.commit.subscribe((next) => committed.push(next));
    fixture.componentInstance.draft.subscribe((next) => drafts.push(next));
    host = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
  };
  const headings = () => [...host.querySelectorAll<HTMLButtonElement>('button.heading')];
  const heading = (title: string): HTMLButtonElement => {
    const found = headings().find((button) => button.querySelector('.title')?.textContent === title);
    if (!found) throw new Error(`no group ${title}`);
    return found;
  };
  const labels = () => [...host.querySelectorAll('app-field .name')].map((name) => name.textContent.trim());
  const click = async (element: HTMLElement) => {
    element.click();
    await fixture.whenStable();
  };

  beforeEach(() => {
    fakeBackend(() => undefined);
  });

  it('lists every group as a folded heading that says how many settings it has', async () => {
    await show(GROUPS, {});
    expect(headings().map((button) => button.querySelector('.title')?.textContent)).toEqual([
      'Pixel rejection',
      'Region of interest',
      'Not used in a step',
    ]);
    expect(headings().map((button) => button.getAttribute('aria-expanded'))).toEqual(['false', 'false', 'false']);
    expect(headings().map((button) => button.querySelector('.count')?.textContent.trim())).toEqual(['2', '1', '1']);
    expect(heading('Pixel rejection').querySelector('.count')?.getAttribute('aria-label')).toBe('2 settings');
    expect(heading('Region of interest').querySelector('.count')?.getAttribute('aria-label')).toBe('1 setting');
    expect(host.querySelectorAll('app-field').length).toBe(0);
  });

  it('opens and closes a group from its heading, which is a button for the keyboard too, and leaves the others as they are', async () => {
    await show(GROUPS, {});
    const rejection = heading('Pixel rejection');
    // a real button: a stop of the Tab key that Enter and Space press
    expect(rejection.tagName).toBe('BUTTON');
    expect(rejection.type).toBe('button');
    expect(rejection.tabIndex).toBe(0);
    expect(rejection.getAttribute('aria-controls')).toBeNull();
    expect(rejection.querySelector('[data-icon]')?.getAttribute('data-icon')).toBe('chevron_right');

    await click(rejection);
    expect(rejection.getAttribute('aria-expanded')).toBe('true');
    expect(rejection.querySelector('[data-icon]')?.getAttribute('data-icon')).toBe('expand_more');
    expect(labels()).toEqual(['Sigma low', 'Sigma high']);
    // the heading names what it opened, and that is a group called by the heading
    const panel = host.querySelector(`#${rejection.getAttribute('aria-controls') ?? 'none'}`);
    expect(panel?.getAttribute('role')).toBe('group');
    expect(panel?.getAttribute('aria-label')).toBe('Pixel rejection');
    expect(panel?.querySelectorAll('app-field').length).toBe(2);

    await click(heading('Region of interest'));
    expect(labels()).toEqual(['Sigma low', 'Sigma high', 'Use ROI']);
    await click(heading('Pixel rejection'));
    expect(heading('Pixel rejection').getAttribute('aria-expanded')).toBe('false');
    expect(labels()).toEqual(['Use ROI']);
  });

  it('says on a heading how many of its settings are not at their default, folded or not', async () => {
    await show(GROUPS, { sigmaLow: 4, sigmaHigh: 2.5, useROI: true, amount: 0.5 });
    expect(headings().map((button) => button.querySelector('.changed')?.textContent.trim())).toEqual(['1 changed', '1 changed', undefined]);
    fixture.componentRef.setInput('values', { sigmaLow: 1, sigmaHigh: 2.5, useROI: false });
    await fixture.whenStable();
    expect(headings().map((button) => button.querySelector('.changed')?.textContent.trim())).toEqual(['2 changed', undefined, undefined]);
  });

  it('gives a change to a setting with the id of the setting, and a slider’s drag as a draft', async () => {
    await show(GROUPS, { sigmaLow: 4, amount: 0.5 }, ['Pixel rejection', 'Not used in a step']);
    expect(headings().map((button) => button.getAttribute('aria-expanded'))).toEqual(['true', 'false', 'true']);
    const box = at(host.querySelectorAll<HTMLInputElement>('app-field input[type=number]'), 0);
    expect(box.value).toBe('4');
    box.value = '2.5';
    box.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(committed).toEqual([{ id: 'sigmaLow', value: 2.5 }]);

    const range = at(host.querySelectorAll<HTMLInputElement>('app-field input[type=range]'), 0);
    range.value = '0.75';
    range.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(drafts).toEqual([{ id: 'amount', value: 0.75 }]);
    expect(committed.length).toBe(1);
    // the note of a group is under its heading
    expect(host.querySelector('.note')?.textContent).toBe('The app sets these itself.');
  });

  it('shows a group with no title as it is, with no heading, and keeps what was opened when the groups change', async () => {
    await show([{ title: '', fields: [{ id: 'sigmaLow', field: number('Sigma low') }] }, ...GROUPS.slice(1)], {});
    expect(labels()).toEqual(['Sigma low']);
    expect(headings().length).toBe(2);
    await click(heading('Region of interest'));
    // another value somewhere made a group appear before it: what was open stays open
    fixture.componentRef.setInput('groups', GROUPS);
    await fixture.whenStable();
    expect(headings().map((button) => button.getAttribute('aria-expanded'))).toEqual(['false', 'true', 'false']);
    expect(labels()).toEqual(['Use ROI']);
  });
});
