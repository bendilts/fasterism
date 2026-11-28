import { MASK_OPACITY, MASK_RED, maskLevels, overlayLevels, overlayMask, type Picture } from './overlay';

/** A picture from its pixels, each as [red, green, blue] (opaque) or [red, green, blue, alpha]. */
function picture(width: number, height: number, pixels: readonly (readonly number[])[]): Picture {
  expect(pixels.length).toBe(width * height);
  return { width, height, data: pixels.flatMap(([r = 0, g = 0, b = 0, a = 255]) => [r, g, b, a]) };
}
const grey = (level: number): number[] => [level, level, level];
/** The pixels of what was drawn, each as [red, green, blue, alpha]. */
function drawn(target: Uint8ClampedArray): number[][] {
  const pixels: number[][] = [];
  for (let at = 0; at < target.length; at += 4) pixels.push([...target.slice(at, at + 4)]);
  return pixels;
}
function overlaid(image: Picture, mask: Picture, options?: Parameters<typeof overlayMask>[3]): number[][] {
  const target = new Uint8ClampedArray(image.width * image.height * 4);
  overlayMask(image, mask, target, options);
  return drawn(target);
}

describe('a mask laid over an image', () => {
  it('is red, at six parts in ten', () => {
    expect(MASK_RED).toEqual([255, 0, 0]);
    expect(MASK_OPACITY).toBe(0.6);
  });

  it('tints what the mask protects (black), leaves alone what it lets through (white), and mixes in proportion between', () => {
    const image = picture(4, 1, [[100, 150, 200], [100, 150, 200], [100, 150, 200], grey(0)]);
    const mask = picture(4, 1, [grey(0), grey(255), grey(51), grey(0)]);
    expect(overlaid(image, mask)).toEqual([
      // protected in full: 100 + (255 - 100) × 0.6, 150 × 0.4, 200 × 0.4
      [193, 60, 80, 255],
      // not protected at all: the image
      [100, 150, 200, 255],
      // a mask at 51 of 255 protects by four fifths: cover 0.48, so 100 + 155 × 0.48, 150 × 0.52, 200 × 0.52
      [174, 78, 104, 255],
      // and on a black sky what is protected is plainly red: 255 × 0.6
      [153, 0, 0, 255],
    ]);
  });

  it('takes the colour and how strongly it stands from the caller', () => {
    const image = picture(2, 1, [
      [100, 150, 200],
      [100, 150, 200],
    ]);
    const mask = picture(2, 1, [grey(0), grey(255)]);
    // green at a quarter: 100 × 0.75, 150 + 105 × 0.25, 200 × 0.75
    expect(overlaid(image, mask, { colour: [0, 255, 0], opacity: 0.25 })).toEqual([
      [75, 176, 150, 255],
      [100, 150, 200, 255],
    ]);
    // all of the colour, and none of it; more than all is all
    expect(overlaid(image, mask, { colour: [10, 20, 30], opacity: 1 })[0]).toEqual([10, 20, 30, 255]);
    expect(overlaid(image, mask, { colour: [10, 20, 30], opacity: 7 })[0]).toEqual([10, 20, 30, 255]);
    expect(overlaid(image, mask, { opacity: 0 })[0]).toEqual([100, 150, 200, 255]);
    expect(overlaid(image, mask, { opacity: -1 })[0]).toEqual([100, 150, 200, 255]);
  });

  it('turns round with an inverted mask: white is then what is protected', () => {
    const image = picture(3, 1, [grey(100), grey(100), grey(100)]);
    const mask = picture(3, 1, [grey(0), grey(255), grey(51)]);
    expect(overlaid(image, mask, { inverted: true })).toEqual([
      [100, 100, 100, 255],
      [193, 40, 40, 255],
      // protects by one fifth: cover 0.12, so 100 + 155 × 0.12, 100 × 0.88
      [119, 88, 88, 255],
    ]);
  });

  it('reads a coloured mask as its grey, and keeps the alpha of the image', () => {
    const image = picture(1, 1, [[100, 100, 100, 128]]);
    // (30 + 60 + 90) / 3 = 60: cover 0.6 × 195 / 255, so 100 + 155 × 0.4588, 100 × 0.5412
    expect(overlaid(image, picture(1, 1, [[30, 60, 90]]))).toEqual([[171, 54, 54, 128]]);
  });

  it('may write over the image itself', () => {
    const data = new Uint8ClampedArray([0, 0, 0, 255, 200, 200, 200, 255]);
    overlayMask({ width: 2, height: 1, data }, picture(2, 1, [grey(0), grey(255)]), data);
    expect(drawn(data)).toEqual([
      [153, 0, 0, 255],
      [200, 200, 200, 255],
    ]);
  });

  describe('with a mask of another size', () => {
    it('is stretched over the image: a smaller one covers several pixels with each of its own', () => {
      // 2 × 1 over 4 × 2: the left half black, the right half white
      const mask = picture(2, 1, [grey(0), grey(255)]);
      expect([...maskLevels(mask, 4, 2)]).toEqual([0, 0, 255, 255, 0, 0, 255, 255]);
      const image = picture(
        4,
        2,
        Array.from({ length: 8 }, () => grey(50)),
      );
      // 50 + 205 × 0.6, 50 × 0.4
      const red = [173, 20, 20, 255];
      const plain = [50, 50, 50, 255];
      expect(overlaid(image, mask)).toEqual([red, red, plain, plain, red, red, plain, plain]);
    });

    it('is reduced where it is larger: a pixel takes the mask pixel its centre falls in', () => {
      // 4 × 4 over 2 × 2: the centres of the image's pixels fall in the mask's pixels (1,1), (3,1), (1,3), (3,3)
      const levels = [0, 1, 2, 3, 10, 11, 12, 13, 20, 21, 22, 23, 30, 31, 32, 33];
      const mask = picture(4, 4, levels.map(grey));
      expect([...maskLevels(mask, 2, 2)]).toEqual([11, 13, 31, 33]);
      // and 3 × 1 over 2 × 1: centres at 0.75 and 2.25 of the mask, its first and its last pixel
      expect([...maskLevels(picture(3, 1, [grey(10), grey(20), grey(30)]), 2, 1)]).toEqual([10, 30]);
    });

    it('with other proportions is stretched each way by its own measure', () => {
      // 1 × 2 (black over white) over 3 × 2
      expect([...maskLevels(picture(1, 2, [grey(0), grey(255)]), 3, 2)]).toEqual([0, 0, 0, 255, 255, 255]);
    });

    it('that has no pixels protects everything', () => {
      expect([...maskLevels({ width: 0, height: 0, data: [] }, 2, 1)]).toEqual([0, 0]);
    });
  });

  it('lays levels a sketch has worked out itself over the image the same way', () => {
    const image = picture(2, 1, [grey(0), grey(0)]);
    const target = new Uint8ClampedArray(8);
    overlayLevels(image, [0, 255], target, { colour: [0, 0, 255], opacity: 0.2 });
    expect(drawn(target)).toEqual([
      [0, 0, 51, 255],
      [0, 0, 0, 255],
    ]);
  });
});
