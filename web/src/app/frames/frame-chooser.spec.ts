import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { FrameList } from '@fasterism/shared/generation';
import { FrameChooser, frameHash } from './frame-chooser';

type Frame = FrameList['frames'][number];

@Component({
  imports: [FrameChooser],
  template: `<app-frame-chooser label="Previewed on" [frames]="frames()" [chosen]="chosen()" (chosenChange)="changed($event)" />`,
})
class Owner {
  readonly frames = signal<readonly Frame[]>(
    ['a', 'b', 'c'].map((hash) => ({ name: `${hash}.fit`, picture: `/api/frames/kept/out_files/${hash}`, hash })),
  );
  readonly chosen = signal<string | undefined>(undefined);
  readonly told: string[] = [];
  changed(hash: string): void {
    this.told.push(hash);
    this.chosen.set(hash);
  }
}

describe('the frame chooser', () => {
  let fixture: ComponentFixture<Owner>;
  let owner: Owner;

  const element = () => fixture.nativeElement as HTMLElement;
  const select = () => element().querySelector('select') as HTMLSelectElement;
  const button = (label: string) => element().querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;
  const shown = () => select().selectedOptions[0]?.textContent.trim();
  const settle = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [Owner] }).compileComponents();
    fixture = TestBed.createComponent(Owner);
    owner = fixture.componentInstance;
    await settle();
  });

  it('lists the frames by position and name, the first chosen when none is', () => {
    expect([...select().options].map((option) => option.textContent.trim())).toEqual([
      '1 of 3 · a.fit',
      '2 of 3 · b.fit',
      '3 of 3 · c.fit',
    ]);
    expect(shown()).toBe('1 of 3 · a.fit');
    expect(element().querySelector('.label')?.textContent.trim()).toBe('Previewed on');
    expect(select().getAttribute('aria-labelledby')).toBe(element().querySelector('.label')?.id);
  });

  it('tells the owner of a frame chosen in the list, by its content hash, and shows what the owner chose', async () => {
    select().value = '2';
    select().dispatchEvent(new Event('change'));
    await settle();
    expect(owner.told).toEqual(['c']);
    expect(shown()).toBe('3 of 3 · c.fit');
    // the choice is the owner's: one it makes otherwise is shown
    owner.chosen.set('b');
    await settle();
    expect(shown()).toBe('2 of 3 · b.fit');
  });

  it('goes to the frame before and after, the buttons disabled (never hidden) at the ends', async () => {
    expect(button('Previous frame').disabled).toBe(true);
    expect(button('Next frame').disabled).toBe(false);
    button('Next frame').click();
    await settle();
    button('Next frame').click();
    await settle();
    expect(owner.told).toEqual(['b', 'c']);
    expect(button('Next frame').disabled).toBe(true);
    expect(button('Previous frame').disabled).toBe(false);
    button('Previous frame').click();
    await settle();
    expect(owner.told).toEqual(['b', 'c', 'b']);
    expect(element().querySelectorAll('[data-icon="chevron_left"], [data-icon="chevron_right"]').length).toBe(2);
  });

  it('takes a chosen frame that is not among the frames for the first, and a single frame leaves nothing to choose', async () => {
    owner.chosen.set('gone');
    await settle();
    expect(shown()).toBe('1 of 3 · a.fit');
    owner.frames.set([{ name: 'only.fit', picture: '/api/frames/kept/out_files/only', hash: 'only' }]);
    await settle();
    expect(select().disabled).toBe(true);
    expect(button('Previous frame').disabled).toBe(true);
    expect(button('Next frame').disabled).toBe(true);
    expect(owner.told).toEqual([]);
  });

  it('knows a frame without its hash by the address of its picture', () => {
    expect(frameHash({ name: 'a.fit', picture: '/api/frames/kept/out_files/a%2Fb' })).toBe('a/b');
    expect(frameHash({ name: 'a.fit', picture: '/x/y', hash: 'h' })).toBe('h');
  });
});
