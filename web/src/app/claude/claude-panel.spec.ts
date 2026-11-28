import { TestBed } from '@angular/core/testing';
import { ClaudePanel, DEFAULT_WIDTH, MIN_WIDTH } from './claude-panel';

describe('the Claude panel', () => {
  beforeEach(() => localStorage.clear());

  it('is closed at first, and stays there, hidden, once it was opened', () => {
    const panel = TestBed.inject(ClaudePanel);
    expect(panel.open()).toBe(false);
    expect(panel.shown()).toBe(false);
    expect(panel.width()).toBe(DEFAULT_WIDTH);
    panel.toggle();
    expect(panel.open()).toBe(true);
    panel.toggle();
    expect(panel.open()).toBe(false);
    expect(panel.shown()).toBe(true); // (Claude goes on behind it)
  });

  it('is as open and as wide as it was left, after a reload', () => {
    const before = TestBed.inject(ClaudePanel);
    before.set(true);
    before.resize(700);
    TestBed.resetTestingModule();
    const after = TestBed.inject(ClaudePanel);
    expect(after.open()).toBe(true);
    expect(after.shown()).toBe(true);
    expect(after.width()).toBe(700);
  });

  it('is as wide as another tab makes its own, as it is made so', () => {
    const panel = TestBed.inject(ClaudePanel);
    window.dispatchEvent(new StorageEvent('storage', { key: 'fasterism.claude-panel-width', newValue: '640' }));
    expect(panel.width()).toBe(640);
    window.dispatchEvent(new StorageEvent('storage', { key: 'fasterism.claude-panel', newValue: '900' }));
    expect(panel.width()).toBe(640); // (not its width)
  });

  it('is never narrower than its least', () => {
    const panel = TestBed.inject(ClaudePanel);
    panel.resize(10);
    expect(panel.width()).toBe(MIN_WIDTH);
  });
});
