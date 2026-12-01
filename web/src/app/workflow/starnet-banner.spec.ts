import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { StarnetStatus } from '@fasterism/shared/api';
import { REDUCE_STARS } from '@fasterism/shared/tool/custom';
import { STARNET, UNSHARP } from '@fasterism/shared/tool/siril';
import { addStep, type NewStep } from '@fasterism/shared/workflow/edit';
import { fakeBackend, type FakeRequest } from '../files/fake-backend';
import { EditorPage } from './editor';
import { WorkflowStore } from './workflow-store';

const place = (step: NewStep, column: number) => addStep(step, { column, row: 0 }, 1);

const MISSING: StarnetStatus = {
  ok: false,
  detail: "Not set up: star removal and Separate stars need StarNet's command line program",
  link: { label: "StarNet's command line program (free)", url: 'https://www.starnetastro.com/cli-tools/starnet/' },
};
const THERE: StarnetStatus = { ok: true, detail: 'StarNet 2.6.2 at /opt/starnet/starnet2', link: null };

// A workflow with a step that runs StarNet, while StarNet is not set up, gets a large notice above the canvas
// that says which steps need it, how to install it, and checks again on request; a workflow without one, or a
// StarNet that is there, gets none, and StarNet is not even asked about until a workflow needs it.
describe('the notice when a workflow needs StarNet and it is not set up', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;
  let status: StarnetStatus;
  let requests: FakeRequest[];

  // (the answer to fetch arrives a few turns of the event loop later)
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await fixture.whenStable();
      fixture.detectChanges();
    }
  };
  const banner = () => page.querySelector<HTMLElement>('app-starnet-banner');
  const asked = () => requests.filter((request) => request.path === '/api/siril/starnet').length;

  beforeEach(async () => {
    status = MISSING;
    requests = fakeBackend((request) => (request.path === '/api/siril/starnet' ? { body: status } : undefined));
    await TestBed.configureTestingModule({ imports: [EditorPage], providers: [provideRouter([])] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
  });

  it('asks nothing and says nothing for a workflow without StarNet steps', async () => {
    store.apply(place(UNSHARP.id, 0));
    await settle();
    expect(asked()).toBe(0);
    expect(banner()?.classList.contains('on')).toBe(false);
    expect(banner()?.textContent?.trim()).toBe('');
  });

  it('says which steps need it, how to install it, and goes once StarNet is there and checked again', async () => {
    store.apply(place(UNSHARP.id, 0));
    store.apply(place(STARNET.id, 1));
    store.apply(place(REDUCE_STARS.id, 2));
    await settle();
    expect(asked()).toBe(1);
    const notice = banner();
    expect(notice?.classList.contains('on')).toBe(true);
    expect(notice?.getAttribute('role')).toBe('alert');
    const text = notice?.textContent ?? '';
    expect(text).toContain('This workflow needs StarNet, and it is not set up.');
    expect(text).toContain('“Star removal (StarNet)”');
    expect(text).toContain('“Separate stars”');
    expect(text).toContain('Settings › Siril');
    expect(text).toContain(MISSING.detail);
    const download = notice?.querySelector<HTMLAnchorElement>('a[target="_blank"]');
    expect(download?.getAttribute('href')).toBe('https://www.starnetastro.com/cli-tools/starnet/');
    expect(download?.getAttribute('rel')).toBe('noopener');

    // installed meanwhile: "Check again" asks, and the notice goes
    status = THERE;
    notice?.querySelector<HTMLButtonElement>('button.check')?.click();
    await settle();
    expect(asked()).toBe(2);
    expect(banner()?.classList.contains('on')).toBe(false);
  });

  it('says nothing when StarNet is set up', async () => {
    status = THERE;
    store.apply(place(STARNET.id, 0));
    await settle();
    expect(asked()).toBe(1);
    expect(banner()?.classList.contains('on')).toBe(false);
  });

  it('asks again when the window comes back to the front, so that StarNet installed meanwhile is seen', async () => {
    store.apply(place(STARNET.id, 0));
    await settle();
    expect(banner()?.classList.contains('on')).toBe(true);
    status = THERE;
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(asked()).toBe(2);
    expect(banner()?.classList.contains('on')).toBe(false);
  });
});
