import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { CHECK_PHASES, gaugePosition, PHASE_ABOUT, PHASE_TITLES, type CheckFinding, type Gauge } from '@fasterism/shared/execution/checks';
import { ImageChecks } from './image-checks';

const ICONS: Readonly<Record<CheckFinding['level'], string>> = { pass: 'check_circle', note: 'info', problem: 'error' };
const LEVEL_WORDS: Readonly<Record<CheckFinding['level'], string>> = { pass: 'fine', note: 'a note', problem: 'a problem' };

/** A number of a band's edge as the bands are said: in percent where the value is shown so. */
const edge = (value: number, percent: boolean): string =>
  percent ? `${Number((value * 100).toPrecision(2))} %` : String(Number(value.toPrecision(3)));

/**
 * The checks of the workflow (docs/checks.md): a side panel of what each phase's check found, from the run to the
 * final image, each finding with its numbers, the step it is about and, where there is one, a fix.
 */
@Component({
  selector: 'app-checks-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './checks-panel.scss',
  templateUrl: './checks-panel.html',
})
export class ChecksPanel {
  protected readonly checks = inject(ImageChecks);
  protected readonly icons = ICONS;
  /** The findings by phase, in the order of the phases, the phases with none left out. */
  protected readonly phases = computed(() => {
    const findings = this.checks.findings() ?? [];
    return CHECK_PHASES.map((phase) => ({
      phase,
      title: PHASE_TITLES[phase],
      about: PHASE_ABOUT[phase],
      findings: findings.filter((finding) => finding.phase === phase),
    })).filter(({ findings: of }) => of.length > 0);
  });
  protected readonly position = gaugePosition;

  /** The bands of a gauge in words, for pointing at its bar: "up to 0.5 fine, to 1 a note, beyond a problem". */
  protected bandsSaid(gauge: Gauge): string {
    const percent = gauge.shown.endsWith('%');
    const last = gauge.bands.length - 1;
    return gauge.bands
      .map((band, at) =>
        at === last
          ? `beyond: ${LEVEL_WORDS[band.level]}`
          : `${at === 0 ? 'up to' : 'to'} ${edge(band.to, percent)}: ${LEVEL_WORDS[band.level]}`,
      )
      .join('; ');
  }

  /** How many problems and notes there are, for the line on top. */
  protected readonly tally = computed(() => {
    const findings = this.checks.findings() ?? [];
    return {
      problems: findings.filter((one) => one.level === 'problem').length,
      notes: findings.filter((one) => one.level === 'note').length,
    };
  });
}
