import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { Library } from '@fasterism/shared/workflow/library';
import { fakeBackend, type FakeRequest } from './fake-backend';
import { WorkflowSelector } from './workflow-selector';

const NOW = Date.now();
const library = (): Library => ({
  directory: '/home/me/astro/Workflows',
  root: {
    name: '',
    path: '',
    folders: [
      {
        name: 'Nebulae',
        path: 'Nebulae',
        folders: [{ name: 'Old', path: 'Nebulae/Old', folders: [], workflows: [] }],
        workflows: [{ name: 'Wizard SHO', path: 'Nebulae/Wizard SHO', modified: NOW - 5 * 60_000 }],
      },
    ],
    workflows: [
      { name: 'M31', path: 'M31', modified: NOW - 3 * 3_600_000 },
      { name: 'Test', path: 'Test', modified: NOW - 10_000 },
    ],
  },
  trash: {
    name: 'Trash',
    path: 'Trash',
    folders: [],
    workflows: [{ name: 'M42', path: 'Trash/M42', modified: NOW - 60_000 }],
  },
});

describe('WorkflowSelector', () => {
  let fixture: ComponentFixture<WorkflowSelector>;
  let page: HTMLElement;
  let requests: FakeRequest[];
  let navigations: string[];
  let refuse: string | undefined;
  let pictures: Record<string, string>;

  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    await fixture.whenStable();
  };
  const all = (selector: string) => [...page.querySelectorAll<HTMLElement>(selector)];
  const text = (selector: string) => all(selector).map((element) => element.textContent?.replace(/\s+/g, ' ').trim());
  const row = (name: string): HTMLElement => {
    const found = all('.row, .tile').find((r) => r.querySelector('.label')?.textContent?.trim() === name);
    if (!found) throw new Error(`no row for ${name}`);
    return found;
  };
  const press = async (within: HTMLElement, label: string) => {
    const button = [...within.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
    if (!button) throw new Error(`no button ${label}`);
    button.click();
    await settle();
  };
  const type = async (value: string) => {
    const box = page.querySelector<HTMLInputElement>('.tree input');
    if (!box) throw new Error('no box to type in');
    box.value = value;
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await settle();
  };
  const posted = (path: string) => requests.filter((r) => r.method === 'POST' && r.path === path).map((r) => r.body);

  afterEach(() => localStorage.removeItem('fasterism.closed-folders'));

  beforeEach(async () => {
    localStorage.removeItem('fasterism.closed-folders');
    refuse = undefined;
    pictures = { M31: 'abc', 'Nebulae/Wizard SHO': 'def' };
    requests = fakeBackend(({ path }) => {
      if (!path.startsWith('/api/workflows')) return undefined;
      if (path === '/api/workflows/pictures') return { body: { pictures } };
      if (refuse !== undefined) return { status: 409, body: { error: refuse } };
      if (path === '/api/workflows/trash') return { body: { library: library(), path: 'Trash/M31' } };
      if (path === '/api/workflows/restore') return { body: { library: library(), path: 'M31' } };
      return { body: library() };
    });
    await TestBed.configureTestingModule({
      imports: [WorkflowSelector],
      providers: [provideRouter([]), provideLocationMocks()],
    }).compileComponents();
    const router = TestBed.inject(Router);
    navigations = [];
    router.navigate = ((commands: unknown[], extras?: { queryParams?: Record<string, string> }) => {
      navigations.push(`${String(commands[0])}?path=${extras?.queryParams?.['path'] ?? ''}`);
      return Promise.resolve(true);
    }) as typeof router.navigate;
    fixture = TestBed.createComponent(WorkflowSelector);
    page = fixture.nativeElement as HTMLElement;
    await settle();
  });

  it('shows the composites on a tab of their own, and a reload shows the same tab', async () => {
    const selected = () => page.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim();
    expect(selected()).toBe('Workflows');
    expect(page.querySelector('app-composite-library')).toBeNull();
    page.querySelector<HTMLButtonElement>('#tab-composites')?.click();
    await settle();
    expect(page.querySelector('app-composite-library')).not.toBeNull();
    expect(page.querySelector('.tree')).toBeNull();
    const location = TestBed.inject(Location);
    expect(location.path()).toBe('/?tab=composites');
    // (the page made again at that address, as a reload makes it)
    fixture.destroy();
    fixture = TestBed.createComponent(WorkflowSelector);
    page = fixture.nativeElement as HTMLElement;
    await settle();
    expect(selected()).toBe('Composites');
    page.querySelector<HTMLButtonElement>('#tab-workflows')?.click();
    await settle();
    expect(location.path()).toBe('/');
    expect(navigations).toEqual([]);
  });

  it('shows the tab of a new address that stays on the page, as the link of the logo makes', async () => {
    const selected = () => page.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim();
    page.querySelector<HTMLButtonElement>('#tab-composites')?.click();
    await settle();
    expect(selected()).toBe('Composites');
    await TestBed.inject(Router).navigateByUrl('/');
    await settle();
    expect(selected()).toBe('Workflows');
    expect(page.querySelector('app-composite-library')).toBeNull();
  });

  it('lists the workflows edited last, newest first, and the whole library as a tree, each a link to the editor', () => {
    expect(text('.card .name')).toEqual(['Test', 'Wizard SHO', 'M31']);
    expect(text('.card .when')).toEqual(['just now', '5 minutes ago', '3 hours ago']);
    expect(text('.card .folder')).toEqual(['', 'Nebulae', '']);
    expect(all('.card').map((card) => card.getAttribute('href'))).toEqual([
      '/workflow?path=Test',
      '/workflow?path=Nebulae%2FWizard%20SHO',
      '/workflow?path=M31',
    ]);
    // folders first, with what is in them under them
    expect(text('.tree .label')).toEqual(['Nebulae', 'Old', 'Wizard SHO', 'M31', 'Test', 'Trash']);
    expect(row('Wizard SHO').querySelector('a')?.getAttribute('href')).toBe('/workflow?path=Nebulae%2FWizard%20SHO');
    expect(page.querySelector('.where')?.textContent).toBe('/home/me/astro/Workflows');
  });

  it('shows the workflows of a folder as tiles, each with the picture that stands for it if it has one', async () => {
    const picture = (name: string) => row(name).querySelector('img')?.getAttribute('src');
    expect(row('M31').classList).toContain('tile');
    expect(picture('M31')).toBe('/api/pictures/abc');
    expect(picture('Wizard SHO')).toBe('/api/pictures/def');
    expect(picture('Test')).toBeUndefined();
    expect(row('Test').querySelector('.picture [data-icon]')).not.toBeNull();
    expect(all('.card').map((card) => card.querySelector('img')?.getAttribute('src'))).toEqual([
      undefined,
      '/api/pictures/def',
      '/api/pictures/abc',
    ]);
    // asked again when the library changes: what was moved has another path
    pictures = { 'Nebulae/M31': 'abc' };
    await press(row('M31'), 'Move to…');
    document.querySelectorAll<HTMLElement>('[role=listbox] [role=option]')[1]?.click();
    await settle();
    await press(document.body, 'Move here');
    await settle();
    expect(requests.filter((r) => r.path === '/api/workflows/pictures').length).toBe(2);
  });

  it('closes and opens a folder', async () => {
    row('Nebulae').querySelector<HTMLButtonElement>('button.name')?.click();
    await settle();
    expect(text('.tree .label')).toEqual(['Nebulae', 'M31', 'Test', 'Trash']);
    row('Nebulae').querySelector<HTMLButtonElement>('button.name')?.click();
    await settle();
    expect(text('.tree .label')).toContain('Wizard SHO');
  });

  it('keeps a folder closed after a reload, and when the folder is renamed', async () => {
    row('Nebulae').querySelector<HTMLButtonElement>('button.name')?.click();
    await settle();
    // (the page made again, as a reload makes it)
    fixture.destroy();
    fixture = TestBed.createComponent(WorkflowSelector);
    page = fixture.nativeElement as HTMLElement;
    await settle();
    expect(text('.tree .label')).toEqual(['Nebulae', 'M31', 'Test', 'Trash']);
    expect(row('Nebulae').querySelector('button.name')?.getAttribute('aria-expanded')).toBe('false');
    await press(row('Nebulae'), 'Rename');
    await type('Nebulas');
    expect(JSON.parse(localStorage.getItem('fasterism.closed-folders') ?? '[]')).toEqual(['Nebulas']);
  });

  it('makes a new workflow in a folder, by the name typed, and opens it', async () => {
    await press(row('Nebulae'), 'Workflow');
    expect(page.querySelector<HTMLInputElement>('.tree input')?.placeholder).toBe('Name of the new workflow');
    // a name that cannot be a file name is not sent
    await type('what?');
    expect(text('.tree .error')[0]).toContain('cannot contain');
    expect(posted('/api/workflows/create')).toEqual([]);
    await type(' Crescent ');
    expect(posted('/api/workflows/create')).toEqual([{ kind: 'workflow', path: 'Nebulae/Crescent' }]);
    expect(navigations).toEqual(['/workflow?path=Nebulae/Crescent']);
  });

  it('makes a new folder at the top, and stays', async () => {
    await press(page, 'New folder');
    await type('Galaxies');
    expect(posted('/api/workflows/create')).toEqual([{ kind: 'folder', path: 'Galaxies' }]);
    expect(navigations).toEqual([]);
    expect(page.querySelector('.tree input')).toBeNull();
  });

  it('renames where the name stands, and says why when it cannot', async () => {
    await press(row('Wizard SHO'), 'Rename');
    expect(page.querySelector<HTMLInputElement>('.tree input')?.value).toBe('Wizard SHO');
    refuse = 'There already is the workflow “Nebulae/M31”.';
    await type('M31');
    expect(text('.tree .error')).toEqual(['There already is the workflow “Nebulae/M31”.']);
    refuse = undefined;
    await type('Wizard HOO');
    expect(posted('/api/workflows/move')).toEqual([
      { kind: 'workflow', from: 'Nebulae/Wizard SHO', to: 'Nebulae/M31' },
      { kind: 'workflow', from: 'Nebulae/Wizard SHO', to: 'Nebulae/Wizard HOO' },
    ]);
    expect(page.querySelector('.tree input')).toBeNull();
  });

  it('puts a deleted workflow in the trash at once, and Undo takes it out again', async () => {
    await press(row('M31'), 'Delete');
    expect(posted('/api/workflows/trash')).toEqual([{ path: 'M31' }]);
    expect(posted('/api/workflows/delete')).toEqual([]);
    expect(text('.notice')).toEqual(['Moved “M31” to the trash. Undo']);
    await press(page.querySelector<HTMLElement>('.notice') ?? page, 'Undo');
    expect(posted('/api/workflows/restore')).toEqual([{ path: 'Trash/M31' }]);
    expect(page.querySelector('.notice')).toBeNull();
  });

  it('shows the trash below everything, closed until opened, to restore from or delete for good after asking', async () => {
    expect(text('.tree .label').at(-1)).toBe('Trash');
    expect(text('.trash .count')).toEqual(['1 workflow']);
    expect(text('.tree .label')).not.toContain('M42');
    page.querySelector<HTMLButtonElement>('.trash button.name')?.click();
    await settle();
    expect(text('.tree .label').slice(-2)).toEqual(['Trash', 'M42']);
    // nothing but restoring or deleting it for good, and no link to work on it
    expect([...row('M42').querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual(['Restore', 'Delete forever']);
    expect(row('M42').querySelector('a')).toBeNull();
    await press(row('M42'), 'Restore');
    expect(posted('/api/workflows/restore')).toEqual([{ path: 'Trash/M42' }]);
    await press(row('M42'), 'Delete forever');
    expect(text('.tree .ask')).toEqual(['Delete “M42” and its whole history for good? This cannot be undone.']);
    await press(page.querySelector<HTMLElement>('.tile:has(.ask)') ?? page, 'Delete forever');
    expect(posted('/api/workflows/delete')).toEqual([{ kind: 'workflow', path: 'Trash/M42' }]);
    // emptied after asking
    await press(page.querySelector<HTMLElement>('.trash') ?? page, 'Empty trash');
    expect(posted('/api/workflows/empty-trash')).toEqual([]);
    await press(page.querySelector<HTMLElement>('.trash') ?? page, 'Empty trash');
    expect(posted('/api/workflows/empty-trash')).toEqual([{}]);
    // and it is closed again when the page is made again, whatever it was
    fixture.destroy();
    fixture = TestBed.createComponent(WorkflowSelector);
    page = fixture.nativeElement as HTMLElement;
    await settle();
    expect(text('.tree .label')).not.toContain('M42');
  });

  it('deletes a folder only after asking, and only one with nothing in it', async () => {
    const remove = (name: string) => [...row(name).querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Delete');
    expect(remove('Nebulae')?.disabled).toBe(true);
    expect(remove('Old')?.disabled).toBe(false);
  });

  it('moves what is dragged onto a folder, or onto the heading for the top', async () => {
    const drag = async (element: Element, kind: string) => {
      element.dispatchEvent(new Event(kind, { bubbles: true, cancelable: true }));
      await settle();
    };
    await drag(row('M31'), 'dragstart');
    await drag(row('Nebulae'), 'dragover');
    expect(row('Nebulae').classList).toContain('drop');
    await drag(row('Nebulae'), 'drop');
    expect(posted('/api/workflows/move')).toEqual([{ kind: 'workflow', from: 'M31', to: 'Nebulae/M31' }]);

    // a folder does not go into itself, nor anything to where it is
    await drag(row('Nebulae'), 'dragstart');
    await drag(row('Old'), 'dragover');
    expect(row('Old').classList).not.toContain('drop');
    await drag(row('Old'), 'drop');
    await drag(row('Wizard SHO'), 'dragstart');
    await drag(page.querySelector('h3.top') ?? page, 'drop');
    expect(posted('/api/workflows/move').slice(1)).toEqual([{ kind: 'workflow', from: 'Nebulae/Wizard SHO', to: 'Wizard SHO' }]);

    // among the workflows of a folder is that folder; anywhere else in the list is the top
    const tiles = (name: string) => row(name).closest('.tiles') ?? page;
    await drag(row('Test'), 'dragstart');
    await drag(row('M31'), 'dragover');
    expect(page.querySelector('.drop')).toBeNull(); // where it is
    await drag(row('Wizard SHO'), 'dragover');
    expect(tiles('Wizard SHO').classList).toContain('drop');
    expect(page.querySelector('.tree')?.classList).not.toContain('drop');
    await drag(row('Wizard SHO'), 'drop');
    await drag(row('Wizard SHO'), 'dragstart');
    await drag(row('M31'), 'dragover');
    expect(page.querySelector('.tree')?.classList).toContain('drop');
    await drag(row('M31'), 'drop');
    expect(posted('/api/workflows/move').slice(2)).toEqual([
      { kind: 'workflow', from: 'Test', to: 'Nebulae/Test' },
      { kind: 'workflow', from: 'Nebulae/Wizard SHO', to: 'Wizard SHO' },
    ]);
  });

  it('moves with “Move to…” too: a list of the folders, worked with the keyboard, and the same move as a drop', async () => {
    const options = () => [...document.querySelectorAll<HTMLElement>('[role=listbox] [role=option]')];
    const names = () => options().map((option) => option.querySelector('.label')?.textContent?.trim());
    const key = async (name: string) => {
      document.querySelector('[role=listbox]')?.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
      await settle();
    };
    const active = () => {
      const list = document.querySelector('[role=listbox]');
      const id = list?.getAttribute('aria-activedescendant');
      return id ? document.getElementById(id)?.querySelector('.label')?.textContent?.trim() : undefined;
    };

    await press(row('M31'), 'Move to…');
    expect(document.querySelector('dialog')?.getAttribute('aria-label')).toBe('Move “M31” to…');
    // every folder, the top included; where it is now cannot be chosen
    expect(names()).toEqual(['All workflows', 'Nebulae', 'Old']);
    expect(options().map((option) => option.getAttribute('aria-disabled'))).toEqual(['true', null, null]);
    const confirm = [...document.querySelectorAll<HTMLButtonElement>('dialog button')].find((b) => b.textContent?.trim() === 'Move here');
    expect(confirm?.disabled).toBe(true);
    expect(active()).toBeUndefined();

    await key('ArrowDown');
    expect(active()).toBe('Nebulae');
    await key('End');
    expect(active()).toBe('Old');
    expect(options().map((option) => option.getAttribute('aria-selected'))).toEqual(['false', 'false', 'true']);
    await key('Home');
    await key('ArrowUp');
    expect(active()).toBe('Nebulae');

    // refused: the dialog stays and says why
    refuse = 'There already is the workflow “Nebulae/M31”.';
    await key('Enter');
    expect(document.querySelector('dialog .error')?.textContent).toBe('There already is the workflow “Nebulae/M31”.');
    refuse = undefined;
    await key('Enter');
    expect(posted('/api/workflows/move')).toEqual([
      { kind: 'workflow', from: 'M31', to: 'Nebulae/M31' },
      { kind: 'workflow', from: 'M31', to: 'Nebulae/M31' },
    ]);
    expect(document.querySelector('dialog')).toBeNull();

    // a folder is not offered itself, nor what is inside it; a click chooses, the button moves
    await press(row('Nebulae'), 'Move to…');
    expect(names()).toEqual(['All workflows']);
    await press(document.body, 'Cancel');
    expect(document.querySelector('dialog')).toBeNull();
    await press(row('Old'), 'Move to…');
    expect(names()).toEqual(['All workflows', 'Nebulae']);
    options()[1]?.click(); // where it is
    await settle();
    expect(active()).toBeUndefined();
    options()[0]?.click();
    await settle();
    await press(document.body, 'Move here');
    expect(posted('/api/workflows/move').slice(2)).toEqual([{ kind: 'folder', from: 'Nebulae/Old', to: 'Old' }]);
  });

  it('names what each of the buttons of a line is for', () => {
    const labels = (name: string) => [...row(name).querySelectorAll('.actions button')].map((button) => button.getAttribute('aria-label'));
    expect(labels('Wizard SHO')).toEqual(['Rename Wizard SHO', 'Move to another folder: Wizard SHO', 'Delete Wizard SHO']);
    expect(labels('Old')).toEqual([
      '+ Workflow in the folder Old',
      '+ Folder in the folder Old',
      'Rename the folder Old',
      'Move to another folder: the folder Old',
      'Delete the folder Old',
    ]);
  });

  it('says what is wrong, and where to put it right, when the library cannot be read', async () => {
    refuse = 'No home directory is set yet';
    fixture = TestBed.createComponent(WorkflowSelector);
    page = fixture.nativeElement as HTMLElement;
    await settle();
    expect(text('.problem p')).toEqual(['No home directory is set yet']);
    expect(page.querySelector('.problem a')?.getAttribute('href')).toBe('/settings');
    expect(page.querySelector('.tree')).toBeNull();
  });
});
