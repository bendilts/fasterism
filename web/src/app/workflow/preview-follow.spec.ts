import { FOLLOW_MARGIN, followedOffset, followScrolling } from './preview-follow';

/** A box that answers getBoundingClientRect as laid out: jsdom lays nothing out. */
const at = (element: HTMLElement, box: () => { top: number; height: number }): void => {
  Object.defineProperty(element, 'getBoundingClientRect', {
    configurable: true,
    value: () => {
      const { top, height } = box();
      return { top, bottom: top + height, height, left: 0, right: 100, width: 100, x: 0, y: top, toJSON: () => ({}) };
    },
  });
};

describe('a preview that follows the canvas up and down', () => {
  it('stays at the step’s top while that is in sight, slides down beside it as it scrolls away, and stops at its bottom', () => {
    const frame = { top: 100, bottom: 2100 };
    // the window's top above the step: the preview at the step's top
    expect(followedOffset(frame, 600, 0, 1)).toBe(0);
    // scrolled 500 px into the step: the preview's top just inside the window
    expect(followedOffset({ top: -400, bottom: 1600 }, 600, 0, 1)).toBe(400 + FOLLOW_MARGIN);
    // nearly at the step's bottom: the preview's bottom stays at the step's
    expect(followedOffset({ top: -1800, bottom: 200 }, 600, 0, 1)).toBe(2000 - 600);
    // a preview taller than its step stays at its top
    expect(followedOffset({ top: -100, bottom: 200 }, 600, 0, 1)).toBe(0);
    // the window's top is the canvas's, not the page's
    expect(followedOffset({ top: 50, bottom: 2050 }, 600, 150, 1)).toBe(100 + FOLLOW_MARGIN);
  });

  it('measures on the screen and places in the zoomed grid', () => {
    // at 50%, 400 screen pixels into the step are 800 of its own
    expect(followedOffset({ top: -400, bottom: 600 }, 300, 0, 0.5)).toBe((400 + FOLLOW_MARGIN) / 0.5);
  });

  it('moves the preview as the canvas scrolls, once a frame, and lets it go when stopped', () => {
    const scroller = document.createElement('div');
    scroller.className = 'scroller';
    const frame = document.createElement('div');
    const preview = document.createElement('aside');
    frame.append(preview);
    scroller.append(frame);
    document.body.append(scroller);
    let scrolled = 0;
    at(scroller, () => ({ top: 40, height: 800 }));
    at(frame, () => ({ top: 140 - scrolled, height: 3000 }));
    at(preview, () => ({ top: 0, height: 700 }));
    const frames: FrameRequestCallback[] = [];
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => frames.push(callback));
    const flush = () => frames.splice(0).forEach((callback) => callback(0));
    try {
      const stop = followScrolling(preview);
      flush();
      expect(preview.style.top).toBe('0px');
      scrolled = 1000;
      scroller.dispatchEvent(new Event('scroll'));
      scroller.dispatchEvent(new Event('scroll'));
      expect(frames.length).toBe(1);
      flush();
      // (the step's top 860 px above the canvas's)
      expect(preview.style.top).toBe(`${900 + FOLLOW_MARGIN}px`);
      stop();
      expect(preview.style.top).toBe('');
      scroller.dispatchEvent(new Event('scroll'));
      expect(frames.length).toBe(0);
    } finally {
      raf.mockRestore();
      scroller.remove();
    }
  });
});
