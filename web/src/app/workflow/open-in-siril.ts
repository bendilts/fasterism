import { Injectable, signal } from '@angular/core';
import { isPictureOpened, type PictureOpenRequest } from '@fasterism/shared/generation';
import { apiPost, errorMessage } from '../api';

/** What the dialog says about its image's trip to Siril, beside its "Open in Siril" button. */
export interface OpenNote {
  /** `working`: on its way there; `open`: Siril shows it; `error`: something did not work. */
  readonly kind: 'working' | 'open' | 'error';
  readonly text: string;
}

/**
 * "Open in Siril": the image a picture shown large is of (PictureModal), shown in Siril itself, the application
 * with its windows, to look at closely or to try things on by hand.
 *
 * `open` asks the server for it (POST /api/pictures/open) with the picture's id, the content hash of the image:
 * the file is already there, in the cache or among the user's own frames, so nothing is generated. Nothing
 * comes back from Siril: what is found out there is set on the steps here, by hand.
 *
 * What there is to say about it is a note by picture, shown beside the button until the next one replaces it.
 * How the images are looked at, like the selection: no part of the workflow.
 */
@Injectable({ providedIn: 'root' })
export class OpenInSiril {
  readonly #notes = signal<ReadonlyMap<string, OpenNote>>(new Map());

  /** What there is to say of the picture with this id, if anything. */
  note(picture: string): OpenNote | undefined {
    return this.#notes().get(picture);
  }

  private say(picture: string, note: OpenNote): void {
    this.#notes.update((notes) => new Map(notes).set(picture, note));
  }

  /** Shows the image the picture with this id is of in Siril. */
  async open(picture: string): Promise<void> {
    if (this.#notes().get(picture)?.kind === 'working') return;
    this.say(picture, { kind: 'working', text: 'Opening Siril…' });
    try {
      const request: PictureOpenRequest = { picture };
      const opened = await apiPost(isPictureOpened, '/api/pictures/open', request);
      this.say(picture, {
        kind: 'open',
        text: `Siril shows ${opened.name}. Nothing comes back from Siril: set here what you settle on there.`,
      });
    } catch (err) {
      this.say(picture, { kind: 'error', text: errorMessage(err) });
    }
  }
}
