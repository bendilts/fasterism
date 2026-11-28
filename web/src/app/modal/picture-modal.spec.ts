import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { PictureModal } from './picture-modal';

@Component({
  imports: [PictureModal],
  template: `
    <app-picture-modal
      src="/large.jpg"
      preview="/small.jpg"
      label="Stretch: Image"
      [original]="original()"
      [fullResolution]="full()"
      [before]="before()"
      (fullResolutionChange)="asked.push($event); full.set($event)"
    />
  `,
})
class Owner {
  readonly original = signal<string | undefined>('/full.jpg');
  readonly full = signal(false);
  readonly before = signal<{ readonly full: string; readonly original: string; readonly linear?: true } | undefined>(undefined);
  readonly asked: boolean[] = [];
}

describe('PictureModal', () => {
  let fixture: ComponentFixture<Owner>;
  const settle = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  const toggle = () => document.querySelector<HTMLButtonElement>('button[aria-label="Full resolution"]');
  const frame = () => document.querySelector<HTMLElement>('.picture');
  const image = () => document.querySelector<HTMLImageElement>('.picture img');
  const status = () => document.querySelector('.state')?.textContent?.trim();
  const pointer = (type: string, x: number, y: number) =>
    frame()?.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y }));

  beforeEach(async () => {
    fixture = TestBed.createComponent(Owner);
    await settle();
  });
  afterEach(() => fixture.destroy());

  it('shows the quicker picture first, and the one at full size when the switch asks for it', async () => {
    expect(image()?.getAttribute('src')).toBe('/large.jpg');
    expect(toggle()?.disabled).toBe(false);
    expect(toggle()?.getAttribute('aria-checked')).toBe('false');
    expect(frame()?.style.backgroundImage).toContain('/small.jpg');

    toggle()?.click();
    await settle();
    expect(fixture.componentInstance.asked).toEqual([true]);
    expect(toggle()?.getAttribute('aria-checked')).toBe('true');
    // until it has come, the bigger picture stands in for it, and it is said that it is on its way
    expect(image()?.getAttribute('src')).toBe('/full.jpg');
    expect(image()?.classList).toContain('waiting');
    expect(frame()?.style.backgroundImage).toContain('/large.jpg');
    expect(status()).toContain('Making the full-resolution picture');
    expect(frame()?.classList).not.toContain('zoomable');

    image()?.dispatchEvent(new Event('load'));
    await settle();
    expect(image()?.classList).not.toContain('waiting');
    expect(status()).toBeUndefined();
    expect(frame()?.classList).toContain('zoomable');

    toggle()?.click();
    await settle();
    expect(fixture.componentInstance.asked).toEqual([true, false]);
    expect(image()?.getAttribute('src')).toBe('/large.jpg');
  });

  it('says so when the picture at full size cannot be had', async () => {
    fixture.componentInstance.full.set(true);
    await settle();
    image()?.dispatchEvent(new Event('error'));
    await settle();
    expect(status()).toContain('could not be made');
    expect(frame()?.classList).not.toContain('zoomable');
  });

  it('goes to the image’s own size on a click, and back on another, but not on a drag', async () => {
    fixture.componentInstance.full.set(true);
    await settle();
    // (no layout here: the picture is given a size of its own)
    const picture = image();
    if (!picture) throw new Error('no picture');
    Object.defineProperty(picture, 'naturalWidth', { value: 6000 });
    Object.defineProperty(picture, 'naturalHeight', { value: 4000 });
    picture.dispatchEvent(new Event('load'));
    await settle();

    pointer('pointerdown', 100, 100);
    pointer('pointerup', 101, 100);
    await settle();
    expect(frame()?.classList).toContain('zoomed');

    pointer('pointerdown', 100, 100);
    pointer('pointermove', 150, 130);
    pointer('pointerup', 150, 130);
    await settle();
    expect(frame()?.classList).toContain('zoomed');

    pointer('pointerdown', 100, 100);
    pointer('pointerup', 100, 100);
    await settle();
    expect(frame()?.classList).not.toContain('zoomed');
  });

  it('zooms on a pinch and moves on the wheel, whichever picture is shown, and keeps both from the page', async () => {
    const picture = image();
    const box = frame();
    const sheet = document.querySelector<HTMLElement>('.picture .sheet');
    if (!picture || !box || !sheet) throw new Error('no picture');
    // (no layout here: a picture of 6000 by 4000 in a frame of 600 by 400, which it fits at a tenth)
    Object.defineProperty(picture, 'naturalWidth', { value: 6000 });
    Object.defineProperty(picture, 'naturalHeight', { value: 4000 });
    box.getBoundingClientRect = () => new DOMRect(0, 0, 600, 400);
    const wheel = (deltaY: number, ctrlKey: boolean) => {
      const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY, ctrlKey, clientX: 300, clientY: 200 });
      box.dispatchEvent(event);
      return event;
    };

    expect(wheel(-100, true).defaultPrevented).toBe(true);
    await settle();
    expect(box.classList).toContain('zoomed');
    expect(parseFloat(sheet.style.width)).toBeCloseTo(600 * Math.E, 3);
    expect(parseFloat(sheet.style.height)).toBeCloseTo(400 * Math.E, 3);

    // no closer than the limit
    wheel(-10000, true);
    expect(sheet.style.width).toBe('48000px');

    // without the key it moves the picture, and is still not the page's
    const top = box.scrollTop;
    expect(wheel(40, false).defaultPrevented).toBe(true);
    expect(box.scrollTop).toBe(top + 40);
    expect(sheet.style.width).toBe('48000px');

    // out as far as fitted, which is what it then is again
    wheel(10000, true);
    await settle();
    expect(box.classList).not.toContain('zoomed');
    expect(sheet.style.width).toBe('');
  });

  it('cannot be switched where the picture is the image itself already', async () => {
    fixture.componentInstance.original.set(undefined);
    fixture.componentInstance.full.set(true);
    await settle();
    expect(toggle()?.disabled).toBe(true);
    expect(toggle()?.title).toContain('the image itself');
    expect(image()?.getAttribute('src')).toBe('/large.jpg');
  });

  it('shows the image arriving at the step while it is held, at the resolution shown, where it is given one', async () => {
    const before = () => document.querySelector<HTMLElement>('.picture .before');
    const linearTag = () => document.querySelector('.linear');
    // (nothing to hold to: no layer, and a press does nothing)
    pointer('pointerdown', 100, 100);
    await settle();
    expect(before()).toBeNull();
    pointer('pointerup', 100, 100);

    fixture.componentInstance.before.set({ full: '/before-large.jpg', original: '/before-full.jpg', linear: true });
    await settle();
    // loaded beforehand, over the picture, and hidden until it is held
    expect([...(before()?.querySelectorAll('img') ?? [])].map((img) => img.getAttribute('src'))).toEqual(['/before-large.jpg']);
    expect(before()?.classList).not.toContain('held');
    expect(frame()?.title).toContain('Hold it');
    expect(linearTag()).toBeNull();

    pointer('pointerdown', 100, 100);
    await settle();
    expect(before()?.classList).toContain('held');
    expect(status()).toContain('as it arrives');
    expect(linearTag()?.textContent).toContain('Linear');
    pointer('pointerup', 100, 100);
    await settle();
    expect(before()?.classList).not.toContain('held');
    expect(linearTag()).toBeNull();

    // at full resolution, the image arriving at full resolution too
    fixture.componentInstance.full.set(true);
    await settle();
    expect([...(before()?.querySelectorAll('img') ?? [])].map((img) => img.getAttribute('src'))).toEqual([
      '/before-large.jpg',
      '/before-full.jpg',
    ]);
    pointer('pointerdown', 100, 100);
    await settle();
    expect(before()?.classList).toContain('held');
    frame()?.dispatchEvent(new MouseEvent('pointerleave'));
    await settle();
    expect(before()?.classList).not.toContain('held');
  });
});
