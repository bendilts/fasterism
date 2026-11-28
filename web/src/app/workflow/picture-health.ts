import { Injectable, signal, type Signal, type WritableSignal } from '@angular/core';
import { isImageHealth, pictureHealthUrl, type ImageHealth } from '@fasterism/shared/picture/health';
import { apiGet } from '../api';

/** How many pictures' health is kept at the most: the ones asked for last. Each is a few numbers. */
const KEPT = 2000;

/**
 * The health of the images the pictures on the steps are of (shared/src/picture/health.ts: how much of each is
 * blown and crushed, where its sky and its subject sit), as the server works it out from what it keeps beside a
 * picture (pictureHealthUrl): asked for once for a picture, when a step first shows it, and kept, since what a
 * picture's address gives never changes. What the tag on a step's picture and the row beside the picture shown
 * large say (node-frame.ts).
 */
@Injectable({ providedIn: 'root' })
export class PictureHealth {
  private readonly kept = new Map<string, WritableSignal<ImageHealth | undefined>>();

  /**
   * The health of the image the picture at `picture` (previewUrl) is of: undefined until it has come, and for
   * good where there is none (a picture from before the values were kept, an image that is no picture of ours).
   */
  of(picture: string): Signal<ImageHealth | undefined> {
    const found = this.kept.get(picture);
    if (found) {
      // the most recently asked for last
      this.kept.delete(picture);
      this.kept.set(picture, found);
      return found;
    }
    const health = signal<ImageHealth | undefined>(undefined);
    this.kept.set(picture, health);
    for (const oldest of this.kept.keys()) {
      if (this.kept.size <= KEPT) break;
      this.kept.delete(oldest);
    }
    if (picture.startsWith('/api/pictures/')) {
      apiGet(isImageHealth, pictureHealthUrl(picture)).then(
        (got) => health.set(got),
        () => undefined, // none to be had: nothing is said
      );
    }
    return health;
  }
}
