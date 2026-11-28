import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { FrameSource } from '@fasterism/shared/generation';
import { fakeBackend, type FakeRequest } from '../files/fake-backend';
import { FrameViewer, stepped } from './frame-viewer';

@Component({
  imports: [FrameViewer],
  template: `
    @if (open()) {
      <app-frame-viewer [sources]="sources()" label="Frames arriving at Stack" (closed)="open.set(false)" />
    }
  `,
})
class Owner {
  readonly open = signal(true);
  readonly sources = signal<readonly FrameSource[]>([{ outputs: 'kept', port: 'out_files' }]);
}

const FRAMES = ['a.fit', 'b.fit', 'c.fit', 'd.fit'].map((name, index) => ({ name, picture: `/api/frames/kept/out_files/${index}` }));

describe('the frame viewer', () => {
  let fixture: ComponentFixture<Owner>;
  let requests: FakeRequest[];
  let answer: () => { status?: number; body: unknown };

  const settle = async () => {
    // (the frames are asked of the backend: a few turns until the answer is in)
    for (let i = 0; i < 4; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
    }
    fixture.detectChanges();
  };
  const view = () => document.querySelector<HTMLElement>('dialog .view');
  const where = () => document.querySelector('dialog .where')?.textContent.trim();
  const shown = () => document.querySelector<HTMLImageElement>('dialog .picture img:not(.ahead)');
  const ahead = () => document.querySelector<HTMLImageElement>('dialog .picture img.ahead');
  const button = (label: string): HTMLButtonElement => {
    const found = [...document.querySelectorAll<HTMLButtonElement>('dialog button')].find(
      (each) => each.getAttribute('aria-label') === label || each.textContent.trim() === label,
    );
    if (!found) throw new Error(`no button ${label}`);
    return found;
  };
  const key = async (name: string, target: Element | null = view()) => {
    const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
    target?.dispatchEvent(event);
    await settle();
    return event;
  };
  const load = async (image: HTMLImageElement | null) => {
    image?.dispatchEvent(new Event('load'));
    await settle();
  };

  beforeEach(async () => {
    answer = () => ({ body: { frames: FRAMES } });
    requests = fakeBackend((request) => (request.path === '/api/frames' ? answer() : undefined));
    await TestBed.configureTestingModule({ imports: [Owner] }).compileComponents();
    fixture = TestBed.createComponent(Owner);
  });

  afterEach(() => {
    fixture.destroy();
    vi.useRealTimers();
  });

  it('steps round the frames, from the last to the first and back', () => {
    expect([stepped(0, 1, 4), stepped(3, 1, 4), stepped(0, -1, 4), stepped(2, -5, 4), stepped(0, 1, 0)]).toEqual([1, 0, 3, 1, 0]);
  });

  it('lists the frames of its sources and shows the first, the next one asked for ahead', async () => {
    await settle();
    expect(requests.find((request) => request.path === '/api/frames')?.query.getAll('from')).toEqual(['kept/out_files']);
    expect(document.querySelector('dialog h2')?.textContent).toBe('Frames arriving at Stack');
    expect(where()).toBe('1 of 4 · a.fit');
    expect(shown()?.getAttribute('src')).toBe(FRAMES[0]?.picture);
    expect(ahead()?.getAttribute('src')).toBe(FRAMES[1]?.picture);
    expect(document.querySelector('dialog .waiting')).not.toBeNull();
    await load(shown());
    expect(document.querySelector('dialog .waiting')).toBeNull();
  });

  it('goes from frame to frame with the arrow keys, Home and End, and the buttons', async () => {
    await settle();
    expect((await key('ArrowRight')).defaultPrevented).toBe(true);
    expect(where()).toBe('2 of 4 · b.fit');
    await key('ArrowDown');
    expect(where()).toBe('3 of 4 · c.fit');
    await key('End');
    expect(where()).toBe('4 of 4 · d.fit');
    await key('ArrowRight');
    expect(where()).toBe('1 of 4 · a.fit');
    await key('ArrowLeft');
    expect(where()).toBe('4 of 4 · d.fit');
    await key('Home');
    expect(where()).toBe('1 of 4 · a.fit');
    button('Next frame').click();
    await settle();
    expect(where()).toBe('2 of 4 · b.fit');
    button('Last frame').click();
    await settle();
    expect(where()).toBe('4 of 4 · d.fit');
    button('Previous frame').click();
    button('First frame').click();
    await settle();
    expect(where()).toBe('1 of 4 · a.fit');
    // a key pressed on a button is the viewer's too, as it bubbles
    await key('ArrowRight', button('Next frame'));
    expect(where()).toBe('2 of 4 · b.fit');
    // other keys are left alone
    expect((await key('a')).defaultPrevented).toBe(false);
  });

  it('blinks at the pace chosen, waiting on a frame whose picture has not arrived, until it is stopped', async () => {
    // (only the blink's own clock: the answers of the backend come as they do)
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await settle();
    const play = button('Blink');
    expect(play.getAttribute('aria-pressed')).toBe('false');
    await key(' ');
    expect(button('Stop').getAttribute('aria-pressed')).toBe('true');
    // the first picture is not there yet: no step
    await vi.advanceTimersByTimeAsync(1500);
    await settle();
    expect(where()).toBe('1 of 4 · a.fit');
    await load(shown());
    await load(ahead());
    await vi.advanceTimersByTimeAsync(500);
    await settle();
    expect(where()).toBe('2 of 4 · b.fit');
    // a slower pace
    const pace = document.querySelector<HTMLSelectElement>('dialog select');
    if (!pace) throw new Error('no pace');
    pace.value = '2000';
    pace.dispatchEvent(new Event('change'));
    await settle();
    await load(shown());
    await vi.advanceTimersByTimeAsync(1000);
    await settle();
    expect(where()).toBe('2 of 4 · b.fit');
    await vi.advanceTimersByTimeAsync(1000);
    await settle();
    expect(where()).toBe('3 of 4 · c.fit');
    button('Stop').click();
    await settle();
    await load(shown());
    await vi.advanceTimersByTimeAsync(5000);
    await settle();
    expect(where()).toBe('3 of 4 · c.fit');
  });

  it('says why when the frames cannot be listed, and that a set is empty; one frame cannot be blinked', async () => {
    answer = () => ({ status: 404, body: { error: 'What this step reads is no longer kept: generate it again' } });
    await settle();
    expect(document.querySelector('dialog [role=alert]')?.textContent).toContain('no longer kept');

    fixture.destroy();
    answer = () => ({ body: { frames: [] } });
    fixture = TestBed.createComponent(Owner);
    await settle();
    expect(document.querySelector('dialog .message')?.textContent).toContain('no frames');

    fixture.destroy();
    answer = () => ({ body: { frames: FRAMES.slice(0, 1) } });
    fixture = TestBed.createComponent(Owner);
    await settle();
    expect(button('Blink').disabled).toBe(true);
    await key(' ');
    expect(button('Blink').getAttribute('aria-pressed')).toBe('false');
  });

  it('closes when its owner is told so', async () => {
    await settle();
    button('Close').click();
    await settle();
    expect(fixture.componentInstance.open()).toBe(false);
    expect(document.querySelector('app-frame-viewer')).toBeNull();
    expect(document.querySelector('dialog')).toBeNull();
  });

  it('keeps the zoom from one frame to the next, and fits the picture again when asked', async () => {
    await settle();
    const frame = document.querySelector<HTMLElement>('dialog .picture .frame');
    const sheet = document.querySelector<HTMLElement>('dialog .picture .sheet');
    const picture = shown();
    if (!frame || !sheet || !picture) throw new Error('no picture');
    // (no layout here: a picture of 800 by 600 in a frame of 400 by 300, which it fits at a half)
    Object.defineProperty(picture, 'naturalWidth', { value: 800 });
    Object.defineProperty(picture, 'naturalHeight', { value: 600 });
    frame.getBoundingClientRect = () => new DOMRect(0, 0, 400, 300);
    await load(picture);
    expect(button('Fit to window').disabled).toBe(true);

    const pinch = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100, ctrlKey: true, clientX: 200, clientY: 150 });
    frame.dispatchEvent(pinch);
    await settle();
    expect(pinch.defaultPrevented).toBe(true);
    expect(frame.classList).toContain('zoomed');
    const width = sheet.style.width;
    expect(parseFloat(width)).toBeCloseTo(400 * Math.E, 3);

    await key('ArrowRight');
    expect(where()).toContain('2 of 4');
    expect(document.querySelector('dialog .picture .sheet')).toBe(sheet);
    expect(sheet.style.width).toBe(width);
    expect(frame.classList).toContain('zoomed');

    expect(button('Fit to window').disabled).toBe(false);
    button('Fit to window').click();
    await settle();
    expect(frame.classList).not.toContain('zoomed');
    expect(sheet.style.width).toBe('');
  });

  it('shows the frames at full resolution when asked, the small picture until the big one has come', async () => {
    answer = () => ({ body: { frames: FRAMES.map((frame, index) => ({ ...frame, hash: String(index).repeat(64) })) } });
    await settle();
    await load(shown());
    const sharp = () => document.querySelector<HTMLImageElement>('dialog .picture img.sharp');
    const notice = () => document.querySelector('dialog .picture .waiting')?.textContent.trim();
    expect(sharp()).toBeNull();

    button('Full resolution').click();
    // (asked for once the frame has been looked at for a moment)
    await new Promise((resolve) => setTimeout(resolve, 250));
    await settle();
    expect(button('Full resolution').getAttribute('aria-checked')).toBe('true');
    expect(sharp()?.getAttribute('src')).toBe(`/api/pictures/${'0'.repeat(64)}/full`);
    expect(sharp()?.classList).toContain('pending');
    expect(notice()).toContain('Making the full-resolution picture');
    // the next one is not asked for before this one is here
    expect(document.querySelectorAll('dialog .picture img.ahead').length).toBe(1);

    await load(sharp());
    expect(sharp()?.classList).not.toContain('pending');
    expect(notice()).toBeUndefined();
    expect([...document.querySelectorAll('dialog .picture img.ahead')].map((image) => image.getAttribute('src'))).toContain(
      `/api/pictures/${'1'.repeat(64)}/full`,
    );
  });
});
