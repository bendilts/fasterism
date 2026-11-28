import { keepWheelForScrolling } from './wheel';

describe('the wheel over a control', () => {
  let stop: () => void;
  let scroller: HTMLElement;
  let scrolled: ScrollToOptions[];

  /** An element of the page inside something that scrolls down (800 pixels of it in 200), which starts at `top`. */
  function inScroller<T extends HTMLElement>(element: T, top = 100): T {
    Object.defineProperties(scroller, {
      scrollHeight: { value: 800, configurable: true },
      clientHeight: { value: 200, configurable: true },
      scrollTop: { value: top, configurable: true },
    });
    scroller.append(element);
    return element;
  }

  function input(type: string): HTMLInputElement {
    const element = document.createElement('input');
    element.type = type;
    return inScroller(element);
  }

  function wheel(target: Element, init: WheelEventInit = {}): WheelEvent {
    const event = new WheelEvent('wheel', { deltaY: 30, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
  }

  beforeEach(() => {
    scroller = document.createElement('div');
    scroller.style.overflowY = 'auto';
    scrolled = [];
    scroller.scrollBy = (options?: ScrollToOptions | number) => {
      if (typeof options === 'object') scrolled.push(options);
    };
    document.body.append(scroller);
    stop = keepWheelForScrolling();
  });

  afterEach(() => {
    stop();
    scroller.remove();
  });

  it('scrolls what a number box with the focus is in, and leaves the box alone', () => {
    const box = input('number');
    box.focus();
    expect(wheel(box).defaultPrevented).toBe(true);
    expect(scrolled).toEqual([{ top: 30, behavior: 'instant' }]);
  });

  it('leaves a number box without the focus to the browser, which scrolls over it', () => {
    expect(wheel(input('number')).defaultPrevented).toBe(false);
    expect(scrolled).toEqual([]);
  });

  it('takes the wheel from a slider and from a list, focused or not', () => {
    expect(wheel(input('range')).defaultPrevented).toBe(true);
    expect(wheel(inScroller(document.createElement('select'))).defaultPrevented).toBe(true);
    expect(scrolled).toHaveLength(2);
  });

  it('leaves everything else alone', () => {
    expect(wheel(input('text')).defaultPrevented).toBe(false);
    expect(wheel(inScroller(document.createElement('div'))).defaultPrevented).toBe(false);
    expect(scrolled).toEqual([]);
  });

  it('leaves a zoom (Ctrl or Cmd, which is what a pinch is) to the canvas', () => {
    const slider = input('range');
    expect(wheel(slider, { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(wheel(slider, { metaKey: true }).defaultPrevented).toBe(false);
  });

  it('scrolls nothing that is at its end, and still does not set the value', () => {
    const slider = inScroller(input('range'), 600);
    expect(wheel(slider).defaultPrevented).toBe(true);
    expect(scrolled).toEqual([]);
    wheel(slider, { deltaY: -30 });
    expect(scrolled).toEqual([{ top: -30, behavior: 'instant' }]);
  });

  it('counts a line of a mouse wheel as 16 pixels', () => {
    wheel(input('range'), { deltaY: 3, deltaMode: WheelEvent.DOM_DELTA_LINE });
    expect(scrolled).toEqual([{ top: 48, behavior: 'instant' }]);
  });

  it('stops when it is told to', () => {
    stop();
    expect(wheel(input('range')).defaultPrevented).toBe(false);
  });
});
