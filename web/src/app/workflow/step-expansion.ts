import { inject, Injectable, signal, type WritableSignal } from '@angular/core';

/**
 * Whether a step is shown whole: one state for the whole step, which its frame (NodeFrame) owns. A step's body
 * lists everything it has, and the frame shows of it what fits in the step's rows; shown whole, the step is as
 * tall as all of it, over whatever is below, until another step is selected. There is one button for that, the
 * frame's, at the step's lower edge, and it is there only while something is cut off: a body holds nothing back
 * and has no button of its own, so nothing in a step expands inside something that expands.
 */
@Injectable()
export class StepExpansion {
  /** The step is shown whole. */
  readonly expanded = signal(false);
}

/**
 * For a part of a step that is different while the step is shown whole (to be called where it is made, a field
 * of its class): the frame's state where there is a frame, and one of the part's own where it is shown by itself.
 */
export function stepExpanded(): WritableSignal<boolean> {
  return inject(StepExpansion, { optional: true })?.expanded ?? signal(false);
}
