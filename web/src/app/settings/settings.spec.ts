import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { ClaudeCheck, DirectoryListing, SirilCheck } from '@fasterism/shared/api';
import { defaultSettings } from '@fasterism/shared/settings';
import { ClaudePanel } from '../claude/claude-panel';
import { SettingsPage } from './settings';

const listings: Record<string, DirectoryListing> = {
  '/api/directories': {
    path: '/home/me',
    parent: '/home',
    directories: [{ name: 'astro', path: '/home/me/astro' }],
    files: [],
  },
  '/api/directories?path=%2Fhome%2Fme%2Fastro': {
    path: '/home/me/astro',
    parent: '/home/me',
    directories: [],
    files: [],
  },
};

const SIRIL = '/Applications/Siril.app/Contents/MacOS/siril-cli';

describe('SettingsPage', () => {
  let fixture: ComponentFixture<SettingsPage>;
  let page: HTMLElement;
  let saved: unknown[];
  let navigations: string[];
  let sirilChecks: { method: string | undefined; body: unknown }[];
  let sirilCheck: SirilCheck;
  let sirilCheckFails: boolean;
  let claudeChecks: number;
  let claudeCheck: ClaudeCheck;
  let cleanups: string[];
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };
  const click = async (label: string) => {
    // the whole document: a modal is drawn outside the page
    const button = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(label));
    if (!button) throw new Error(`no button labelled ${label}`);
    button.click();
    await settle();
  };
  const homeDirectory = () => page.querySelector<HTMLInputElement>('#home-directory')?.value;

  beforeEach(async () => {
    saved = [];
    navigations = [];
    sirilChecks = [];
    sirilCheckFails = false;
    sirilCheck = {
      ok: true,
      executable: SIRIL,
      version: '1.4.4',
      checks: [
        { label: 'Siril', ok: true, optional: false, detail: 'Siril 1.4.4' },
        { label: 'Scripts', ok: true, optional: false, detail: 'A script of commands ran to its end' },
        { label: "The app's Python environment", ok: true, optional: false, detail: '/home/me/.config/fasterism/python/bin/python' },
        {
          label: 'StarNet',
          ok: false,
          optional: true,
          recommended: true,
          detail: 'Not set up: star removal and Separate stars need StarNet',
          link: { label: "StarNet's command line program (free)", url: 'https://www.starnetastro.com/cli-tools/starnet/' },
        },
        { label: "RC Astro's tools", ok: true, optional: true, detail: 'BlurXTerminator: licensed' },
      ],
    };
    claudeChecks = 0;
    claudeCheck = {
      ok: false,
      checks: [
        { label: 'For this computer only', ok: true, detail: 'The app answers only to this computer, as the panel needs.' },
        { label: 'Terminal support (node-pty)', ok: true, detail: 'A terminal opened and ran a program.' },
        { label: 'Claude Code installed', ok: false, detail: 'Claude Code was not found.' },
      ],
    };
    cleanups = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/settings') {
        if (init?.method !== 'PUT') return Response.json(defaultSettings());
        const body: unknown = JSON.parse(String(init.body));
        saved.push(body);
        return Response.json(body);
      }
      if (url === '/api/siril/check') {
        sirilChecks.push({ method: init?.method, body: JSON.parse(String(init?.body)) });
        return sirilCheckFails ? Response.json({ error: 'a check is already running' }, { status: 409 }) : Response.json(sirilCheck);
      }
      if (url.startsWith('/api/siril/executable')) {
        const path = new URL(url, 'http://x').searchParams.get('path');
        if (path === null) return Response.json({ executable: SIRIL, exists: true });
        return Response.json({
          executable: path.endsWith('.app') ? `${path}/Contents/MacOS/siril-cli` : path,
          exists: path.startsWith('/Apps'),
        });
      }
      if (url === '/api/claude/check') {
        claudeChecks++;
        return Response.json(claudeCheck);
      }
      if (url === '/api/cache')
        return Response.json({
          entries: 12,
          bytes: 34.5e9,
          withoutFiles: 0,
          uncompressedFiles: 3,
          uncompressedBytes: 313e6,
          freeBytes: 1.2e12,
          diskBytes: 2e12,
        });
      if (url === '/api/cache/clear' || url === '/api/cache/apply-limits') {
        cleanups.push(url);
        return url.endsWith('clear')
          ? Response.json({ removed: 12, emptied: 0, freedBytes: 34.5e9, entries: 0, bytes: 0 })
          : Response.json({ removed: 1, emptied: 2, freedBytes: 4.5e9, entries: 11, bytes: 30e9 });
      }
      const listing = listings[url];
      return listing ? Response.json(listing) : Response.json({ error: 'no such folder' }, { status: 404 });
    }) as typeof fetch;
    await TestBed.configureTestingModule({
      imports: [SettingsPage],
      providers: [provideRouter([]), provideLocationMocks()],
    }).compileComponents();
    const router = TestBed.inject(Router);
    router.navigateByUrl = (url) => {
      navigations.push(String(url));
      return Promise.resolve(true);
    };
    fixture = TestBed.createComponent(SettingsPage);
    page = fixture.nativeElement as HTMLElement;
    await settle();
  });

  it('browses from the system home directory, then saves the chosen folder and goes home', async () => {
    expect(homeDirectory()).toBe('');
    await click('Browse');
    expect(document.querySelector<HTMLInputElement>('input.path')?.value).toBe('/home/me');
    await click('astro');
    expect(document.querySelector<HTMLInputElement>('input.path')?.value).toBe('/home/me/astro');
    await click('Choose this folder');
    expect(page.querySelector('app-directory-browser')).toBeNull();
    expect(homeDirectory()).toBe('/home/me/astro');
    expect(saved).toEqual([]);
    await click('Save');
    expect(saved).toEqual([{ ...defaultSettings(), homeDirectory: '/home/me/astro' }]);
    expect(navigations).toEqual(['/']);
  });

  it('saves what a new Write-up step is to start with', async () => {
    await click('Write-up');
    const telescope = page.querySelector<HTMLInputElement>('#writeup-telescope');
    if (!telescope) throw new Error('no telescope default');
    expect(telescope.value).toBe('');
    telescope.value = 'RedCat 51';
    telescope.dispatchEvent(new Event('input'));
    await settle();
    await click('Save');
    expect(saved).toEqual([{ ...defaultSettings(), writeup: { telescope: 'RedCat 51', mount: '', notes: '' } }]);
  });

  it('lists the filters, and saves one changed, one added and one removed', async () => {
    await click('Filters');
    const rows = () => [...page.querySelectorAll<HTMLTableRowElement>('.filters tbody tr')];
    const box = (row: number, label: string) => {
      const control = rows()[row]?.querySelector<HTMLInputElement>(`[aria-label="${label}"]`);
      if (!control) throw new Error(`no ${label} in row ${row}`);
      return control;
    };
    const type = async (row: number, label: string, value: string, event: string) => {
      const control = box(row, label);
      control.value = value;
      control.dispatchEvent(new Event(event));
      await settle();
    };
    const names = () => rows().map((_, row) => box(row, 'Name in the FILTER header').value);
    expect(names()).toEqual(['L', 'R', 'G', 'B', 'S', 'H', 'O']);
    expect(box(4, 'Narrowband').checked).toBe(true);
    expect(box(5, "Name in Siril's filter database").value).toBe('');

    // a 7 nm Hα filter in place of the 3 nm one; a bandwidth that is no number is not taken
    await type(5, 'Bandwidth (nm)', '7', 'change');
    await type(5, 'Bandwidth (nm)', '', 'change');
    expect(box(5, 'Bandwidth (nm)').value).toBe('7');
    rows()[4]?.querySelector<HTMLButtonElement>('[aria-label="Remove filter S"]')?.click();
    await settle();
    await click('Add filter');
    expect(names()).toEqual(['L', 'R', 'G', 'B', 'H', 'O', '']);
    const save = [...page.querySelectorAll('button')].find((button) => button.textContent?.includes('Save'));
    expect(save?.disabled).toBe(true);
    expect(page.querySelector('.error')?.textContent).toContain('Every filter needs the name');
    await type(6, 'Name in the FILTER header', 'H', 'input');
    expect(page.querySelector('.error')?.textContent).toContain('Two filters are called “H”');
    await type(6, 'Name in the FILTER header', 'Ha7', 'input');
    box(6, 'Narrowband').click();
    await settle();
    await type(6, 'Wavelength (nm)', '656.3', 'change');
    expect(page.querySelector('.error')).toBeNull();
    await click('Save');
    const filters = defaultSettings().filters.filter((filter) => filter.name !== 'S');
    expect(saved).toEqual([
      {
        ...defaultSettings(),
        filters: [
          ...filters.map((filter) => (filter.name === 'H' ? { ...filter, bandwidth: 7 } : filter)),
          { name: 'Ha7', wavelength: 656.3, bandwidth: 100, narrowband: true, spccName: '' },
        ],
      },
    ]);
  });

  it('takes what Siril calls a filter and the sensor, and whether the sensor is a colour one, and saves them', async () => {
    await click('Filters');
    const type = async (selector: string, value: string) => {
      const box = page.querySelector<HTMLInputElement>(selector);
      if (!box) throw new Error(`no ${selector}`);
      box.value = value;
      box.dispatchEvent(new Event('input'));
      await settle();
    };
    const rowOfR = `.filters tbody tr:nth-child(2) [aria-label="Name in Siril's filter database"]`;
    await type(rowOfR, 'Astronomik Deep-Sky R');
    await type('#sensor-name', 'Sony IMX571');
    const colour = page.querySelector<HTMLInputElement>('.sensor input[type="checkbox"]');
    if (!colour) throw new Error('no colour sensor switch');
    expect(colour.checked).toBe(false);
    colour.click();
    await settle();
    // what was typed stays in its box as the list is drawn again
    expect(page.querySelector<HTMLInputElement>(rowOfR)?.value).toBe('Astronomik Deep-Sky R');
    await click('Save');
    const settings = defaultSettings();
    expect(saved).toEqual([
      {
        ...settings,
        filters: settings.filters.map((filter) => (filter.name === 'R' ? { ...filter, spccName: 'Astronomik Deep-Sky R' } : filter)),
        sensor: { spccName: 'Sony IMX571', colour: true },
      },
    ]);
  });

  it('cancel goes home without saving', async () => {
    await click('Browse');
    await click('Choose this folder');
    await click('Cancel');
    expect(saved).toEqual([]);
    expect(navigations).toEqual(['/']);
  });

  it('checks the Siril there is on request, and says of each thing whether it is there', async () => {
    await click('Siril');
    // with nothing set, the place Siril's installer uses
    expect(page.querySelector<HTMLInputElement>('#siril-path')?.placeholder).toBe(SIRIL);
    expect(page.querySelector('.found')?.textContent).toContain(`Runs ${SIRIL}`);
    expect(page.querySelector('.summary')?.textContent).toContain('Not checked yet');

    await click('Check');
    expect(sirilChecks).toEqual([{ method: 'POST', body: { path: null } }]);
    expect(page.querySelector('.summary')?.textContent).toContain('Everything Fasterism needs is there.');
    expect(page.querySelector('.summary')?.textContent).not.toContain('Save the settings');
    const findings = [...page.querySelectorAll('app-siril-findings li')];
    expect(findings.map((finding) => finding.querySelector('[data-icon]')?.getAttribute('data-icon'))).toEqual([
      'check_circle',
      'check_circle',
      'check_circle',
      'warning',
      'check_circle',
    ]);
    expect(findings[0]?.textContent).toContain('Siril 1.4.4');
    // what it can do without but counts on is marked recommended, a warning and no failure, with where to get it
    expect(findings[3]?.textContent).toContain('recommended');
    expect(findings[3]?.textContent).toContain('Not set up: star removal and Separate stars need StarNet');
    expect(findings[3]?.classList.contains('failed')).toBe(false);
    expect(findings[3]?.classList.contains('wanted')).toBe(true);
    const link = findings[3]?.querySelector('a');
    expect(link?.getAttribute('href')).toBe('https://www.starnetastro.com/cli-tools/starnet/');
    expect(link?.getAttribute('target')).toBe('_blank');
    // and what it can simply do without is marked optional
    expect(findings[4]?.textContent).toContain('optional');
    expect(saved).toEqual([]);
    expect(navigations).toEqual([]);

    // something it needs is not there
    sirilCheck = {
      ...sirilCheck,
      ok: false,
      checks: sirilCheck.checks.map((check) =>
        check.label === 'Scripts' ? { ...check, ok: false, detail: 'A script of commands did not run: Siril said nothing' } : check,
      ),
    };
    await click('Check again');
    expect(page.querySelector('.summary')?.textContent).toContain('Fasterism cannot work yet.');
    const failed = page.querySelectorAll('app-siril-findings li.failed');
    expect(failed.length).toBe(1);
    expect(failed[0]?.querySelector('[data-icon]')?.getAttribute('data-icon')).toBe('error');
    expect(failed[0]?.textContent).toContain('A script of commands did not run');

    // the check itself could not be made
    sirilCheckFails = true;
    await click('Check');
    expect(page.querySelector('app-siril-findings')).toBeNull();
    expect(page.querySelector('.error')?.textContent).toBe('a check is already running');
  });

  it('checks the Siril chosen on the page, says where there is none, and saves it', async () => {
    await click('Siril');
    const box = page.querySelector<HTMLInputElement>('#siril-path');
    if (!box) throw new Error('no Siril box');
    box.value = '/nowhere/siril-cli';
    box.dispatchEvent(new Event('change'));
    await settle();
    expect(page.querySelector('.error')?.textContent).toContain('There is no Siril at /nowhere/siril-cli.');

    // a folder stands for the program inside it
    box.value = '/Apps/Siril.app';
    box.dispatchEvent(new Event('change'));
    await settle();
    expect(page.querySelector('.found')?.textContent).toContain('Runs /Apps/Siril.app/Contents/MacOS/siril-cli');
    await click('Check');
    expect(sirilChecks).toEqual([{ method: 'POST', body: { path: '/Apps/Siril.app' } }]);
    expect(page.querySelector('.summary')?.textContent).toContain('Save the settings to keep using this Siril.');

    // emptied: the default place again, and what was found of the other Siril is no longer said
    box.value = '  ';
    box.dispatchEvent(new Event('change'));
    await settle();
    expect(page.querySelector('app-siril-findings')).toBeNull();
    box.value = '/Apps/Siril.app';
    box.dispatchEvent(new Event('change'));
    await settle();
    await click('Save');
    expect(saved).toEqual([{ ...defaultSettings(), siril: { path: '/Apps/Siril.app', parallel: 1 } }]);
    expect(navigations).toEqual(['/']);
  });

  it('turns the Claude panel on and off, says what it needs, and checks that it is there', async () => {
    await click('Claude');
    expect(page.textContent).toContain('What it is for');
    expect(page.textContent).toContain('Claude Code installed');
    const toggle = page.querySelector<HTMLInputElement>('label.toggle input');
    if (!toggle) throw new Error('no toggle');
    expect(toggle.checked).toBe(false);

    await click('Check');
    expect(claudeChecks).toBe(1);
    expect(page.querySelector('.summary')?.textContent).toContain('The panel cannot work yet.');
    const failed = page.querySelectorAll('.checks li.failed');
    expect(failed.length).toBe(1);
    expect(failed[0]?.textContent).toContain('Claude Code was not found.');

    claudeCheck = { ok: true, checks: claudeCheck.checks.map((check) => ({ ...check, ok: true })) };
    await click('Check');
    expect(page.querySelector('.summary')?.textContent).toContain('Everything the panel needs is there.');
    expect(page.querySelectorAll('.checks li.failed').length).toBe(0);

    toggle.click();
    await settle();
    const panel = TestBed.inject(ClaudePanel);
    await click('Save');
    expect(saved).toEqual([{ ...defaultSettings(), claude: { enabled: true } }]);
    expect(panel.enabled()).toBe(true);
    expect(navigations).toEqual(['/']);
  });

  it('shows one tab at a time, and moves between them with the arrow keys', async () => {
    const selected = () => page.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim();
    expect(selected()).toBe('General');
    expect(page.querySelector('#home-directory')).not.toBeNull();
    expect(page.querySelector('#writeup-telescope')).toBeNull();
    page.querySelector('[role="tablist"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    await settle();
    expect(selected()).toBe('Write-up');
    expect(page.querySelector('#home-directory')).toBeNull();
    page.querySelector('[role="tablist"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    await settle();
    page.querySelector('[role="tablist"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    await settle();
    expect(selected()).toBe('Claude');
  });

  it('shows the same tab again after a reload', async () => {
    await click('Cache');
    const location = TestBed.inject(Location);
    expect(location.path()).toBe('/?tab=cache');
    fixture.destroy();
    fixture = TestBed.createComponent(SettingsPage);
    page = fixture.nativeElement as HTMLElement;
    await settle();
    expect(page.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim()).toBe('Cache');
    expect(page.querySelector('#cache-size')).not.toBeNull();
    // the address names no tab for the first one
    await click('General');
    expect(location.path()).toBe('/');
    expect(navigations).toEqual([]);
  });

  it('shows how big the cache is and how much of the disk is free, and saves new limits', async () => {
    await click('Cache');
    expect(page.querySelector('.summary')?.textContent).toContain('The cache holds what 12 steps gave: 34.5 GB.');
    expect(page.querySelector('.summary')?.textContent).toContain('1.20 TB free on the disk, of 2.00 TB.');
    const size = page.querySelector<HTMLInputElement>('#cache-size');
    if (!size) throw new Error('no size limit');
    expect(size.value).toBe('100');
    size.value = '50';
    size.dispatchEvent(new Event('change'));
    await settle();
    // the limits that are applied are the saved ones
    const apply = [...page.querySelectorAll('button')].find((button) => button.textContent?.includes('Apply limits now'));
    expect(apply?.disabled).toBe(true);
    await click('Save');
    expect(saved).toEqual([{ ...defaultSettings(), cache: { ...defaultSettings().cache, maxSizeGB: 50 } }]);
  });

  it('stores images compact unless original is chosen, and saves the choice', async () => {
    await click('Cache');
    // (what is not compressed yet is said while the setting is compact: it is being done in the background)
    expect(page.querySelector('.summary')?.textContent).toContain('3 images (313 MB) are not compressed yet');
    const choice = (value: string): HTMLInputElement => {
      const radio = page.querySelector<HTMLInputElement>(`input[name="image-files"][value="${value}"]`);
      if (!radio) throw new Error(`no choice ${value}`);
      return radio;
    };
    expect(page.querySelector('[role="radiogroup"]')?.getAttribute('aria-labelledby')).toBe('image-files-label');
    expect(choice('compact').checked).toBe(true);
    expect(choice('original').checked).toBe(false);
    choice('original').click();
    await settle();
    expect(choice('original').checked).toBe(true);
    expect(page.querySelector('.summary')?.textContent).not.toContain('not compressed yet');
    await click('Save');
    expect(saved).toEqual([{ ...defaultSettings(), cache: { ...defaultSettings().cache, imageFiles: 'original' } }]);
  });

  it('sets how many steps run at once, a whole number within what is allowed, and saves it', async () => {
    await click('Siril');
    const box = page.querySelector<HTMLInputElement>('#siril-parallel');
    if (!box) throw new Error('no steps at once');
    expect(box.value).toBe('1');
    for (const wrong of ['0', '9', '2.5', '']) {
      box.value = wrong;
      box.dispatchEvent(new Event('change'));
      await settle();
      expect(box.value).toBe('1');
    }
    box.value = '4';
    box.dispatchEvent(new Event('change'));
    await settle();
    await click('Save');
    expect(saved).toEqual([{ ...defaultSettings(), siril: { path: null, parallel: 4 } }]);
  });

  it('applies the limits now, and clears the cache once that is confirmed', async () => {
    await click('Cache');
    await click('Apply limits now');
    expect(cleanups).toEqual(['/api/cache/apply-limits']);
    expect(page.querySelector('.done')?.textContent).toContain('Let go of the files of 2 steps and removed what 1 step gave (4.5 GB).');

    await click('Clear cache');
    expect(page.querySelector('.confirm')?.textContent).toContain('Remove everything in the cache (34.5 GB)?');
    await click('Keep it');
    expect(page.querySelector('.confirm')).toBeNull();
    expect(cleanups).toEqual(['/api/cache/apply-limits']);
    await click('Clear cache');
    await click('Remove everything');
    expect(cleanups).toEqual(['/api/cache/apply-limits', '/api/cache/clear']);
    expect(page.querySelector('.done')?.textContent).toContain('Removed what 12 steps gave (34.5 GB).');
    expect(saved).toEqual([]);
  });
});
