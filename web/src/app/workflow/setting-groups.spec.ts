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
  { title: 'Measuring', note: 'Changing these measures again.', fields: [{ id: 'amount', field: slider }] },
];

describe('SettingGroups', () => {
  let fixture: ComponentFixture<SettingGroups>;
  let host: HTMLElement;
  let committed: SettingChange[];
  let drafts: SettingChange[];

  const show = async (groups: readonly LaidOutGroup[], values: Record<string, unknown>) => {
    fixture = TestBed.createComponent(SettingGroups);
    fixture.componentRef.setInput('groups', groups);
    fixture.componentRef.setInput('values', values);
    committed = [];
    drafts = [];
    fixture.componentInstance.commit.subscribe((next) => committed.push(next));
    fixture.componentInstance.draft.subscribe((next) => drafts.push(next));
    host = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
  };
  const headings = () => [...host.querySelectorAll('.heading')].map((heading) => heading.textContent.trim());
  const labels = () => [...host.querySelectorAll('app-field .name')].map((name) => name.textContent.trim());

  beforeEach(() => {
    fakeBackend(() => undefined);
  });

  it('lists every group under its heading with all of its settings, and nothing that folds', async () => {
    await show(GROUPS, {});
    expect(headings()).toEqual(['Pixel rejection', 'Region of interest', 'Measuring']);
    expect(labels()).toEqual(['Sigma low', 'Sigma high', 'Use ROI', 'Amount']);
    expect(host.querySelector('button')).toBeNull();
    // a group is called by its heading, and its note is under that
    const groups = [...host.querySelectorAll('section.group')];
    expect(groups.map((group) => group.getAttribute('aria-label'))).toEqual(headings());
    expect(groups.at(-1)?.querySelector('.note')?.textContent).toBe('Changing these measures again.');
  });

  it('gives a change to a setting with the id of the setting, and a slider’s drag as a draft', async () => {
    await show(GROUPS, { sigmaLow: 4, amount: 0.5 });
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
  });

  it('shows a group with no title as it is, with no heading', async () => {
    await show([{ title: '', fields: [{ id: 'sigmaLow', field: number('Sigma low') }] }, ...GROUPS.slice(1)], {});
    expect(labels()).toEqual(['Sigma low', 'Use ROI', 'Amount']);
    expect(headings()).toEqual(['Region of interest', 'Measuring']);
  });

  it('marks a setting that is not at its default on its row', async () => {
    await show(GROUPS, { sigmaLow: 4, sigmaHigh: 2.5, useROI: true, amount: 0.5 });
    const changed = [...host.querySelectorAll('app-field[data-changed] .name')].map((name) => name.textContent.trim());
    expect(changed).toEqual(['Sigma high', 'Use ROI']);
  });
});
