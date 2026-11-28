import { computed, DestroyRef, effect, inject, Injectable, signal, type WritableSignal } from '@angular/core';

/** What a part of a step would show besides, were the step shown whole. */
export interface More {
  /** How many settings that are not shown now. */
  readonly settings: number;
  /** How many of those are not at their default. */
  readonly changed: number;
  /** There is something that is no setting (a text folded away). */
  readonly other: boolean;
}

/**
 * Whether a step is shown whole, and what there would be to show: one state for the whole step, which its
 * frame (NodeFrame) owns and everything in it goes by. A step shows what fits in its rows and, of a long list of
 * settings, the ones that matter most; shown whole, it is as tall as all of it, over whatever is below, with
 * every setting under its heading, until another step is selected. There is one button for that, the frame's, at
 * the step's lower edge: a body has none of its own, and tells the frame what it holds back (`offerMore`), so
 * that the button is there and says how much. So nothing in a step expands inside something that expands.
 */
@Injectable()
export class StepExpansion {
  /** The step is shown whole. */
  readonly expanded = signal(false);
  readonly #offers = signal<ReadonlyMap<object, More>>(new Map());
  /** What the parts of the step hold back between them. */
  readonly more = computed((): More => {
    let [settings, changed, other] = [0, 0, false];
    for (const offer of this.#offers().values()) {
      settings += offer.settings;
      changed += offer.changed;
      other ||= offer.other;
    }
    return { settings, changed, other };
  });

  /** Says what one part of the step (`key`) holds back; undefined, that it is gone. */
  offer(key: object, more: More | undefined): void {
    const before = this.#offers().get(key);
    if (before?.settings === more?.settings && before?.changed === more?.changed && before?.other === more?.other) return;
    const offers = new Map(this.#offers());
    if (more) offers.set(key, more);
    else offers.delete(key);
    this.#offers.set(offers);
  }
}

/**
 * For a part of a step that holds something back (to be called where it is made, a field of its class): whether
 * the step is shown whole, which is the frame's to say where there is a frame, and the part's own where it is
 * shown by itself; and whether there is a frame, whose button is then the one there is.
 */
export function stepExpanded(): { readonly expanded: WritableSignal<boolean>; readonly framed: boolean } {
  const expansion = inject(StepExpansion, { optional: true });
  return { expanded: expansion?.expanded ?? signal(false), framed: expansion !== null };
}

/** Tells the frame of the step what this part of it holds back, for as long as the part is there (to be called where it is made). */
export function offerMore(settings: () => number, changed: () => number = () => 0, other: () => boolean = () => false): void {
  const expansion = inject(StepExpansion, { optional: true });
  if (!expansion) return;
  const key = {};
  effect(() => expansion.offer(key, { settings: settings(), changed: changed(), other: other() }));
  inject(DestroyRef).onDestroy(() => expansion.offer(key, undefined));
}
