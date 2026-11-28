import { TestBed } from '@angular/core/testing';
import { fakeBackend } from '../files/fake-backend';
import { EditorToolbar } from './editor-toolbar';
import { HoverHelp } from './hover-help';

describe('the Help switch of the action bar', () => {
  beforeEach(() => {
    fakeBackend(() => undefined);
    localStorage.removeItem('fasterism.hover-help');
  });
  afterEach(() => localStorage.removeItem('fasterism.hover-help'));

  const bar = async () => {
    const fixture = TestBed.createComponent(EditorToolbar);
    fixture.componentRef.setInput('zoom', 1);
    fixture.componentRef.setInput('minZoom', 0.2);
    await fixture.whenStable();
    const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button.help');
    if (!button) throw new Error('no Help button');
    return { fixture, button };
  };

  it('is on to begin with, and turns the help off and on again, remembered in the browser', async () => {
    const { fixture, button } = await bar();
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.disabled).toBe(false);
    button.click();
    await fixture.whenStable();
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(TestBed.inject(HoverHelp).on()).toBe(false);
    expect(localStorage.getItem('fasterism.hover-help')).toBe('off');
    button.click();
    await fixture.whenStable();
    expect(button.getAttribute('aria-pressed')).toBe('true');
  });

  it('starts as it was left: off, after a reload', async () => {
    localStorage.setItem('fasterism.hover-help', 'off');
    const { button } = await bar();
    expect(button.getAttribute('aria-pressed')).toBe('false');
  });
});
