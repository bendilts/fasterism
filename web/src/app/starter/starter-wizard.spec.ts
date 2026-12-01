import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { defaultFilters } from '@fasterism/shared/filters';
import type { FrameScan, StarterBuildRequest } from '@fasterism/shared/workflow/starter';
import { emptyWorkflow, type ReadonlyWorkflow } from '@fasterism/shared/workflow/workflow';
import { fakeBackend, type FakeRequest } from '../files/fake-backend';
import { StarterWizard } from './starter-wizard';

/** A night of SHO lights, with flats of all three in a folder beside them. */
function sho(more: Partial<FrameScan> = {}): FrameScan {
  return {
    folder: 'M42/night/lights',
    files: 90,
    read: 90,
    colourLights: 0,
    lights: [
      { filter: 'H', frames: 40, exposures: [{ seconds: 120, frames: 40 }], unmatchedDarks: [] },
      { filter: 'O', frames: 30, exposures: [{ seconds: 120, frames: 30 }], unmatchedDarks: [] },
      { filter: 'S', frames: 20, exposures: [{ seconds: 120, frames: 20 }], unmatchedDarks: [120] },
    ],
    flats: [{ folder: 'M42/night/flats', filters: ['H', 'O', 'S'], frames: 30, date: '2026-01-16', inside: false, angle: null }],
    library: { darks: 'calibration/darks', darkFrames: 30, biases: 'calibration/biases', biasFrames: 30 },
    pointing: { ra: 83.8, dec: 5 },
    date: '2026-01-16',
    angle: null,
    warnings: ['These lights are of 2 targets ("M42": 60, "M1": 30), 27° apart: they would be stacked together.'],
    tools: { starnet: true, rcAstro: false },
    ...more,
  };
}

describe('Start from your frames', () => {
  let fixture: ComponentFixture<StarterWizard>;
  let requests: FakeRequest[];
  let scan: FrameScan;
  let built: ReadonlyWorkflow[];
  let cancelled: number;

  const settle = async () => {
    for (let count = 0; count < 4; count++) {
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    }
  };
  // (the dialog moves itself to the end of the document)
  const dialog = () => document.querySelector('dialog') as HTMLElement;
  const button = (label: string) => {
    const found = [...dialog().querySelectorAll('button')].find((one) => one.textContent?.trim().startsWith(label));
    if (!found) throw new Error(`no button labelled ${label}`);
    return found;
  };
  const outline = () => [...dialog().querySelectorAll('.outline li')].map((item) => item.textContent?.trim());

  beforeEach(async () => {
    scan = sho();
    built = [];
    cancelled = 0;
    requests = fakeBackend(({ path, body }) => {
      if (path === '/api/starter/folders')
        return {
          body: {
            folders: [
              { folder: 'M42/night/lights', files: 90, written: '2026-01-16T06:00:00Z' },
              { folder: 'M31/old', files: 10, written: '2025-11-01T06:00:00Z' },
            ],
          },
        };
      if (path === '/api/starter/scan') return { body: scan };
      if (path === '/api/starter/build') return { body: { workflow: { ...emptyWorkflow(), title: 'built' }, asked: body } };
      return undefined;
    });
    await TestBed.configureTestingModule({ imports: [StarterWizard] }).compileComponents();
    fixture = TestBed.createComponent(StarterWizard);
    fixture.componentRef.setInput('filters', defaultFilters());
    fixture.componentInstance.built.subscribe((workflow) => built.push(workflow));
    fixture.componentInstance.cancelled.subscribe(() => cancelled++);
    await settle();
  });
  afterEach(() => fixture.destroy());

  it('reads the folder chosen, says what it found, and builds the plan of the choices', async () => {
    const folders = [...dialog().querySelectorAll('.folders .name')].map((name) => name.textContent?.trim());
    expect(folders).toEqual(['M42/night/lights', 'M31/old']);
    button('M42/night/lights').click();
    await settle();
    expect(requests.find((request) => request.path === '/api/starter/scan')?.query.get('folder')).toBe('M42/night/lights');
    // what the scan found: the warnings, the filters with their flats and what darks are missing
    expect(dialog().querySelector('.warning')?.textContent).toContain('2 targets');
    const rows = [...dialog().querySelectorAll('.filters tbody tr')].map((row) => row.querySelector('strong')?.textContent?.trim());
    expect(rows).toEqual(['Hα', 'OIII', 'SII']);
    expect(dialog().querySelector('.filters tbody tr:nth-child(3)')?.textContent).toContain('No darks of 120 s');
    expect(outline()[2]).toBe('Match OIII and SII to Hα, and combine them as SHO: SII red, Hα green, OIII blue.');
    expect(outline()[1]).toContain("Siril's Denoise and Deconvolution");
    // the palettes of three lines all use the three; another, and the plan follows
    const palettes = () => [...dialog().querySelectorAll<HTMLInputElement>('input[name="palette"]')];
    expect(palettes().map((one) => one.closest('label')?.querySelector('strong')?.textContent)).toEqual(['SHO', 'HSO', 'HOS']);
    palettes()[1]?.click();
    await settle();
    expect(outline()[2]).toBe('Match OIII and SII to Hα, and combine them as HSO: Hα red, SII green, OIII blue.');
    // SII left out: one palette, which is said and not asked, and how to have the three back
    const sii = dialog().querySelector<HTMLInputElement>('.filters tbody tr:nth-child(3) input[type="checkbox"]');
    sii?.click();
    await settle();
    expect(palettes()).toEqual([]);
    expect(dialog().querySelector('.made')?.textContent).toBe('HOO: Hα red, OIII green and blue.');
    expect(dialog().querySelector('.made + .hint')?.textContent).toBe('Tick SII above for SHO.');
    expect(outline()[2]).toBe('Match OIII to Hα, and combine them as HOO: Hα red, OIII green and blue.');
    // where nebulosity fills the frame the sky decides nothing, and is not asked
    const subject = () => [...dialog().querySelectorAll<HTMLInputElement>('input[name="subject"]')];
    subject()[1]?.click();
    await settle();
    expect(dialog().querySelector('input[name="sky"]')).toBeNull();
    subject()[0]?.click();
    await settle();
    // a dark sky round the subject: a plane
    const dark = [...dialog().querySelectorAll<HTMLInputElement>('input[name="sky"]')][1];
    dark?.click();
    await settle();
    expect(outline()[1]).toContain('Take a plane of gradient out of each');

    button('Build the workflow').click();
    await settle();
    const asked = requests.find((request) => request.path === '/api/starter/build')?.body as StarterBuildRequest;
    expect(asked.plan.palette).toEqual({ name: 'HOO', r: 'H', g: 'O', b: 'O' });
    expect(asked.plan.gradient).toBe('plane');
    expect(asked.plan.channels.map(({ filter, flats }) => [filter, flats])).toEqual([
      ['H', 'M42/night/flats'],
      ['O', 'M42/night/flats'],
    ]);
    expect(built.map((workflow) => workflow.title)).toEqual(['built']);
  });

  it('says why nothing can be built, and builds nothing', async () => {
    scan = sho({ colourLights: 90 });
    button('M42/night/lights').click();
    await settle();
    expect(dialog().querySelector('.problem')?.textContent).toContain("a colour camera's");
    expect(dialog().querySelector('.filters')).toBeNull();
    expect(button('Build the workflow').disabled).toBe(true);
    button('Back').click();
    await settle();
    button('Start with a blank canvas').click();
    expect(cancelled).toBe(1);
    expect(built).toEqual([]);
  });
});
