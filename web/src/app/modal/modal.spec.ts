import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Modal } from './modal';

@Component({
  imports: [Modal],
  template: `
    <div class="deep" style="zoom: 0.5">
      @if (open()) {
        <app-modal label="A question" (dismissed)="dismissals.update((n) => n + 1)">
          <button type="button" class="inside">Inside</button>
        </app-modal>
      }
    </div>
  `,
})
class Owner {
  readonly open = signal(true);
  readonly dismissals = signal(0);
}

describe('Modal', () => {
  let fixture: ComponentFixture<Owner>;
  let documentKeys: string[];
  const onDocumentKey = (event: KeyboardEvent) => documentKeys.push(event.key);
  const dialog = () => document.querySelector('dialog');
  const settle = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  const press = (target: Element) => {
    target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
  };
  const click = (target: Element) => {
    target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  };

  beforeEach(async () => {
    documentKeys = [];
    document.addEventListener('keydown', onDocumentKey);
    fixture = TestBed.createComponent(Owner);
    await settle();
  });
  afterEach(() => document.removeEventListener('keydown', onDocumentKey));

  it('opens at the end of the body, out of whatever it was declared in, and goes with its owner', async () => {
    const host = document.querySelector('app-modal');
    expect(host?.parentElement).toBe(document.body);
    expect(document.body.lastElementChild).toBe(host);
    expect(dialog()?.open).toBe(true);
    expect(dialog()?.getAttribute('aria-label')).toBe('A question');
    expect(dialog()?.querySelector('.inside')).not.toBeNull();

    fixture.componentInstance.open.set(false);
    await settle();
    expect(document.querySelector('app-modal')).toBeNull();
  });

  it('reports Escape and keeps the keys typed in it from the rest of the app', () => {
    const inside = document.querySelector('.inside');
    inside?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    expect(fixture.componentInstance.dismissals()).toBe(0);
    inside?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(fixture.componentInstance.dismissals()).toBe(1);
    expect(documentKeys).toEqual([]);
  });

  it('leaves presses and clicks in the panel to do what they do (put the caret in a text box, tick a checkbox)', () => {
    const inside = document.querySelector('.inside');
    if (!inside) throw new Error('no dialog');
    const down = new MouseEvent('pointerdown', { bubbles: true, cancelable: true });
    const up = new MouseEvent('click', { bubbles: true, cancelable: true });
    inside.dispatchEvent(down);
    inside.dispatchEvent(up);
    expect(down.defaultPrevented).toBe(false);
    expect(up.defaultPrevented).toBe(false);
  });

  it('reports a click outside the panel, but not one inside or a drag that ends outside', () => {
    const outside = dialog();
    const inside = document.querySelector('.inside');
    if (!outside || !inside) throw new Error('no dialog');
    press(inside);
    click(inside);
    press(inside);
    click(outside);
    expect(fixture.componentInstance.dismissals()).toBe(0);
    press(outside);
    click(outside);
    expect(fixture.componentInstance.dismissals()).toBe(1);
  });

  it('opens again when the browser closes it and the owner has not, and tells the owner', async () => {
    const closeByBrowser = () => {
      const element = dialog();
      if (!element) throw new Error('no dialog');
      element.removeAttribute('open'); // (which is what close() does, less the event it sends later)
      element.dispatchEvent(new Event('close'));
    };
    closeByBrowser();
    expect(dialog()?.open).toBe(true);
    expect(fixture.componentInstance.dismissals()).toBe(1);
    // as often as it happens
    closeByBrowser();
    expect(dialog()?.open).toBe(true);
    expect(fixture.componentInstance.dismissals()).toBe(2);

    // closed by its owner, it stays closed: the close that follows is not answered
    const element = dialog();
    fixture.componentInstance.open.set(false);
    await settle();
    element?.dispatchEvent(new Event('close'));
    expect(document.querySelector('app-modal')).toBeNull();
    expect(fixture.componentInstance.dismissals()).toBe(2);
  });
});
