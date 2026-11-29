import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addStep as addStepOfSpan,
  EditError,
  insideComposite,
  insideCompositeTogether,
  promoteSetting,
  removeStep,
  setParam,
  setPromoted,
  setPromotedRange,
  type WorkflowEdit,
  type NewStep,
} from "../src/workflow/edit.ts";
import { promotedNames, promotedSettings } from "../src/workflow/promoted.ts";
import { emptyWorkflow, isWorkflow, type ReadonlyWorkflow } from "../src/workflow/workflow.ts";

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

/** A composite step (node_1) with three JPEG steps inside, in reading order node_1, node_2, node_3. */
function start(): ReadonlyWorkflow {
  let workflow: ReadonlyWorkflow = addStep("tool_app_composite", { column: 0, row: 0 })(emptyWorkflow()).workflow;
  for (const row of [0, 1, 2]) workflow = insideComposite("node_1", addStep("tool_app_jpeg", { column: 0, row }))(workflow).workflow;
  return workflow;
}

function run(workflow: ReadonlyWorkflow, ...edits: WorkflowEdit[]): ReadonlyWorkflow {
  for (const edit of edits) workflow = edit(workflow).workflow;
  assert.deepEqual(isWorkflow.getErrors(workflow), []);
  return workflow;
}

function promoted(workflow: ReadonlyWorkflow): unknown {
  const step = workflow.graph.nodes["node_1"];
  assert.ok(step?.tool === "tool_app_composite");
  return step.params.promoted;
}

function compositeOf(workflow: ReadonlyWorkflow) {
  const step = workflow.graph.nodes["node_1"];
  assert.ok(step?.tool === "tool_app_composite");
  return step;
}

const settingsOf = (workflow: ReadonlyWorkflow) => promotedSettings(compositeOf(workflow).params);

const show = (node: `node_${string}`, field: string, name: string | undefined) => promoteSetting("node_1", { node, field }, name);

test("a setting is shown on the composite under a name, and taken off again", () => {
  const shown = run(start(), show("node_2", "quality", ""));
  // an empty name is the name the setting has in its step
  assert.deepEqual(promoted(shown), [{ label: "Quality", targets: [{ node: "node_2", field: "quality" }] }]);
  const renamed = run(shown, show("node_2", "quality", "  How good "));
  assert.deepEqual(promoted(renamed), [{ label: "How good", targets: [{ node: "node_2", field: "quality" }] }]);
  // the name it has changes nothing
  assert.equal(show("node_2", "quality", "How good")(renamed).workflow, renamed);
  assert.deepEqual(promoted(run(renamed, show("node_2", "quality", undefined))), []);
  assert.equal(show("node_3", "quality", undefined)(renamed).workflow, renamed);

  assert.throws(() => show("node_9", "quality", "X")(shown), EditError);
  assert.throws(() => show("node_2", "nope", "X")(shown), EditError);
  assert.throws(() => promoteSetting("node_7", { node: "node_2", field: "quality" }, "X")(shown), EditError);
});

test("settings given the same name are one setting of the composite, set together", () => {
  let workflow = run(start(), show("node_1", "quality", "Quality"), show("node_3", "quality", "Quality"), show("node_2", "name", "File"));
  assert.deepEqual(promoted(workflow), [
    {
      label: "Quality",
      targets: [
        { node: "node_1", field: "quality" },
        { node: "node_3", field: "quality" },
      ],
    },
    { label: "File", targets: [{ node: "node_2", field: "name" }] },
  ]);
  const step = workflow.graph.nodes["node_1"];
  assert.ok(step?.tool === "tool_app_composite");
  assert.deepEqual(promotedNames(step.params).get("node_3 quality"), { name: "Quality", linked: 2 });
  workflow = run(workflow, setPromoted("node_1", 0, 55));
  const after = workflow.graph.nodes["node_1"];
  assert.ok(after?.tool === "tool_app_composite");
  assert.deepEqual(
    promotedSettings(after.params).map(({ field, value }) => [field.label, value]),
    [
      ["Quality", 55],
      ["File", ""],
    ],
  );

  // another name takes a setting out of what it was joined with, which keeps its name and its place
  workflow = run(workflow, show("node_1", "quality", "First quality"));
  assert.deepEqual(promoted(workflow), [
    { label: "Quality", targets: [{ node: "node_3", field: "quality" }] },
    { label: "File", targets: [{ node: "node_2", field: "name" }] },
    { label: "First quality", targets: [{ node: "node_1", field: "quality" }] },
  ]);
  // and a step that is removed inside takes its settings along
  workflow = run(workflow, insideComposite("node_1", removeStep("node_3")));
  assert.deepEqual(promoted(workflow), [
    { label: "File", targets: [{ node: "node_2", field: "name" }] },
    { label: "First quality", targets: [{ node: "node_1", field: "quality" }] },
  ]);
});

