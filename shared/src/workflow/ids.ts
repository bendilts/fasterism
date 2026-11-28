// The ids used in a workflow document.
//
// Every kind of id has its own prefix and its own type, so the compiler refuses a row where a column is
// expected, an input port where an output port is expected, or a plain string that nothing has checked.
// Make one with a template literal (`node_${name}`) or narrow a string with the validator.
//
// After its prefix an id is made of letters, digits, "_" and "-" only. Ids are joined into longer names (the
// path of a step inside composites with "/", a port of a step with a space), and those are only unambiguous
// while no id can hold the character they are joined with: `node_a/node_b` at the top would otherwise be the
// name of the step `node_b` inside the composite `node_a` as well.
import { isPrefixedString, refine, type ValidatedType, type Validator } from "../validator.ts";

const REST = /^[A-Za-z0-9_-]+$/;

function isId<const P extends string>(prefix: P): Validator<`${P}${string}`> {
  return refine(isPrefixedString(prefix), (value, path) =>
    REST.test(value.slice(prefix.length))
      ? []
      : [`${path} has something other than letters, digits, "_" and "-" after "${prefix}" (got ${JSON.stringify(value)})`],
  );
}

export const isNodeId = isId("node_");
export type NodeId = ValidatedType<typeof isNodeId>;

export const isEdgeId = isId("edge_");
export type EdgeId = ValidatedType<typeof isEdgeId>;

/** An input port of a step: a name defined by the step type, e.g. `in_image`. */
export const isInputPortId = isId("in_");
export type InputPortId = ValidatedType<typeof isInputPortId>;

/** An output port of a step: a name defined by the step type, e.g. `out_image`. */
export const isOutputPortId = isId("out_");
export type OutputPortId = ValidatedType<typeof isOutputPortId>;

export const isColumnId = isId("col_");
export type ColumnId = ValidatedType<typeof isColumnId>;

export const isRowId = isId("row_");
export type RowId = ValidatedType<typeof isRowId>;

/** A frame around an area of the canvas (layout.ts, `frames`). */
export const isFrameId = isId("frame_");
export type FrameId = ValidatedType<typeof isFrameId>;

/** A tool that is Siril commands on an image: `tool_siril_<command>` (tool/siril.ts). */
export const isSirilToolId = isId("tool_siril_");
export type SirilToolId = ValidatedType<typeof isSirilToolId>;

/** A tool that is part of this app (Files, Composite, ...). */
export const isAppToolId = isId("tool_app_");
export type AppToolId = ValidatedType<typeof isAppToolId>;
