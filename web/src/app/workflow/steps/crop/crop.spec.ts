import { CROP } from '@fasterism/shared/tool/siril';
import { sirilScript } from '@fasterism/shared/tool/sirilscript';
import { cropBox, marginsFor, moved, span } from './crop';

const SIZE = { width: 6000, height: 4000 };

describe('the arithmetic of the crop step', () => {
  it('reads what the margins keep, in each mode', () => {
    const margins = { leftMargin: -600, topMargin: -400, rightMargin: -1200, bottomMargin: 0 };
    expect(cropBox({ ...margins, mode: 'AbsolutePixels' }, SIZE)).toEqual({ left: 600, top: 400, right: 4800, bottom: 4000 });
    expect(cropBox({ leftMargin: -0.1, topMargin: -0.1, rightMargin: -0.2, bottomMargin: 0, mode: 'RelativeMargins' }, SIZE)).toEqual({
      left: 600,
      top: 400,
      right: 4800,
      bottom: 4000,
    });
    // fractions of the width and height unless the settings say pixels: the tool's default
    expect(cropBox({ leftMargin: -0.5, topMargin: 0, rightMargin: 0, bottomMargin: 0 }, SIZE).left).toBe(3000);
  });

  it('keeps the rectangle the step gives Siril (shared/src/tool/sirilscript.ts)', () => {
    const params = { leftMargin: -0.1234, topMargin: -0.0519, rightMargin: -0.3, bottomMargin: -0.07, mode: 'RelativeMargins' };
    const size = { width: 1001, height: 667 };
    const box = cropBox(params, size);
    const script = sirilScript(CROP, params, { connected: new Set(['in_image']), image: { ...size, channels: 3 } });
    expect(script.lines).toEqual([`crop ${box.left} ${box.top} ${box.right - box.left} ${box.bottom - box.top}`]);
  });

  it('shows a margin above zero as none, and never less than a pixel kept', () => {
    expect(cropBox({ leftMargin: 50, topMargin: 0, rightMargin: 20, bottomMargin: 0 }, SIZE)).toEqual({
      left: 0,
      top: 0,
      right: 6000,
      bottom: 4000,
    });
    expect(cropBox({ leftMargin: -9000, topMargin: 0, rightMargin: -9000, bottomMargin: 0 }, SIZE)).toEqual({
      left: 5999,
      top: 0,
      right: 6000,
      bottom: 4000,
    });
  });

  it('says a box as margins in the mode of the settings, and leaves the sides that did not move as they are', () => {
    const pixels = { leftMargin: 50, topMargin: -10.5, rightMargin: 0, bottomMargin: 0, mode: 'AbsolutePixels' };
    // the right and bottom sides moved; the left is above zero and the top is not a whole number, and both stay
    expect(marginsFor({ left: 0, top: 11, right: 5000, bottom: 3000 }, pixels, SIZE)).toEqual({
      leftMargin: 50,
      topMargin: -10.5,
      rightMargin: -1000,
      bottomMargin: -1000,
    });
    const relative = { leftMargin: 0, topMargin: 0, rightMargin: 0, bottomMargin: 0, mode: 'RelativeMargins' };
    const margins = marginsFor({ left: 600, top: 0, right: 5000, bottom: 3000 }, relative, SIZE);
    expect(margins).toEqual({ leftMargin: -0.1, topMargin: 0, rightMargin: -0.166667, bottomMargin: -0.25 });
    expect(Object.is(margins.topMargin, 0)).toBe(true);
    // and back
    expect(cropBox({ ...relative, ...margins }, SIZE)).toEqual({ left: 600, top: 0, right: 5000, bottom: 3000 });
  });

  it('keeps a dragged side and a moved box inside the image', () => {
    expect(span(100, 40, 6000)).toEqual([40, 100]);
    expect(span(100, 7000, 6000)).toEqual([100, 6000]);
    expect(span(100, 100, 6000)).toEqual([100, 101]);
    expect(span(6000, 6000, 6000)).toEqual([5999, 6000]);
    expect(moved({ left: 100, top: 100, right: 200, bottom: 200 }, -500, 50, SIZE)).toEqual({ left: 0, top: 150, right: 100, bottom: 250 });
    expect(moved({ left: 100, top: 100, right: 200, bottom: 200 }, 9000, 9000, SIZE)).toEqual({
      left: 5900,
      top: 3900,
      right: 6000,
      bottom: 4000,
    });
  });
});
