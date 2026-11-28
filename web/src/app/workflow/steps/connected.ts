// Whether a line ends on an input of a step, or leaves an output of it: what several step bodies ask of the
// workflow their step is in (a weight shown while its image is connected, a picture said to be missing).
import { connectedPorts } from '@fasterism/shared/tool/layout';

/** Whether a line ends on (or leaves) this port of this step in `workflow`; false where there is no workflow. */
export function isConnected(
  workflow: { readonly graph: { readonly edges: Parameters<typeof connectedPorts>[0] } } | undefined,
  node: string,
  port: string,
): boolean {
  return connectedPorts(workflow?.graph.edges, node).has(port);
}