test("settings of one name that cannot share a control get names of their own, the first in the composite keeping the name", () => {
  // a number and a text: the later one in the composite is "(2)", whichever was named first
  const laterNamedSecond = run(start(), show("node_1", "quality", "Output"), show("node_2", "name", "Output"));
  assert.deepEqual(promoted(laterNamedSecond), [
    { label: "Output", targets: [{ node: "node_1", field: "quality" }] },
    { label: "Output (2)", targets: [{ node: "node_2", field: "name" }] },
  ]);
  const laterNamedFirst = run(start(), show("node_2", "name", "Output"), show("node_1", "quality", "Output"));
  assert.deepEqual(promoted(laterNamedFirst), [
    { label: "Output (2)", targets: [{ node: "node_2", field: "name" }] },
    { label: "Output", targets: [{ node: "node_1", field: "quality" }] },
  ]);
  // within one step, the order of its settings decides ("File name" comes before "Quality")
  const oneStep = run(start(), show("node_1", "quality", "Output"), show("node_1", "name", "Output"));
  assert.deepEqual(promoted(oneStep), [
    { label: "Output (2)", targets: [{ node: "node_1", field: "quality" }] },
    { label: "Output", targets: [{ node: "node_1", field: "name" }] },
  ]);

  // a third of that name joins whichever of them it can share a control with
  const third = run(laterNamedSecond, show("node_3", "name", "Output"), show("node_3", "quality", "Output"));
  assert.deepEqual(promoted(third), [
    {
      label: "Output",
      targets: [
        { node: "node_1", field: "quality" },
        { node: "node_3", field: "quality" },
      ],
    },
    {
      label: "Output (2)",
      targets: [
        { node: "node_2", field: "name" },
        { node: "node_3", field: "name" },
      ],
    },
  ]);
  // a name with a number that somebody typed is a name like any other: it joins nothing but its own
  const typed = run(start(), show("node_1", "quality", "Quality"), show("node_2", "quality", "Quality (2)"));
  assert.deepEqual(promoted(typed), [
    { label: "Quality", targets: [{ node: "node_1", field: "quality" }] },
    { label: "Quality (2)", targets: [{ node: "node_2", field: "quality" }] },
  ]);
  // and the number given to one that cannot join is one that is free
  assert.deepEqual(promoted(run(typed, show("node_3", "name", "Quality"))), [
    { label: "Quality", targets: [{ node: "node_1", field: "quality" }] },
    { label: "Quality (2)", targets: [{ node: "node_2", field: "quality" }] },
    { label: "Quality (3)", targets: [{ node: "node_3", field: "name" }] },
  ]);
});

