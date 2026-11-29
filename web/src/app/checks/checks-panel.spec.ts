import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { CheckFinding, CheckFix } from '@fasterism/shared/execution/checks';
import { ChecksPanel } from './checks-panel';
import { ImageChecks } from './image-checks';

describe('the checks panel', () => {
  const fix: CheckFix = {
    kind: 'settings',
    label: 'Find stretch settings',
    changes: [],
    expect: 'Target background 0.1, intensity 6: sky 0.07.',
  };
  const findings: CheckFinding[] = [
    { phase: 'run', level: 'pass', title: 'Everything generated', detail: 'All 30 steps were generated as they are now.' },
    { phase: 'stretch', level: 'note', title: 'Contrast: sky bright', detail: 'Sky 0.16 (aimed at 0.06–0.12).', step: 'node_14', fix },
    {
      phase: 'masters',
      level: 'problem',
      title: 'Hα linear: an uneven background',
      detail: 'It spans 1.6 times its noise.',
      step: 'node_8',
      gauges: [
        {
          label: 'Background spread',
          value: 1.6,
          shown: '1.60 × noise',
          from: 0,
          bands: [
            { to: 0.5, level: 'pass' },
            { to: 1, level: 'note' },
            { to: 2, level: 'problem' },
          ],
        },
      ],
    },
  ];
  let applied: CheckFix[];
  let shown: CheckFinding[];

  beforeEach(async () => {
    applied = [];
    shown = [];
    const stub = {
      open: signal(true),
      running: signal(false),
      findings: signal<readonly CheckFinding[] | undefined>(findings),
      error: signal<string | undefined>(undefined),
      fixError: signal<string | undefined>(undefined),
      run: () => Promise.resolve(),
      show: (finding: CheckFinding) => shown.push(finding),
      apply: (made: CheckFix) => applied.push(made),
    };
    await TestBed.configureTestingModule({
      imports: [ChecksPanel],
      providers: [{ provide: ImageChecks, useValue: stub }],
    }).compileComponents();
  });

  it('lists the findings by phase, in the order of the phases, with their numbers, the step and the fix', () => {
    const fixture = TestBed.createComponent(ChecksPanel);
    fixture.detectChanges();
    const page = fixture.nativeElement as HTMLElement;
    expect([...page.querySelectorAll('h3')].map((heading) => heading.textContent?.trim())).toEqual([
      'The run',
      "Each master's background",
      'The stretch',
    ]);
    expect(page.querySelector('.banner')?.textContent).toContain('1 problem, 1 note.');
    // a number against its bands: green, yellow, red, the pointer in the red, and the bands in words when pointed at
    const gauge = page.querySelector('article.problem .gauge');
    expect([...(gauge?.querySelectorAll('.band') ?? [])].map((band) => band.className)).toEqual(['band pass', 'band note', 'band problem']);
    expect(parseFloat((gauge?.querySelector('.pointer') as HTMLElement | null)?.style.left ?? '')).toBeCloseTo(86.667, 2);
    expect(gauge?.querySelector('.value')?.textContent?.trim()).toBe('1.60 × noise');
    expect(gauge?.getAttribute('title')).toBe('up to 0.5: fine; to 1: a note; beyond: a problem');
    const stretch = page.querySelector('article.note');
    expect(stretch?.querySelector('.expect')?.textContent).toContain('Target background 0.1');
    const buttons = [...(stretch?.querySelectorAll('button') ?? [])];
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(['Show', 'Find stretch settings']);
    buttons[1]?.click();
    buttons[0]?.click();
    expect(applied).toEqual([fix]);
    expect(shown.map((finding) => finding.step)).toEqual(['node_14']);
  });
});
