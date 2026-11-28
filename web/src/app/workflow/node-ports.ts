import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import type { NodeId, OutputPortId } from '@fasterism/shared/workflow/ids';
import type { InputPort, OutputPort } from '@fasterism/shared/tool/definition';
import type { StepPorts } from '@fasterism/shared/workflow/ports';
import type { StepCarried } from './canvas';
import { Linking } from './linking';
import { portKey } from './routing/route';

/**
 * The ports of a step: its inputs down the left edge and its outputs down the right, each a dot on the edge
 * with its name. An output's dot is where a line starts; while a line is being dragged, every port shows what
 * the line could do there. A port that carries a set has a ring round its dot (a mappable input, which may, a
 * dashed one while it does not). A port of which it is known which filters' images it carries
 * (`carried`) has their names in its dot ("S", or "SHO" after a combination), which is then as long as they are. The dot is a button, so that the keyboard reaches it too: Enter or Space on it does
 * what a click and a drag do with the pointer (`activate`; what that is, is the editor's business).
 */
@Component({
  selector: 'app-node-ports',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './node-ports.scss',
  templateUrl: './node-ports.html',
})
export class NodePorts {
  readonly nodeId = input.required<NodeId>();
  readonly ports = input.required<StepPorts>();
  /** Which of the user's filters what each port carries was taken through, by port (shared/src/workflow/carried.ts); undefined if none is known. */
  readonly carried = input<StepCarried>();
  /** What the step is called: the ports say whose they are where that is not seen. */
  readonly name = input('');
  /** The step is run over a set (shared/src/workflow/kinds.ts): its outputs are sets, one file for each file of it. */
  readonly mapped = input(false);
  /** An output's dot was used from the keyboard: which port, and the dot itself. */
  readonly activate = output<{ readonly port: OutputPortId; readonly handle: HTMLElement }>();

  private readonly linking = inject(Linking);

  /**
   * While a line is being dragged: what each of this step's ports is to it. `eligible`: the line may end on
   * it; `target`: it would end on it if dropped now; `blocked`: it is over it but may not end there.
   */
  protected readonly link = computed(() => {
    const drag = this.linking.drag();
    if (!drag?.dragging) return undefined;
    const id = this.nodeId();
    const at = (port: string) => drag.targets.get(portKey(id, port));
    const hover = (port: string) => drag.hover === portKey(id, port);
    return {
      anchor: drag.anchor.ref.node === id ? drag.anchor.ref.port : undefined,
      eligible: (port: string) => at(port)?.issue === undefined && at(port) !== undefined,
      target: (port: string) => hover(port) && at(port) !== undefined && at(port)?.issue === undefined,
      // a target the line may end on, with a warning (the editor says it, next to the pointer)
      warned: (port: string) => hover(port) && at(port)?.issue === undefined && at(port)?.warning !== undefined,
      // also a port of the wrong kind (an output, for a line looking for an input), which is no target at all
      blocked: (port: string) => hover(port) && (at(port) === undefined || at(port)?.issue !== undefined),
    };
  });

  /**
   * What an input takes, when pointed at. A mappable one takes one file or a set, on any number of lines, and
   * is a set (with its ring) while one arrives, which more than one line is; until then its ring is dashed.
   */
  protected inputTitle(port: InputPort): string {
    const kind =
      port.mappable !== true
        ? port.kind === 'fileset'
          ? 'Set of files'
          : 'One file'
        : port.kind === 'fileset'
          ? 'Set of files: the step is run on each'
          : 'One file, or several lines or a set of files to run the step on each of';
    return kind + (port.optional ? ', optional' : '') + this.through(this.carried()?.inputs[port.id]);
  }

  /** What an output gives, when pointed at. */
  protected outputTitle(port: OutputPort): string {
    const kind =
      port.kind !== 'fileset' ? 'One file' : this.mapped() ? 'Set of files: one for each file the step is run on' : 'Set of files';
    return kind + this.through(this.carried()?.outputs[port.id]);
  }

  /** What is written in a port's dot: the names of the filters it carries, one after the other ("SHO"); nothing where none is known. */
  protected written(filters: readonly string[] | undefined): string {
    return filters?.join('') ?? '';
  }

  /** The end of a port's title that says which filters what it carries was taken through. */
  private through(filters: readonly string[] | undefined): string {
    if (!filters || filters.length === 0) return '';
    if (filters.length === 1) return `. Taken through the filter ${filters[0]}`;
    return `. Made of what was taken through the filters ${filters.slice(0, -1).join(', ')} and ${filters.at(-1)}`;
  }

  /**
   * The pointer went down on an output's dot: the start of a line. The editor follows the pointer from here
   * (a drag ends on an input port; a click offers a step to add after this one).
   */
  protected startLink(port: OutputPortId, event: PointerEvent): void {
    // (a second finger starts nothing: it is not the primary pointer of its kind)
    if (event.button !== 0 || event.isPrimary === false || !(event.currentTarget instanceof HTMLElement)) return;
    event.preventDefault(); // no text selection while dragging
    this.linking.begin(
      { side: 'output', ref: { node: this.nodeId(), port } },
      { x: event.clientX, y: event.clientY },
      { handle: event.currentTarget, pointerId: event.pointerId },
    );
  }

  /**
   * A click on an output's dot that no pointer made (`detail` counts the presses of a pointer's button: none
   * for Enter or Space on the button, or for assistive technology): the keyboard's way of starting a line.
   * A click of the pointer is what the editor makes of the press and the release, and is not answered here again.
   */
  protected clicked(port: OutputPortId, event: MouseEvent): void {
    if (event.detail === 0 && event.currentTarget instanceof HTMLElement) this.activate.emit({ port, handle: event.currentTarget });
  }
}