test("a setting a composite shows can be shown on the composite around it, and is set from there", () => {
  // node_1 holds node_1 (a JPEG step) and node_2, a composite with a JPEG step (node_1) inside
  let workflow: ReadonlyWorkflow = addStep("tool_app_composite", { column: 0, row: 0 })(emptyWorkflow()).workflow;
  const outer = (edit: WorkflowEdit): WorkflowEdit => insideComposite("node_1", edit);
  workflow = run(
    workflow,
    outer(addStep("tool_app_jpeg", { column: 0, row: 0 })),
    outer(addStep("tool_app_composite", { column: 0, row: 1 })),
    outer(insideComposite("node_2", addStep("tool_app_jpeg", { column: 0, row: 0 }))),
    outer(promoteSetting("node_2", { node: "node_1", field: "quality" }, "Inner quality")),
  );
  // by the name it has on the composite inside; under the same name as a step's own setting, the two are one
  workflow = run(workflow, show("node_2", "Inner quality", ""), show("node_1", "quality", "Inner quality"));
  assert.deepEqual(promoted(workflow), [
    {
      label: "Inner quality",
      targets: [
        { node: "node_2", field: "Inner quality" },
        { node: "node_1", field: "quality" },
      ],
    },
  ]);
  assert.throws(() => show("node_2", "Not shown there", "X")(workflow), EditError);

  // set at the outermost, the value reaches the step two levels in
  workflow = run(workflow, setPromoted("node_1", 0, 42));
  const qualities = (): unknown[] => {
    const top = workflow.graph.nodes["node_1"];
    assert.ok(top?.tool === "tool_app_composite");
    const inner = top.params.graph.nodes["node_2"];
    assert.ok(inner?.tool === "tool_app_composite");
    return [top.params.graph.nodes["node_1"], inner.params.graph.nodes["node_1"]].map(
      (step) => (step?.params as { quality?: unknown }).quality,
    );
  };
  assert.deepEqual(qualities(), [42, 42]);

  // a setting the composite inside calls something else now, or no longer shows, is no longer shown outside either
  const renamed = run(workflow, outer(promoteSetting("node_2", { node: "node_1", field: "quality" }, "Renamed")));
  assert.deepEqual(promoted(renamed), [{ label: "Inner quality", targets: [{ node: "node_1", field: "quality" }] }]);
  const hidden = run(
    run(workflow, show("node_1", "quality", undefined)),
    outer(promoteSetting("node_2", { node: "node_1", field: "quality" }, undefined)),
  );
  assert.deepEqual(promoted(hidden), []);
});

test("the ends of a promoted number's slider are a matter of the composite, and stay with its control", () => {
  let workflow = run(start(), show("node_1", "quality", "Quality"));
  const target = { node: "node_1", field: "quality" } as const;
  workflow = run(workflow, setPromotedRange("node_1", target, { min: 60, max: 95 }));
  assert.deepEqual(promoted(workflow), [{ label: "Quality", targets: [target], range: { min: 60, max: 95 } }]);
  const [setting] = settingsOf(workflow);
  assert.ok(setting?.field.type === "number");
  assert.deepEqual(setting.field.slider, { min: 60, max: 95 });
  // the box beside the slider takes what the step takes: a value outside the slider's ends is still set
  workflow = run(workflow, setPromoted("node_1", 0, 100));
  assert.equal(settingsOf(workflow)[0]?.value, 100);
  // it is known by the setting it is the range of, inside
  assert.deepEqual(promotedNames(compositeOf(workflow).params).get("node_1 quality")?.range, { min: 60, max: 95 });

  // a range beyond what the setting takes is cut to that; one with nothing in it is refused, as is one of a text
  const wide = run(workflow, setPromotedRange("node_1", target, { min: -50, max: 500 }));
  const cut = settingsOf(wide)[0]?.field;
  assert.ok(cut?.type === "number");
  assert.deepEqual(cut.slider, { min: cut.min, max: cut.max });
  assert.throws(() => setPromotedRange("node_1", target, { min: 5, max: 5 })(workflow), EditError);
  assert.throws(() => setPromotedRange("node_1", { node: "node_2", field: "quality" }, { min: 0, max: 1 })(workflow), EditError);

  // renamed, the control keeps its range; a setting that joins it shares it; taken away, it is a number again
  const renamed = run(workflow, show("node_1", "quality", "How good"), show("node_2", "quality", "How good"));
  assert.deepEqual(promoted(renamed), [
    {
      label: "How good",
      targets: [
        { node: "node_1", field: "quality" },
        { node: "node_2", field: "quality" },
      ],
      range: { min: 60, max: 95 },
    },
  ]);
  assert.deepEqual(promoted(run(workflow, setPromotedRange("node_1", target, undefined))), [{ label: "Quality", targets: [target] }]);
});

