import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { CompositeLibrary as Library } from '@fasterism/shared/workflow/composites';
import { fakeBackend, type FakeRequest, type FakeResponse } from '../files/fake-backend';
import { CompositeLibrary } from './composite-library';

const NOW = Date.now();
const library = (): Library => ({
  directory: '/home/me/astro/Composites',
  root: {
    name: '',
    path: '',
    folders: [
      {
        name: 'Stars',
        path: 'Stars',
        folders: [{ name: 'Old', path: 'Stars/Old', folders: [], composites: [] }],
        composites: [{ name: 'Shrink', path: 'Stars/Shrink', modified: NOW - 5 * 60_000 }],
      },
    ],
    composites: [
      { name: 'Finish', path: 'Finish', modified: NOW - 3 * 3_600_000 },
      { name: 'Theirs', path: 'Theirs', modified: NOW - 10_000, problem: 'tool_siril_X is not a tool in this build' },
    ],
  },
  trash: {
    name: 'Trash',
    path: 'Trash',
    folders: [{ name: 'Stars', path: 'Trash/Stars', folders: [], composites: [{ name: 'Gone', path: 'Trash/Stars/Gone', modified: NOW }] }],
    composites: [],
  },
});

describe('CompositeLibrary', () => {
  let fixture: ComponentFixture<CompositeLibrary>;
  let page: HTMLElement;
  let requests: FakeRequest[];
  let saving: (request: FakeRequest) => FakeResponse;

  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    await fixture.whenStable();
  };
  const all = (selector: string) => [...page.querySelectorAll<HTMLElement>(selector)];
  const text = (selector: string) => all(selector).map((element) => element.textContent?.replace(/\s+/g, ' ').trim());
  const row = (name: string): HTMLElement => {
    const found = all('.row').find((r) => r.querySelector('.label')?.textContent?.trim() === name);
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
  const choose = async (...files: File[]) => {
    const chooser = page.querySelector<HTMLInputElement>('input[type=file]');
    if (!chooser) throw new Error('no file chooser');
    Object.defineProperty(chooser, 'files', { value: files, configurable: true });
    chooser.dispatchEvent(new Event('change'));
    await settle();
    await settle();
  };

  beforeEach(async () => {
    saving = () => ({ body: library() });
    requests = fakeBackend((request) => {
      if (request.path === '/api/composites/file') return { body: { fileName: 'Finish.composite', text: '{"a":1}\n' } };
      if (request.path === '/api/composites/save') return saving(request);
      if (request.path === '/api/composites/trash') return { body: { library: library(), path: 'Trash/Stars/Shrink' } };
      if (request.path === '/api/composites/restore') return { body: { library: library(), path: 'Stars/Gone' } };
      return request.path.startsWith('/api/composites') ? { body: library() } : undefined;
    });
    await TestBed.configureTestingModule({ imports: [CompositeLibrary] }).compileComponents();
    fixture = TestBed.createComponent(CompositeLibrary);
    page = fixture.nativeElement as HTMLElement;
    await settle();
  });

  it('lists the saved composites as a tree of folders, and says which cannot be used here', () => {
    // the trash last, and closed
    expect(text('.tree .label')).toEqual(['Stars', 'Old', 'Shrink', 'Finish', 'Theirs', 'Trash']);
    expect(row('Trash').querySelector('button.name')?.getAttribute('aria-expanded')).toBe('false');
    expect(page.querySelector('.where')?.textContent).toBe('/home/me/astro/Composites');
    expect(row('Stars').querySelector('.count')?.textContent).toBe('1 composite');
    expect(row('Finish').querySelector('.error')).toBeNull();
    expect(row('Theirs').querySelector('.error')?.textContent).toContain('tool_siril_X is not a tool in this build');
  });

  it('renames, makes folders and moves with “Move to…”', async () => {
    await press(row('Finish'), 'Rename');
    await type('Final touches');
    expect(posted('/api/composites/move')).toEqual([{ kind: 'composite', from: 'Finish', to: 'Final touches' }]);

    await press(row('Stars'), 'Folder');
    await type('Small');
    expect(posted('/api/composites/folder')).toEqual([{ path: 'Stars/Small' }]);
    // a name no file can have is not sent
    await press(page.querySelector('header')!, 'New folder');
    await type('a/b');
    expect(posted('/api/composites/folder')).toHaveLength(1);
    expect(page.querySelector('.typing .error')?.textContent).toMatch(/cannot contain/);
    page.querySelector<HTMLInputElement>('.tree input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await settle();

    await press(row('Finish'), 'Move to…');
    const options = [...document.querySelectorAll<HTMLElement>('.destinations li')];
    expect(options.map((option) => option.querySelector('.label')?.textContent)).toEqual(['All composites', 'Stars', 'Old']);
    expect(options[0]?.getAttribute('aria-disabled')).toBe('true');
    options[2]?.click();
    await settle();
    document.querySelector<HTMLButtonElement>('.move .primary')?.click();
    await settle();
    expect(posted('/api/composites/move').at(-1)).toEqual({ kind: 'composite', from: 'Finish', to: 'Stars/Old/Finish' });
  });

  it('puts a deleted composite in the trash at once, and undoes that from the notice', async () => {
    await press(row('Shrink'), 'Delete');
    expect(posted('/api/composites/trash')).toEqual([{ path: 'Stars/Shrink' }]);
    expect(posted('/api/composites/delete')).toEqual([]);
    expect(page.querySelector('.notice')?.textContent).toContain('Moved “Shrink” to the trash.');
    await press(page.querySelector<HTMLElement>('.notice')!, 'Undo');
    expect(posted('/api/composites/restore')).toEqual([{ path: 'Trash/Stars/Shrink' }]);
    expect(page.querySelector('.notice')).toBeNull();
  });

  it('opens the trash, restores from it, deletes from it for good after asking, and empties it after asking', async () => {
    row('Trash').querySelector<HTMLButtonElement>('button.name')?.click();
    await settle();
    expect(text('.tree .label')).toEqual(['Stars', 'Old', 'Shrink', 'Finish', 'Theirs', 'Trash', 'Stars', 'Gone']);
    // what is in the trash is only restored or deleted
    expect([...row('Gone').querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual(['Restore', 'Delete forever']);
    expect(row('Gone').getAttribute('draggable')).toBeNull();

    await press(row('Gone'), 'Restore');
    expect(posted('/api/composites/restore')).toEqual([{ path: 'Trash/Stars/Gone' }]);

    await press(row('Gone'), 'Delete forever');
    expect(posted('/api/composites/delete')).toEqual([]);
    const asked = page.querySelector<HTMLElement>('.row.composite:has(.ask)')!;
    expect(asked.querySelector('.ask')?.textContent).toContain('Delete “Gone” for good?');
    await press(asked, 'Delete forever');
    expect(posted('/api/composites/delete')).toEqual([{ kind: 'composite', path: 'Trash/Stars/Gone' }]);

    await press(row('Trash'), 'Empty trash');
    expect(posted('/api/composites/empty-trash')).toEqual([]);
    const trash = page.querySelector<HTMLElement>('.row.trash')!;
    expect(trash.querySelector('.ask')?.textContent).toContain('in the trash for good?');
    await press(trash, 'Empty trash');
    expect(posted('/api/composites/empty-trash')).toEqual([{}]);
  });

  it('keeps the trash closed whenever the page is shown', async () => {
    row('Trash').querySelector<HTMLButtonElement>('button.name')?.click();
    await settle();
    fixture.destroy();
    fixture = TestBed.createComponent(CompositeLibrary);
    page = fixture.nativeElement as HTMLElement;
    await settle();
    expect(text('.tree .label').at(-1)).toBe('Trash');
  });

  it('uploads composite files into a folder, each under the name of its file, and says which were not taken', async () => {
    saving = ({ body }) =>
      JSON.stringify(body).includes('Taken')
        ? { status: 409, body: { error: 'There already is the composite “Stars/Taken”.' } }
        : { body: library() };
    await press(row('Stars'), 'Upload…');
    await choose(
      new File(['{"format":"fasterism/composite"}'], 'Sharpen.composite'),
      new File(['not json'], 'Broken.composite'),
      new File(['{}'], 'Taken.composite'),
    );
    expect(posted('/api/composites/save')).toEqual([
      { path: 'Stars/Sharpen', composite: { format: 'fasterism/composite' }, replace: false },
      { path: 'Stars/Taken', composite: {}, replace: false },
    ]);
    expect(text('.uploads li')).toEqual(['Not uploaded: Broken.composite: It is not a .composite file.']);

    // one with the name of a composite that is there is asked about, and replaces it only on a yes
    expect(document.querySelector('.move h2')?.textContent).toBe('Replace “Taken”?');
    saving = () => ({ body: library() });
    [...document.querySelectorAll<HTMLButtonElement>('.move button')].find((button) => button.textContent?.trim() === 'Replace')?.click();
    await settle();
    expect(posted('/api/composites/save').at(-1)).toEqual({ path: 'Stars/Taken', composite: {}, replace: true });
    expect(document.querySelector('.move')).toBeNull();
  });

  it('downloads a composite as its file', async () => {
    const made: Blob[] = [];
    const clicked: string[] = [];
    URL.createObjectURL = (blob: Blob | MediaSource) => (made.push(blob as Blob), 'blob:composite');
    URL.revokeObjectURL = () => undefined;
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      clicked.push(`${this.download} ${this.href}`);
    };
    try {
      await press(row('Finish'), 'Download');
    } finally {
      HTMLAnchorElement.prototype.click = click;
    }
    expect(requests.at(-1)?.url).toBe('/api/composites/file?path=Finish');
    expect(clicked).toEqual(['Finish.composite blob:composite']);
    expect(await made[0]?.text()).toBe('{"a":1}\n');
  });
});
