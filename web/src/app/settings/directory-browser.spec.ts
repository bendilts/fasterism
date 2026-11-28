import { TestBed } from '@angular/core/testing';
import type { DirectoryListing } from '@fasterism/shared/api';
import { DirectoryBrowser } from './directory-browser';

/** More files than the chooser shows at once. */
const manyFiles = Array.from({ length: 501 }, (_, i) => `light ${i + 1}.fit`);

describe('DirectoryBrowser', () => {
  let requests: string[];

  const show = async (unconfined: boolean) => {
    const fixture = TestBed.createComponent(DirectoryBrowser);
    fixture.componentRef.setInput('unconfined', unconfined);
    const page = document.body; // the modal is drawn outside the component
    const settle = async () => {
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    };
    await settle();
    return { page, settle };
  };

  beforeEach(() => {
    requests = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requests.push(url);
      const atRoot = !url.includes('path=');
      const listing: DirectoryListing = atRoot
        ? { path: '/astro', parent: null, directories: [{ name: 'lights', path: '/astro/lights' }], files: ['notes.txt'] }
        : { path: '/astro/lights', parent: '/astro', directories: [], files: manyFiles };
      return Response.json(listing);
    }) as typeof fetch;
  });

  it('stays inside the home directory of the settings unless told otherwise', async () => {
    const { page, settle } = await show(false);
    expect(requests).toEqual(['/api/directories?within=home']);
    expect(page.querySelector<HTMLButtonElement>('.up')?.disabled).toBe(true);

    page.querySelector<HTMLButtonElement>('.folders button')?.click();
    await settle();
    expect(requests[1]).toBe('/api/directories?within=home&path=%2Fastro%2Flights');
    expect(page.querySelector<HTMLButtonElement>('.up')?.disabled).toBe(false);
  });

  it('shows the files of a folder, which cannot be picked, and only so many of them', async () => {
    const { page, settle } = await show(false);
    const files = () => [...page.querySelectorAll('.folders .file')].map((li) => li.textContent?.trim());
    expect(files()).toEqual(['notes.txt']);
    expect(page.querySelector('.folders .file button')).toBeNull();
    expect(page.querySelector('.empty')).toBeNull();

    page.querySelector<HTMLButtonElement>('.folders button')?.click();
    await settle();
    expect(files().length).toBe(500);
    expect(page.querySelector('.more')?.textContent).toContain('1 more file');
    expect(page.querySelector('.empty')).toBeNull();
  });

  it('browses the whole file system when unconfined', async () => {
    await show(true);
    expect(requests).toEqual(['/api/directories']);
  });

  it('goes to a path typed or pasted into the box on top; one that cannot be shown is said so, and the folder stays', async () => {
    const { page, settle } = await show(true);
    const box = page.querySelector<HTMLInputElement>('input.path');
    if (!box) throw new Error('no path box');
    const type = async (path: string) => {
      box.value = path;
      box.dispatchEvent(new Event('input'));
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
      await settle();
    };
    expect(box.value).toBe('/astro');

    await type(' /astro/lights ');
    expect(requests[1]).toBe('/api/directories?path=%2Fastro%2Flights');
    expect(box.value).toBe('/astro/lights');

    const real = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requests.push(String(input));
      return Response.json({ error: 'There is no folder /nowhere' }, { status: 404 });
    }) as typeof fetch;
    await type('/nowhere');
    expect(page.querySelector('.error')?.textContent).toBe('There is no folder /nowhere');
    expect(box.value).toBe('/nowhere');
    expect(page.querySelector('.more')).not.toBeNull(); // still the folder with the many files
    globalThis.fetch = real;

    // nothing typed is nowhere to go
    await type('  ');
    expect(requests.length).toBe(3);
  });

  it('goes up to whatever the folder names as its parent, the empty path too, and nowhere from the top', async () => {
    const listings: Record<string, DirectoryListing> = {
      'C:\\Users': { path: 'C:\\Users', parent: 'C:\\', directories: [], files: [] },
      'C:\\': { path: 'C:\\', parent: '', directories: [{ name: 'Users', path: 'C:\\Users' }], files: [] },
      '': { path: '', parent: null, directories: [{ name: 'C:', path: 'C:\\' }], files: [] },
    };
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost');
      requests.push(url.pathname + url.search);
      return Response.json(listings[url.searchParams.get('path') ?? 'C:\\Users']);
    }) as typeof fetch;
    const { page, settle } = await show(true);
    const up = page.querySelector<HTMLButtonElement>('.up');
    const choose = [...page.querySelectorAll<HTMLButtonElement>('.actions button')].find((button) => button.classList.contains('primary'));
    if (!up || !choose) throw new Error('no buttons');
    up.click();
    await settle();
    expect(up.disabled).toBe(false);
    up.click();
    await settle();
    expect(requests).toEqual(['/api/directories', '/api/directories?path=C%3A%5C', '/api/directories?path=']);
    // above the drives there is nothing, and what lists them is no folder to choose
    expect(up.disabled).toBe(true);
    expect(choose.disabled).toBe(true);
    expect(page.querySelector<HTMLInputElement>('input.path')?.value).toBe('');
    expect(page.querySelector('.folders button')?.textContent?.trim()).toBe('C:');
  });
});
