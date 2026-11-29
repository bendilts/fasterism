// The fixes the checks offer (./checks.ts), as edits of the whole document: each one change, undone like any other.
// Docs: docs/checks.md, "Fixes".
import { NEUTRALIZE } from "../tool/custom.ts";
import { connect, EditError, insertStepInRow, insideComposite, reconnect, setParams, type WorkflowEdit } from "../workflow/edit.ts";
import { isEdgeId, isInputPortId, isNodeId, isOutputPortId, type NodeId } from "../workflow/ids.ts";
import { positions } from "../workflow/edit.ts";
import { standardWorkflows } from "../workflow/standard.ts";
import type { ReadonlyWorkflow } from "../workflow/workflow.ts";
import type { CheckFix } from "./checks.ts";

/** A step's flat id as the path of node ids it is at. */
function pathOf(flat: string): NodeId[] {
  const path = flat.split("/");
  if (!path.every((id) => isNodeId(id))) throw new EditError(`"${flat}" is not a step`);
  return path as NodeId[]; // sound: every part was just found to be a node id
}

/** An edit of the step at `flat` made in the part of the document it is in (inside the composites of its path). */
function atStep(flat: string, edit: (id: NodeId) => WorkflowEdit): WorkflowEdit {
  const path = pathOf(flat);
  const last = path.at(-1);
  if (last === undefined) throw new EditError("no step");
  return path.slice(0, -1).reduceRight((inner, id) => insideComposite(id, inner), edit(last));
}

/** Edits one after another, as one change with one label. */
function together(label: string, edits: readonly WorkflowEdit[]): WorkflowEdit {
  return (workflow) => ({ workflow: edits.reduce((at, edit) => edit(at).workflow, workflow), label });
}

/** The node of a scope that `add` put in (the one id the workflow after has and the one before has not). */
function added(before: ReadonlyWorkflow, after: ReadonlyWorkflow): NodeId {
  const id = Object.keys(after.graph.nodes).find((candidate) => !Object.hasOwn(before.graph.nodes, candidate));
  if (id === undefined || !isNodeId(id)) throw new EditError("the step was not added");
  return id;
}

/**
 * Puts `step` (a tool's id or a ready-made step) in front of the step `target` of a scope, in its cell (what is in
 * that row from there moves a column on), and joins it in: each line into `target` that `rewire` names goes into
 * the new step instead, by `into`, and the new step's output named by `from` goes on to where it went.
 */
function inFront(
  target: NodeId,
  step: Parameters<typeof insertStepInRow>[0],
  wire: (inserted: NodeId, workflow: ReadonlyWorkflow) => WorkflowEdit[],
): WorkflowEdit {
  return (workflow) => {
    const at = positions(workflow.layout).get(target);
    if (!at) throw new EditError(`there is no step ${target} there`);
    const placed = insertStepInRow(step, at)(workflow).workflow;
    const inserted = added(workflow, placed);
    const wired = wire(inserted, placed).reduce((now, edit) => edit(now).workflow, placed);
    return { workflow: wired, label: "" };
  };
}

/** The edit that makes a fix; undefined for one that is no edit (generating). Throws EditError where it no longer applies. */
export function fixEdit(fix: CheckFix): WorkflowEdit | undefined {
  switch (fix.kind) {
    case "generate":
      return undefined;
    case "settings":
      return together(
        fix.label,
        fix.changes.map((change) =>
          atStep(change.step, (id) => (workflow) => {
            const node = workflow.graph.nodes[id];
            if (!node) throw new EditError(`there is no step ${id} there`);
            return setParams(id, { ...node.params, ...change.params }, fix.label)(workflow);
          }),
        ),
      );
    case "neutralize": {
      const port = fix.port;
      if (!isInputPortId(port)) throw new EditError(`"${port}" is not an input`);
      return together(fix.label, [
        atStep(fix.step, (target) =>
          inFront(target, NEUTRALIZE.id, (inserted, workflow) => {
            const lines = Object.entries(workflow.graph.edges).filter(([, edge]) => edge.to.node === target && edge.to.port === port);
            return [
              ...lines.flatMap(([edge]) =>
                isEdgeId(edge) ? [reconnect(edge, { to: { node: inserted, port: NEUTRALIZE.inputs[0].id } })] : [],
              ),
              connect({ node: inserted, port: NEUTRALIZE.outputs[0].id }, { node: target, port }),
            ];
          }),
        ),
      ]);
    }
    case "noiseStars": {
      const block = standardWorkflows().find((one) => one.id === "standard_noise_stars");
      if (!block) throw new EditError("this build has no Remove noise stars block");
      const combination = pathOf(fix.combination);
      const channels = fix.channels.map(pathOf);
      const [target] = combination;
      if (combination.length !== 1 || target === undefined || channels.some((path) => path.length !== 1))
        throw new EditError("the combination and the channels are to be on the top level of the workflow");
      return together(fix.label, [
        inFront(target, block.step, (inserted, workflow) => {
          const edges = Object.entries(workflow.graph.edges);
          const first = channels[0]?.[0];
          const reference = edges.find(([, edge]) => edge.to.node === first && edge.to.port === "in_reference")?.[1].from;
          if (!reference) throw new EditError("the first channel's linear match has no reference");
          const port = (id: string) => {
            if (!isInputPortId(id) && !isOutputPortId(id)) throw new EditError(`no port ${id}`);
            return id;
          };
          return [
            connect(reference, { node: inserted, port: port("in_reference") as `in_${string}` }),
            ...channels.flatMap(([channel], index) => {
              if (channel === undefined) return [];
              const into = edges.filter(
                ([, edge]) => edge.from.node === channel && edge.from.port === "out_image" && edge.to.node === target,
              );
              return [
                connect({ node: channel, port: "out_image" }, { node: inserted, port: `in_channel_${index + 1}` }),
                ...into.flatMap(([edge]) =>
                  isEdgeId(edge) ? [reconnect(edge, { from: { node: inserted, port: `out_cleaned_${index + 1}` } })] : [],
                ),
              ];
            }),
          ];
        }),
      ]);
    }
  }
}
