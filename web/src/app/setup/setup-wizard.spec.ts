import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { ClaudeCheck, DirectoryListing, FilterScan, SirilCheck } from '@fasterism/shared/api';
import { defaultSettings, type Settings } from '@fasterism/shared/settings';
import { fakeBackend, type FakeRequest } from '../files/fake-backend';
import { SetupState, setupDone, setupNeeded } from './setup-state';
import { SetupWizard } from './setup-wizard';

const SIRIL = '/Applications/Siril.app/Contents/MacOS/siril-cli';

/** What a check finds where everything the app needs is there, and of what it can do without only RC Astro's tools. */
const WORKING: SirilCheck = {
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

const LISTINGS: Record<string, DirectoryListing> = {
  '/api/directories': { path: '/home/me', parent: '/home', directories: [{ name: 'astro', path: '/home/me/astro' }], files: [] },
  '/api/directories?path=%2Fhome%2Fme%2Fastro': { path: '/home/me/astro', parent: '/home/me', directories: [], files: [] },
};

describe('the setup wizard', () => {
  let fixture: ComponentFixture<SetupWizard>;
  let page: HTMLElement;
  let saved: Settings;
  let requests: FakeRequest[];
  let sirilCheck: SirilCheck;
  let scan: FilterScan;
  let claude: ClaudeCheck;
  let navigations: string[];

  const settle = async () => {
    for (let count = 0; count < 4; count++) {
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    }
  };
  const button = (label: string) => {
    const found = [...document.querySelectorAll('button')].find((one) => one.textContent?.trim().startsWith(label));
    if (!found) throw new Error(`no button labelled ${label}`);
    return found;
  };
  const click = async (label: string) => {
    button(label).click();
    await settle();
  };
  const heading = () => page.querySelector('h3')?.textContent?.trim();
  /** As when the page is loaded afresh: the settings read again, and with them whether Siril is there. */
  const restart = () => TestBed.inject(SetupState).forget();

  beforeEach(async () => {
    saved = defaultSettings();
    sirilCheck = WORKING;
    navigations = [];
    scan = {
      files: 40,
      read: 40,
      filters: [
        { name: 'Ha', frames: 20, folder: 'M31' },
        { name: 'OIII', frames: 12, folder: 'M31' },
        { name: 'Lum', frames: 8, folder: 'M33' },
      ],
      colourFrames: 0,
      unfilteredFrames: 0,
    };
    claude = {
      ok: false,
      checks: [
        { label: 'For this computer only', ok: true, detail: 'fine' },
        { label: 'Terminal support (node-pty)', ok: true, detail: 'fine' },
        { label: 'Claude Code installed', ok: false, detail: 'Claude Code was not found.' },
      ],
    };
    requests = fakeBackend(({ method, path, url, body }) => {
      if (path === '/api/settings') {
        if (method === 'PUT') saved = body as Settings;
        return { body: saved };
      }
      if (path === '/api/siril/executable') {
        const asked = new URLSearchParams(url.split('?')[1] ?? '').get('path');
        return { body: { executable: asked ?? SIRIL, exists: asked !== '/nowhere' } };
      }
      if (path === '/api/siril/check') return { body: sirilCheck };
      if (path === '/api/setup/filters') return { body: scan };
      if (path === '/api/claude/check') return { body: claude };
      const listing = LISTINGS[url];
      return listing ? { body: listing } : undefined;
    });
    await TestBed.configureTestingModule({ imports: [SetupWizard], providers: [provideRouter([])] }).compileComponents();
    TestBed.inject(Router).navigateByUrl = (target) => {
      navigations.push(String(target));
      return Promise.resolve(true);
    };
    fixture = TestBed.createComponent(SetupWizard);
    page = fixture.nativeElement as HTMLElement;
    await settle();
  });

  it('walks from a new installation through every step, saving each as it is done', async () => {
    // Siril: nothing can go on until everything the app needs of it has been found
    expect(heading()).toBe('Find Siril');
    expect(page.querySelector('.found')?.textContent).toContain(`Found ${SIRIL}`);
    expect(button('Next').disabled).toBe(true);
    sirilCheck = {
      ...WORKING,
      ok: false,
      checks: WORKING.checks.map((check) =>
        check.label === "The app's Python environment"
          ? { ...check, ok: false, detail: 'No Python 3.10 or newer was found on this computer.' }
          : check,
      ),
    };
    await click('Check Siril');
    expect(page.querySelector('.problem')?.textContent).toContain('Fasterism cannot work yet: one thing it needs is not there.');
    expect(page.querySelector('app-siril-findings li.failed')?.textContent).toContain('No Python 3.10 or newer was found');
    expect(button('Next').disabled).toBe(true);
    expect(requests.filter((request) => request.method === 'PUT').length).toBe(0);
    sirilCheck = WORKING;
    await click('Check again');
    expect(requests.filter((request) => request.path === '/api/siril/check').map((request) => request.body)).toEqual([
      { path: null },
      { path: null },
    ]);
    expect(page.querySelector('.ok')?.textContent).toContain('Siril 1.4.4 works.');
    // each thing found, and what it can do without marked so, with how to get it
    const findings = [...page.querySelectorAll('app-siril-findings li')];
    expect(findings.length).toBe(5);
    const starnet = findings.find((li) => li.textContent?.includes('StarNet'));
    expect(starnet?.querySelector('[data-icon]')?.getAttribute('data-icon')).toBe('warning');
    expect(starnet?.textContent).toContain('recommended');
    // StarNet missing gets a note of its own, firmly worded, with where to get it; it does not stand in the way
    const note = page.querySelector('.recommend');
    expect(note?.textContent).toContain('StarNet is strongly recommended');
    expect(note?.textContent).toContain('Start from your frames');
    expect(note?.querySelector('a')?.getAttribute('href')).toBe('https://www.starnetastro.com/cli-tools/starnet/');
    expect(button('Next').disabled).toBe(false);
    // (only StarNet is missing, so there is no note about what is merely optional)
    expect(page.querySelector('.how')).toBeNull();
    expect(saved.siril).toEqual({ path: null, parallel: 1 });
    expect(page.querySelector('.steps li')?.classList.contains('done')).toBe(true);
    await click('Next');

    // home folder
    expect(heading()).toBe('Choose your home folder');
    expect(button('Next').disabled).toBe(true);
    await click('Choose folder');
    await click('astro');
    await click('Choose this folder');
    expect(saved.homeDirectory).toBe('/home/me/astro');
    await click('Next');

    // filters: the names found in the frames, of the kinds they most likely are
    expect(heading()).toBe('Your filters');
    expect(page.querySelector('.found-names')?.textContent).toContain('Found in your frames:');
    const names = [...page.querySelectorAll<HTMLInputElement>('.filters input[type="text"]')].map((box) => box.value);
    expect(names).toEqual(['Ha', 'OIII', 'Lum']);
    const kinds = [...page.querySelectorAll<HTMLSelectElement>('.filters select')].map((select) => select.value);
    expect(kinds).toEqual(['Ha', 'OIII', 'L']);
    // a narrowband filter's bandwidth is asked; a broadband one's is not
    const widths = page.querySelectorAll<HTMLInputElement>('.filters input[type="number"]');
    expect(widths.length).toBe(2);
    const first = widths[0];
    if (!first) throw new Error('no bandwidth');
    first.value = '7';
    first.dispatchEvent(new Event('change'));
    await settle();
    await click('Next');
    expect(saved.setup.filtersChosen).toBe(true);
    expect(saved.filters).toEqual([
      { name: 'Ha', wavelength: 656.3, bandwidth: 7, narrowband: true, spccName: '' },
      { name: 'OIII', wavelength: 500.7, bandwidth: 3, narrowband: true, spccName: '' },
      { name: 'Lum', wavelength: 550, bandwidth: 300, narrowband: false, spccName: '' },
    ]);

    // Claude: a check that fails says what to do; declining is a choice too
    expect(heading()).toContain('Claude');
    await click('Check and turn on');
    expect(page.querySelector('.problem')?.textContent).toContain('Install Claude Code from claude.com/claude-code');
    expect(saved.setup.claudeChosen).toBe(false);
    await click('Not now');
    expect(saved.setup.claudeChosen).toBe(true);
    expect(saved.claude.enabled).toBe(false);

    expect(heading()).toBe("You're set up");
    await click('Open the library');
    expect(navigations).toEqual(['/']);
  });

  it('turns Claude on when everything it needs is there', async () => {
    saved = { ...defaultSettings(), homeDirectory: '/home/me/astro', filters: [], setup: { filtersChosen: true, claudeChosen: false } };
    restart();
    fixture = TestBed.createComponent(SetupWizard);
    page = fixture.nativeElement as HTMLElement;
    await settle();
    // it starts at the first step not done
    expect(heading()).toContain('Claude');
    claude = { ok: true, checks: claude.checks.map((check) => ({ ...check, ok: true })) };
    await click('Check and turn on');
    expect(saved.claude.enabled).toBe(true);
    expect(saved.setup.claudeChosen).toBe(true);
    expect(heading()).toBe("You're set up");
  });

  it('takes "no filters yet" for an answer, and suggests it for a colour camera', async () => {
    saved = { ...defaultSettings(), homeDirectory: '/home/me/astro' };
    scan = { files: 30, read: 30, filters: [], colourFrames: 30, unfilteredFrames: 0 };
    restart();
    fixture = TestBed.createComponent(SetupWizard);
    page = fixture.nativeElement as HTMLElement;
    await settle();
    expect(heading()).toBe('Your filters');
    expect(page.querySelector('.found-names')?.textContent).toContain("They look like a colour camera's.");
    const radios = page.querySelectorAll<HTMLInputElement>('.choice input');
    expect(radios[1]?.checked).toBe(true);
    expect(page.querySelector('.filters')).toBeNull();
    await click('Next');
    expect(saved.filters).toEqual([]);
    expect(saved.setup.filtersChosen).toBe(true);
    expect(requests.filter((request) => request.method === 'PUT').length).toBe(1);
  });
});

describe('the setup wizard, of a Siril that is somewhere else', () => {
  it('checks the Siril the box names, saves where it is once it works, and wants another checked again', async () => {
    let saved = defaultSettings();
    const requests = fakeBackend(({ method, path, url, body }) => {
      if (path === '/api/settings') {
        if (method === 'PUT') saved = body as Settings;
        return { body: saved };
      }
      if (path === '/api/siril/executable') {
        const asked = new URLSearchParams(url.split('?')[1] ?? '').get('path');
        return { body: { executable: asked ?? SIRIL, exists: asked !== null } };
      }
      if (path === '/api/siril/check') return { body: WORKING };
      return undefined;
    });
    await TestBed.configureTestingModule({ imports: [SetupWizard], providers: [provideRouter([])] }).compileComponents();
    const fixture = TestBed.createComponent(SetupWizard);
    const page = fixture.nativeElement as HTMLElement;
    const settle = async () => {
      for (let count = 0; count < 4; count++) {
        await new Promise((resolve) => setTimeout(resolve));
        fixture.detectChanges();
      }
    };
    const button = (label: string) => [...page.querySelectorAll('button')].find((one) => one.textContent?.trim().startsWith(label));
    const type = async (value: string) => {
      const box = page.querySelector<HTMLInputElement>('#setup-siril');
      if (!box) throw new Error('no box for where Siril is');
      box.value = value;
      box.dispatchEvent(new Event('change'));
      await settle();
    };
    await settle();
    // not where its installer puts it: said, with where to get it
    expect(page.querySelector('.problem')?.textContent).toContain(`No Siril at ${SIRIL}.`);
    expect(page.querySelector('.problem a')?.getAttribute('href')).toBe('https://siril.org/download/');

    await type('/opt/siril');
    expect(page.querySelector('.found')?.textContent).toContain('Found /opt/siril');
    button('Check Siril')?.click();
    await settle();
    expect(requests.find((request) => request.path === '/api/siril/check')?.body).toEqual({ path: '/opt/siril' });
    expect(saved.siril.path).toBe('/opt/siril');
    expect(button('Next')?.disabled).toBe(false);

    // another Siril has not been checked: what was found of the first is no longer said
    await type('/opt/other');
    expect(page.querySelector('app-siril-findings')).toBeNull();
    expect(button('Next')?.disabled).toBe(true);
  });
});

describe('the guards of setup', () => {
  let settings: Settings;
  let sirilThere: boolean;

  const guard = (fn: typeof setupDone) =>
    TestBed.runInInjectionContext(() => fn(TestBed.inject(Router).routerState.snapshot.root, TestBed.inject(Router).routerState.snapshot));
  const outcome = async (fn: typeof setupDone) => {
    const result = await guard(fn);
    return result === true ? true : String(result);
  };

  beforeEach(() => {
    settings = defaultSettings();
    sirilThere = true;
    fakeBackend(({ path, query }) => {
      if (path === '/api/settings') return { body: settings };
      if (path === '/api/siril/executable') return { body: { executable: query.get('path') ?? SIRIL, exists: sirilThere } };
      return undefined;
    });
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
  });

  it('sends every page to the wizard until there is nothing left to set up', async () => {
    expect(await outcome(setupDone)).toBe('/setup');
    expect(await outcome(setupNeeded)).toBe(true);
  });

  it('and the wizard to the start page once there is not', async () => {
    settings = { ...defaultSettings(), homeDirectory: '/astro', setup: { filtersChosen: true, claudeChosen: true } };
    expect(await outcome(setupDone)).toBe(true);
    expect(await outcome(setupNeeded)).toBe('/');
  });

  it('and back to the wizard when the Siril the settings name is no longer there', async () => {
    settings = {
      ...defaultSettings(),
      homeDirectory: '/astro',
      siril: { path: '/gone/siril-cli', parallel: 1 },
      setup: { filtersChosen: true, claudeChosen: true },
    };
    sirilThere = false;
    expect(await outcome(setupDone)).toBe('/setup');
    expect(TestBed.inject(SetupState).missing()).toEqual(['siril']);
  });
});
