import { TestBed } from '@angular/core/testing';
import { fakeBackend, type FakeRequest, type FakeResponse } from '../files/fake-backend';
import { CompositeInstaller } from './composite-installer';

describe('CompositeInstaller', () => {
  let installer: CompositeInstaller;
  let requests: FakeRequest[];
  /** What the server says to a save, by the composite's name. */
  let answers: Record<string, FakeResponse>;
  const library = {
    directory: '/home/me/astro/Composites',
    root: { name: '', path: '', folders: [], composites: [] },
    trash: { name: 'Trash', path: 'Trash', folders: [], composites: [] },
  };
  const saves = () => requests.filter((r) => r.path === '/api/composites/save').map((r) => r.body);
  const file = (name: string, content: unknown = { step: name }) =>
    new File([typeof content === 'string' ? content : JSON.stringify(content)], name);
  /** A drag event as the browser makes it of files (jsdom has no DataTransfer). */
  const dragged = (type: string, files: File[], related: EventTarget | null = document.body): Event => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { dataTransfer: { types: files.length > 0 ? ['Files'] : ['text/plain'], files }, relatedTarget: related });
    return event;
  };

  beforeEach(() => {
    answers = {};
    requests = fakeBackend(({ path, body }) => {
      if (path === '/api/composites/steps') return { body: { composites: [] } };
      if (path !== '/api/composites/save') return undefined;
      const { path: name, replace } = body as { path: string; replace: boolean };
      return replace ? { body: library } : (answers[name] ?? { body: library });
    });
    installer = TestBed.inject(CompositeInstaller);
  });

  it('installs each dropped composite under the name of its file, and says which', async () => {
    await installer.install([file('Finish.composite'), file('Shrink stars.composite')]);
    expect(saves()).toEqual([
      { path: 'Finish', composite: { step: 'Finish.composite' }, replace: false },
      { path: 'Shrink stars', composite: { step: 'Shrink stars.composite' }, replace: false },
    ]);
    expect(installer.report()).toEqual({
      installed: [
        { name: 'Finish', guidance: '' },
        { name: 'Shrink stars', guidance: '' },
      ],
      problems: [],
      conflicts: [],
    });
    expect(installer.changes()).toBe(1);
    // (the tool search is told: the composite is there to pick at once)
    expect(requests.some((r) => r.path === '/api/composites/steps')).toBe(true);
    installer.close();
    expect(installer.report()).toBeUndefined();
  });

  it('says what an installed composite’s file says of when to use it', async () => {
    await installer.install([file('Finish.composite', { step: 'x', guidance: '  After the stretch.\n' })]);
    expect(installer.report()?.installed).toEqual([{ name: 'Finish', guidance: 'After the stretch.' }]);
  });

  it('says why a file was not installed: no composite, not to be read, or refused by the server', async () => {
    answers['Newer'] = { status: 422, body: { error: 'composite.step.params uses a tool this build does not have' } };
    await installer.install([file('picture.jpg'), file('Broken.composite', '{'), file('Newer.composite')]);
    const report = installer.report();
    expect(report?.installed).toEqual([]);
    expect(report?.problems.map((line) => line.split(':')[0])).toEqual(['picture.jpg', 'Broken.composite', 'Newer.composite']);
    expect(report?.problems[2]).toContain('a tool this build does not have');
    expect(installer.changes()).toBe(0);
  });

  it('asks before one replaces the composite of its name, and leaves it out otherwise', async () => {
    answers['Finish'] = { status: 409, body: { error: 'There is one already' } };
    answers['Other'] = { status: 409, body: { error: 'There is one already' } };
    await installer.install([file('Finish.composite'), file('Other.composite')]);
    expect(installer.report()?.conflicts.map((conflict) => conflict.name)).toEqual(['Finish', 'Other']);

    await installer.resolve(true);
    expect(saves().at(-1)).toEqual({ path: 'Finish', composite: { step: 'Finish.composite' }, replace: true });
    expect(installer.report()).toMatchObject({ installed: [{ name: 'Finish' }], conflicts: [{ name: 'Other' }] });

    await installer.resolve(false);
    expect(installer.report()).toEqual({ installed: [{ name: 'Finish', guidance: '' }], problems: [], conflicts: [] });
  });

  it('has nothing to say once the only file was one to leave out', async () => {
    answers['Finish'] = { status: 409, body: { error: 'There is one already' } };
    await installer.install([file('Finish.composite')]);
    await installer.resolve(false);
    expect(installer.report()).toBeUndefined();
  });

  it('takes files dropped anywhere on the window, and nothing else that is dragged there', async () => {
    const over = dragged('dragover', [file('Finish.composite')]);
    document.body.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
    expect(installer.over()).toBe(true);
    document.body.dispatchEvent(dragged('dragleave', [file('Finish.composite')], null));
    expect(installer.over()).toBe(false);

    // a line of one of the app's own lists, dragged to another place in it, is that list's
    const line = dragged('dragover', []);
    document.body.dispatchEvent(line);
    expect(line.defaultPrevented).toBe(false);
    expect(installer.over()).toBe(false);

    document.body.dispatchEvent(dragged('dragover', [file('Finish.composite')]));
    const drop = dragged('drop', [file('Finish.composite')]);
    document.body.dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(true);
    expect(installer.over()).toBe(false);
    await vi.waitFor(() => expect(installer.report()?.installed.map((one) => one.name)).toEqual(['Finish']));
  });
});
