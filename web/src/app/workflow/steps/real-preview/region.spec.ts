import { centredOn, drawnBox, movedBox, sameBox } from './region';

const IMAGE = { width: 6000, height: 4000 };
const BOX = { left: 1000, top: 1000, right: 1512, bottom: 1512 };

describe('the rectangle of a real preview', () => {
  it('is moved as far as the image goes', () => {
    expect(movedBox(BOX, 100, -50, IMAGE)).toEqual({ left: 1100, top: 950, right: 1612, bottom: 1462 });
    expect(movedBox(BOX, -5000, -5000, IMAGE)).toEqual({ left: 0, top: 0, right: 512, bottom: 512 });
    expect(movedBox(BOX, 9000, 9000, IMAGE)).toEqual({ left: 5488, top: 3488, right: 6000, bottom: 4000 });
    // whole pixels
    expect(movedBox(BOX, 0.6, 0.4, IMAGE)).toEqual({ left: 1001, top: 1000, right: 1513, bottom: 1512 });
  });

  it('is put with its middle where the image was clicked, at the size it has', () => {
    expect(centredOn(BOX, 3000, 2000, IMAGE)).toEqual({ left: 2744, top: 1744, right: 3256, bottom: 2256 });
    expect(centredOn(BOX, 10, 3990, IMAGE)).toEqual({ left: 0, top: 3488, right: 512, bottom: 4000 });
  });

  it('is drawn from one point to another, and is then one that can be previewed', () => {
    expect(drawnBox({ x: 100, y: 200 }, { x: 700, y: 500 }, IMAGE)).toEqual({ left: 100, top: 200, right: 700, bottom: 500 });
    expect(drawnBox({ x: 700, y: 500 }, { x: 100, y: 200 }, IMAGE)).toEqual({ left: 100, top: 200, right: 700, bottom: 500 });
    // too small to be a preview: it grows about its middle
    expect(drawnBox({ x: 1000, y: 1000 }, { x: 1002, y: 1002 }, IMAGE)).toEqual({ left: 985, top: 985, right: 1017, bottom: 1017 });
  });

  it('is the same as another with the same edges', () => {
    expect(sameBox(BOX, { ...BOX })).toBe(true);
    expect(sameBox(BOX, { ...BOX, right: 1500 })).toBe(false);
    expect(sameBox(undefined, undefined)).toBe(true);
    expect(sameBox(BOX, undefined)).toBe(false);
  });
});
