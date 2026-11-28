import { Component, effect, input, signal, type Signal } from '@angular/core';
import { isPictureSize, pictureSizeUrl, type PictureSize } from '@fasterism/shared/generation';
import { apiGet } from '../../../api';

/** The size of an image whose picture is being shown, once it has been asked for: `unknown` if the server does not have it. */
export type ArrivingSize = PictureSize | 'unknown' | undefined;

/**
 * The size of the image a picture is of, for a step that marks on that picture what it keeps (the crop steps):
 * asked of the server when there is a picture to show (`url`) and again when it is another one. `changed` is
 * called each time the picture is another, before its size is known: what was being drawn on the one before
 * is then nothing. To be called where an effect can be made (a constructor, a field initialiser).
 */
export function arrivingSize(url: () => string | undefined, changed: () => void = () => undefined): Signal<ArrivingSize> {
  const size = signal<ArrivingSize>(undefined);
  effect((onCleanup) => {
    const picture = url();
    size.set(undefined);
    changed();
    if (picture === undefined) return;
    let current = true;
    onCleanup(() => (current = false));
    apiGet(isPictureSize, pictureSizeUrl(picture)).then(
      (found) => {
        if (current) size.set(found.width >= 1 && found.height >= 1 ? found : 'unknown');
      },
      () => {
        if (current) size.set('unknown');
      },
    );
  });
  return size.asReadonly();
}

/** What a step that marks on the picture of the image arriving what it keeps says while that picture, or the size of the image, is not there. */
@Component({
  selector: 'app-crop-waiting',
  styles: `
    :host {
      display: contents;
    }
    /* (as a remark in a step's preview is: the styles of the step do not reach in here) */
    p {
      margin: 0;
      opacity: 0.7;
    }
  `,
  template: `
    @if (url() === undefined) {
      <p>
        There is no picture of the image arriving here yet. Generate the step before this one (or connect one) to choose on it what to keep.
      </p>
    } @else if (size() === 'unknown') {
      <p>
        The size of the image arriving here is not known: its picture was made before sizes were kept. Generate the step before this one
        again to choose on its picture what to keep.
      </p>
    } @else if (size() === undefined) {
      <p>Loading the picture of the input…</p>
    }
  `,
})
export class CropWaiting {
  readonly url = input.required<string | undefined>();
  readonly size = input.required<ArrivingSize>();
}
