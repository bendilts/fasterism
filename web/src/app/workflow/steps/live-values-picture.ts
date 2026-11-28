import { Component, inject } from '@angular/core';
import { resized } from '@fasterism/shared/picture/stretch';
import type { PictureStatistics, PictureValues } from '@fasterism/shared/picture/values';
import { ImageHealthTags } from '../image-health';
import { isLiveAddress } from './live-arriving';
import { LIVE_PICTURE_STYLES, LIVE_PICTURE_TEMPLATE, LivePictureBase, type LoadedPictures } from './live-picture';
import { cropBox, type Crop } from './picture-crop';
import { MOST_CROP_SAMPLES, regionStep } from '@fasterism/shared/picture/regionstatistics';
import type { Placement } from '@fasterism/shared/tool/flatten';
import { PictureData } from './picture-values';
import { canShare, shareValues } from './sketch/shared-memory';

/** The real values of the image a picture is of, at its full size (or of the part zoomed in on), and what is known of the whole image. */
export interface ValuedPicture {
  readonly values: PictureValues;
  readonly statistics: PictureStatistics;
  /**
   * Where its pixels are in the whole image, for a part of it (a picture zoomed in: every `step`-th pixel from
   * `left`, `top`); none for the whole image. What a step reads of the whole image (Flatten large scales' blocks)
   * is placed by it.
   */
  readonly place?: Placement;
}

/**
 * A live picture worked out from the real values of the images (picture-values.ts), every pixel of them at
 * their full size: for a sketch of what a step does, which needs the values as they are (a linear image too)
 * and shows them through the screen stretch, last, as the engine's own pictures are. `urls` are the addresses of the
 * pictures, as PreviewedStep.arriving gives them, and `read` gets a ValuedPicture for each:
 *
 *     <app-live-values-picture [urls]="[url()]" [read]="read" [draw]="draw()" hint="…" held="Without the stretch." />
 *
 * The drawing is the sketch engine's (sketch/sketcher.ts): the step's arithmetic on every pixel, on the
 * workers, averaged down to the size of the picture (the canvas is of the size of the image's reduced
 * picture, not of the image).
 *
 * The values of all the pictures are brought to the size of the first, which the drawing has too. A picture
 * from before the values were kept has none: the step before has to be generated again, and that is said.
 */
@Component({
  selector: 'app-live-values-picture',
  imports: [ImageHealthTags],
  styles: LIVE_PICTURE_STYLES,
  template: LIVE_PICTURE_TEMPLATE,
})
export class LiveValuesPicture<T> extends LivePictureBase<ValuedPicture, T> {
  private readonly data = inject(PictureData);

  protected override unavailable(): string {
    if (this.urls().some(isLiveAddress))
      return 'The image arriving could not be worked out live from the steps before this one: generate them to see why.';
    const [one, more] = this.urls().length === 1 ? ['image', 'step before'] : ['images', 'steps before'];
    return `The values of the input ${one} are not there: generate the ${more} again.`;
  }

  protected async pictureData(
    urls: readonly string[],
    _abort: AbortSignal,
    crop: Crop | undefined,
  ): Promise<LoadedPictures<ValuedPicture>> {
    // (the whole image, or a part of it, at its full size; the statistics are the whole image's either way, as
    // the screen stretch and whatever a sketch reads of the whole are)
    // (where a part's pixels are in the whole image, as the server cut them: every step-th from its corner; asked
    // alongside the part, and none where the image's size is not had)
    const placed: Promise<Placement | undefined> = crop
      ? this.data.size(urls[0] ?? '').then(
          (whole) => {
            const box = cropBox(crop, whole.width, whole.height);
            return { left: box.left, top: box.top, step: regionStep(box, MOST_CROP_SAMPLES) };
          },
          () => undefined,
        )
      : Promise.resolve(undefined);
    const pictures = await Promise.all(
      urls.map(async (url) => {
        const [values, statistics] = await Promise.all([
          crop ? this.data.crop(url, crop) : this.data.whole(url),
          this.data.statistics(url),
        ]);
        return { values, statistics };
      }),
    );
    const [first] = pictures;
    if (!first) throw new Error('no picture to read');
    const { width, height } = first.values;
    const place = await placed;
    // (one brought to another size is a copy, put where the workers can read it as the others are)
    const sized = (values: PictureValues): PictureValues => {
      if (values.width === width && values.height === height) return values;
      const copy = resized(values, width, height);
      return canShare() ? shareValues(copy) : copy;
    };
    return {
      width,
      height,
      pictures: pictures.map((picture) => ({ ...picture, values: sized(picture.values), ...(place ? { place } : {}) })),
    };
  }
}