test("a parameter of a Pixel math step whose value is a number is a setting of the composite", () => {
  let workflow: ReadonlyWorkflow = addStep("tool_app_composite", { column: 0, row: 0 })(emptyWorkflow()).workflow;
  workflow = run(
    workflow,
    insideComposite("node_1", addStep("tool_siril_pm", { column: 0, row: 0 })),
    insideComposite("node_1", setParam("node_1", "parameters", "g = 3, s0=0.16 , m = med(I1)*2, a=")),
  );
  const parameters = (): unknown => (compositeOf(workflow).params.graph.nodes["node_1"]?.params as { parameters?: unknown }).parameters;
  const g = { node: "node_1", field: "parameters", parameter: "g" } as const;
  const s0 = { node: "node_1", field: "parameters", parameter: "s0" } as const;

  workflow = run(workflow, promoteSetting("node_1", g, ""), promoteSetting("node_1", s0, "Sky level"));
  assert.deepEqual(promoted(workflow), [
    { label: "g", targets: [g] },
    { label: "Sky level", targets: [s0] },
  ]);
  assert.deepEqual(
    settingsOf(workflow).map(({ field, value }) => [field.label, field.type, value]),
    [
      ["g", "number", 3],
      ["Sky level", "number", 0.16],
    ],
  );
  // each is known inside by its name, apart from the parameters as a whole
  const names = promotedNames(compositeOf(workflow).params);
  assert.equal(names.get("node_1 parameters g")?.name, "g");
  assert.equal(names.get("node_1 parameters"), undefined);

  // set on the composite, only that number of the text changes
  workflow = run(workflow, setPromoted("node_1", 0, 4.5), setPromoted("node_1", 1, 0.35000000000000003));
  assert.equal(parameters(), "g = 4.5, s0=0.35 , m = med(I1)*2, a=");

  // with a range it is a slider
  workflow = run(workflow, setPromotedRange("node_1", g, { min: 1, max: 6 }));
  const slider = settingsOf(workflow)[0]?.field;
  assert.ok(slider?.type === "number");
  assert.deepEqual(slider.slider, { min: 1, max: 6 });

  // what is no number cannot be shown: a piece of formula, an empty value, a name that is not there
  for (const parameter of ["m", "a", "k"])
    assert.throws(() => promoteSetting("node_1", { node: "node_1", field: "parameters", parameter }, "")(workflow), EditError);
  assert.throws(() => promoteSetting("node_1", { node: "node_1", field: "expression", parameter: "g" }, "")(workflow), EditError);

  // a parameter taken out of the text is no longer shown; the others are
  workflow = run(workflow, insideComposite("node_1", setParam("node_1", "parameters", "s0 = 0.2")));
  assert.deepEqual(promoted(workflow), [{ label: "Sky level", targets: [s0] }]);
});

// ---- A change made inside, kept alike where the composite shows one setting for several ----

const qualityOf = (workflow: ReadonlyWorkflow, node: `node_${string}`): unknown => {
  const inner = compositeOf(workflow).params.graph.nodes[node];
  return inner && inner.tool !== "tool_app_composite" ? (inner.params as Readonly<Record<string, unknown>>)["quality"] : undefined;
};

test("a change to one step inside sets the others the composite shows the same setting of", () => {
  // the quality of node_2 and node_3 shown as one setting; node_4's not shown
  const shown = run(
    start(),
    insideComposite("node_1", addStep("tool_app_jpeg", { column: 0, row: 3 })),
    show("node_2", "quality", "Quality"),
    show("node_3", "quality", "Quality"),
  );
  const changed = insideCompositeTogether("node_1", setParam("node_2", "quality", 71))(shown);
  assert.deepEqual(
    ["node_2", "node_3", "node_4"].map((node) => qualityOf(changed.workflow, node as `node_${string}`)),
    [71, 71, qualityOf(shown, "node_4")],
  );
  assert.equal(changed.label, "Change Quality");
  assert.deepEqual(isWorkflow.getErrors(changed.workflow), []);
  // insideComposite alone changes the one step
  assert.notEqual(qualityOf(insideComposite("node_1", setParam("node_2", "quality", 71))(shown).workflow, "node_3"), 71);
  // a setting that is not shown, or shown for one step, is the change alone
  const alone = run(start(), show("node_2", "quality", "Quality"));
  const once = insideCompositeTogether("node_1", setParam("node_3", "quality", 60))(alone);
  assert.deepEqual([qualityOf(once.workflow, "node_2"), qualityOf(once.workflow, "node_3")], [qualityOf(alone, "node_2"), 60]);
  // nothing changed: the very document
  const same = insideCompositeTogether("node_1", setParam("node_2", "quality", qualityOf(shown, "node_2")))(shown);
  assert.equal(same.workflow, shown);
});
