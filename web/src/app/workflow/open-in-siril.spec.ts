import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { fakeBackend, type FakeRequest } from '../files/fake-backend';
import { PictureModal } from '../modal/picture-modal';

@Component({
  imports: [PictureModal],
  template: `<app-picture-modal src="/large.jpg" label="Stretch: Image" [image]="image()" />`,
})
class Owner {
  readonly image = signal<string | undefined>('a'.repeat(64));
}

describe('Open in Siril', () => {
  let fixture: ComponentFixture<Owner>;
  let requests: FakeRequest[];
  let answer: { status?: number; body: unknown };

  const settle = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  /** The request to the backend has come back and is on screen. */
  const answered = async () => {
    for (let turn = 0; turn < 20 && (note()?.textContent ?? 'Opening Siril').includes('Opening Siril'); turn++) {
      await new Promise((resolve) => setTimeout(resolve));
      await settle();
    }
  };
  const open = () => document.querySelector<HTMLButtonElement>('button.siril');
  const note = () => document.querySelector('.view header .state');

  beforeEach(async () => {
    answer = { body: { name: 'l1.fit' } };
    requests = fakeBackend((request) => (request.path === '/api/pictures/open' ? answer : undefined));
    fixture = TestBed.createComponent(Owner);
    await settle();
  });
  afterEach(() => fixture.destroy());

  it('is offered in the dialog where the owner names the image the picture is of', async () => {
    expect(open()?.textContent?.trim()).toBe('Open in Siril');
    expect(note()).toBeNull();
    fixture.componentInstance.image.set(undefined);
    await settle();
    expect(open()).toBeNull();
  });

  it('asks the server to show that image, and says that nothing comes back', async () => {
    open()!.click();
    await settle();
    expect(note()?.textContent).toContain('Opening Siril');
    expect(open()!.disabled).toBe(true);
    await answered();
    const sent = requests.filter((request) => request.path === '/api/pictures/open');
    expect(sent.length).toBe(1);
    expect(sent[0]?.body).toEqual({ picture: 'a'.repeat(64) });
    expect(note()?.textContent).toContain('Siril shows l1.fit.');
    expect(note()?.textContent).toContain('Nothing comes back from Siril');
    expect(note()?.getAttribute('role')).toBe('status');
    expect(open()!.disabled).toBe(false);
  });

  it('says why when the image could not be shown', async () => {
    answer = { status: 404, body: { error: 'The image of this picture is no longer kept: generate the step again' } };
    open()!.click();
    await answered();
    expect(note()?.textContent?.trim()).toBe('The image of this picture is no longer kept: generate the step again');
    expect(note()?.classList.contains('failed')).toBe(true);
    expect(note()?.getAttribute('role')).toBe('alert');
    expect(open()!.disabled).toBe(false);
  });
});
