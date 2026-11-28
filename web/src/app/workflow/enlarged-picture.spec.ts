import type { Edge } from '@fasterism/shared/workflow/graph';
import type { InputPortId, NodeId, OutputPortId } from '@fasterism/shared/workflow/ids';
import type { StepPorts } from '@fasterism/shared/workflow/ports';
import { neighbourWithPicture, type PictureNeighbourhood } from './enlarged-picture';

const node = (n: number): NodeId => `node_${n}` as NodeId;
const line = (from: number, out: string, to: number, into: string): Edge => ({
  from: { node: node(from), port: out as OutputPortId },
  to: { node: node(to), port: into as InputPortId },
});
const ports = (inputs: readonly string[], outputs: readonly string[]): StepPorts =>
  ({ inputs: inputs.map((id) => ({ id })), outputs: outputs.map((id) => ({ id })) }) as unknown as StepPorts;

describe('neighbourWithPicture', () => {
  // 1 (row 2) and 2 (row 0) both into 3, 1 on its upper input; 3 into 4 (row 1) and 5 (row 0); 4 into 6, which has no picture, into 7
  const canvas = (withoutPicture: readonly number[] = []): PictureNeighbourhood => ({
    edges: {
      edge_1: line(2, 'out_image', 3, 'in_b'),
      edge_2: line(1, 'out_image', 3, 'in_a'),
      edge_3: line(3, 'out_image', 4, 'in_image'),
      edge_4: line(3, 'out_image', 5, 'in_image'),
      edge_5: line(4, 'out_image', 6, 'in_image'),
      edge_6: line(6, 'out_image', 7, 'in_image'),
    },
    ports: new Map([
      [node(3), ports(['in_a', 'in_b'], ['out_image'])],
      [node(4), ports(['in_image'], ['out_image'])],
      [node(6), ports(['in_image'], ['out_image'])],
    ]),
    places: new Map([
      [node(1), { column: 0, row: 2 }],
      [node(2), { column: 0, row: 0 }],
      [node(3), { column: 1, row: 0 }],
      [node(4), { column: 2, row: 1 }],
      [node(5), { column: 2, row: 0 }],
      [node(6), { column: 3, row: 1 }],
      [node(7), { column: 4, row: 1 }],
    ]),
    hasPicture: (id) => !withoutPicture.map(node).includes(id) && id !== node(6),
  });

  it('goes back to the step on the topmost input, and on to the topmost step an output leads to', () => {
    expect(neighbourWithPicture(node(3), 'previous', canvas())).toBe(node(1));
    expect(neighbourWithPicture(node(3), 'next', canvas())).toBe(node(5));
  });

  it('passes over a step with no picture, to the next input or output, or else beyond it', () => {
    expect(neighbourWithPicture(node(3), 'previous', canvas([1]))).toBe(node(2));
    expect(neighbourWithPicture(node(3), 'next', canvas([5]))).toBe(node(4));
    expect(neighbourWithPicture(node(4), 'next', canvas())).toBe(node(7));
    expect(neighbourWithPicture(node(7), 'previous', canvas())).toBe(node(4));
  });

  it('has nowhere to go at either end', () => {
    expect(neighbourWithPicture(node(2), 'previous', canvas())).toBeUndefined();
    expect(neighbourWithPicture(node(7), 'next', canvas())).toBeUndefined();
    expect(neighbourWithPicture(node(3), 'previous', canvas([1, 2]))).toBeUndefined();
  });
});
