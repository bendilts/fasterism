// What an assistant reads and asks for (server/src/assistant): the operations, done with the editor's own
// edits, and the outline of a workflow.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { isStepResults } from "@fasterism/shared/execution/results";
import { defaultFilters } from "@fasterism/shared/filters";
import { allTools, findTool } from "@fasterism/shared/tool/registry";
import { emptyWorkflow, isWorkflow, type ReadonlyWorkflow } from "@fasterism/shared/workflow/workflow";
import {
  describeComposite,
  describeTool,
  generationReport,
  kindLines,
  kindReport,
  outline,
  statusReport,
  toolList,
} from "../src/assistant/describe.ts";
import {
  arcminutesApart,
  cameraAngleOf,
  centreOf,
  FOLDERS_SHOWN,
  folderReport,
  framesReport,
  pointingOf,
  pointingSummary,
} from "../src/assistant/frames.ts";
import { blockMedians, levelBelow, measureReport, shareFrom } from "../src/assistant/measure.ts";
import { applyOperations, OperationError, operationErrors, parseOperations } from "../src/assistant/operations.ts";

const apply = (workflow: ReadonlyWorkflow, operations: unknown) => applyOperations(workflow, parseOperations(operations));

/** Files into Pick one frame into JPEG, laid out in a row. */
const chain = apply(emptyWorkflow(), [
  { op: "add", tool: "tool_app_files", ref: "lights", label: "Lights", params: { path: "lights" } },
  { op: "add", tool: "tool_app_pick", ref: "pick" },
  { op: "add", tool: "tool_app_jpeg", ref: "jpeg", at: { column: 4, row: 0 } },
  { op: "connect", from: "$lights.out_files", to: "$pick.in_files" },
  { op: "connect", from: "$pick.out_image", to: "$jpeg.in_image" },
  { op: "tidy" },
]);

test("a list of operations builds a workflow the way the editor would: ids given out, steps named by $ref until they have one", () => {
  const { workflow, added, labels } = chain;
  assert.deepEqual(isWorkflow.getErrors(workflow), []);
  assert.deepEqual(
    added.map(({ id, ref }) => [ref, id]),
    [
      ["lights", "node_1"],
      ["pick", "node_2"],
      ["jpeg", "node_3"],
    ],
  );
  assert.deepEqual(workflow.graph.nodes.node_1, {
    tool: "tool_app_files",
    label: "Lights",
    params: { path: "lights", glob: "*", recursive: true, linearity: "unknown" },
  });
  assert.equal(Object.keys(workflow.graph.edges).length, 2);
  assert.deepEqual(workflow.layout.cells, { col_1: { row_1: "node_1" }, col_2: { row_1: "node_2" }, col_3: { row_1: "node_3" } });
  assert.deepEqual(labels.slice(0, 3), ["Add Files", "Rename step", "Change path"]);
  assert.equal(labels.at(-1), "Clean up layout");
});

test("settings, names, lines and steps are changed by id; a list that cannot be done is not done at all, and says which operation and why", () => {
  const { workflow } = apply(chain.workflow, [
    { op: "set", step: "node_3", params: { quality: 70 } },
    { op: "rename", step: "node_2", label: "Best frame" },
    { op: "disconnect", to: "node_3.in_image" },
    { op: "move", step: "node_3", at: { column: 0, row: 1 } },
    { op: "remove", steps: ["node_1"] },
  ]);
  assert.deepEqual(Object.keys(workflow.graph.nodes), ["node_2", "node_3"]);
  assert.deepEqual(workflow.graph.edges, {});
  assert.equal(workflow.graph.nodes.node_2?.label, "Best frame");
  assert.equal(workflow.layout.cells["col_1"]?.["row_2"], "node_3");

  const refused = (operations: unknown, message: RegExp) =>
    assert.throws(
      () => apply(chain.workflow, operations),
      (err: unknown) => err instanceof OperationError && message.test(err.message),
    );
  // the editor's own reasons
  refused(
    [
      { op: "add", tool: "tool_app_autocrop", ref: "crop" },
      { op: "connect", from: "node_1.out_files", to: "$crop.in_image" },
    ],
    /operation 2 \(connect\).*takes a single file/s,
  );
  // (JPEG's image is mappable: the set beside the one frame is a line that may be drawn)
  assert.equal(
    Object.keys(apply(chain.workflow, [{ op: "connect", from: "node_1.out_files", to: "node_3.in_image" }]).workflow.graph.edges).length,
    3,
  );
  refused(
    [
      { op: "rename", step: "node_2", label: "x" },
      { op: "set", step: "node_3", params: { quality: 500 } },
    ],
    /operation 2 \(set\)/,
  );
  refused([{ op: "set", step: "node_3", params: { qualty: 5 } }], /has no setting "qualty"/);
  refused([{ op: "add", tool: "tool_app_nothing" }], /there is no tool "tool_app_nothing"/);
  refused([{ op: "connect", from: "$nobody.out_files", to: "node_2.in_files" }], /no step was added as "nobody"/);
  refused([{ op: "add", tool: "tool_app_jpeg", at: { column: 0, row: 0 } }], /already a step in that cell/);
  refused([{ op: "disconnect", to: "node_1.in_nothing" }], /there is no such line/);
  // and what is no list of operations
  assert.deepEqual(operationErrors({}), ["the operations are not a JSON array"]);
  assert.match(operationErrors([{ op: "bogus" }]).join("\n"), /there is no operation "bogus"/);
  assert.match(operationErrors([{ op: "move", step: "node_1", to: 3 }]).join("\n"), /at is missing[\s\S]*has no "to"/);
});

test("a standard workflow is added like a tool, its shown settings are set by name, and `in` works inside a composite", () => {
  const { workflow, added } = apply(chain.workflow, [
    { op: "add", tool: "tool_app_composite", ref: "group", label: "Group" },
    { op: "add", tool: "tool_app_input", ref: "in", params: { label: "Image" }, in: ["$group"] },
    { op: "add", tool: "tool_app_jpeg", ref: "inner", in: ["$group"] },
    { op: "connect", from: "$in.out_value", to: "$inner.in_image", in: ["$group"] },
    { op: "connect", from: "node_2.out_image", to: "$group.in_1" },
  ]);
  assert.deepEqual(isWorkflow.getErrors(workflow), []);
  assert.deepEqual(added.at(-1), { id: "node_2", ref: "inner", inside: ["node_4"] });
  const text = outline(workflow);
  assert.match(text, /node_4 at column 0, rows 6-7: Group \[tool_app_composite\] \(2 steps inside\)/);
  assert.match(text, /in_1 "Image" file\|fileset mappable <- node_2\.out_image/);

  assert.throws(
    () => apply(workflow, [{ op: "set", step: "node_4", params: { Quality: 5 } }]),
    /shows no setting called "Quality" \(it shows: none\)/,
  );
  assert.throws(() => apply(workflow, [{ op: "tidy", in: ["node_1"] }]), /node_1 is not a composite step/);
});

test("an outline has what there is to refer to: ids, cells, tools, the settings that were chosen, the ports and their lines", () => {
  assert.equal(
    outline(chain.workflow),
    [
      "3 columns x 6 rows, 3 steps",
      "",
      "node_1 at column 0, rows 0-2: Lights [tool_app_files]",
      "  settings not at default:",
      '    "path": "lights"',
      '  out_files "Files" fileset -> node_2.in_files',
      "",
      "node_2 at column 1, rows 0-5: Pick one frame [tool_app_pick]",
      '  in_files "Files" fileset <- node_1.out_files',
      '  out_image "Image" file -> node_3.in_image',
      "",
      "node_3 at column 2, rows 0-5: JPEG [tool_app_jpeg]",
      '  in_image "Image" file|fileset mappable <- node_2.out_image',
      '  out_image "JPEG" file',
    ].join("\n"),
  );
  assert.match(
    outline(apply(chain.workflow, [{ op: "disconnect", edge: "edge_2" }]).workflow),
    /in_image "Image" file\|fileset mappable \(NOT CONNECTED\)/,
  );
});

test("a tool is described with its ports and its settings, and the list of tools is searched by text", () => {
  const files = findTool("tool_app_files");
  assert.ok(files);
  const text = describeTool(files);
  assert.match(text, /^tool_app_files: Files \(custom; Sources\)/);
  assert.match(text, /out_files "Files" fileset/);
  assert.match(text, /linearity "The images are": one of "unknown" \| "linear" \| "stretched"; default "unknown"/);
  assert.match(describeTool(files, "pattern"), /settings \(1 of 4, matching "pattern"\):\n {2}glob /);
  const found = toolList("jpeg");
  assert.match(found, /tool_app_jpeg: JPEG \[Output\] file\|fileset -> file/);
  assert.doesNotMatch(found, /tool_app_files/);
});

test("steps are grouped into a composite and taken apart again, and a setting inside is shown on the composite and set there", () => {
  const { workflow, added, labels } = apply(chain.workflow, [
    { op: "group", steps: ["node_2", "node_3"], ref: "export", label: "Pick and export" },
    { op: "promote", step: "$export", setting: "node_3.quality", name: "JPEG quality" },
    { op: "set", step: "$export", params: { "JPEG quality": 60 } },
  ]);
  assert.deepEqual(isWorkflow.getErrors(workflow), []);
  assert.deepEqual(added, [{ id: "node_4", ref: "export", inside: [] }]);
  assert.equal(labels[0], "Combine 2 steps into a composite");
  const text = outline(workflow);
  assert.match(
    text,
    /node_4 at column 1, rows 0-\d+: Pick and export \[tool_app_composite\] \(4 steps inside\)\n {2}shown settings:\n {4}"JPEG quality": 60/,
  );
  assert.match(text, /in_5 "Files" fileset <- node_1\.out_files/);

  const composite = workflow.graph.nodes.node_4;
  assert.ok(composite);
  // saved, it is offered like a tool, described with what is inside, and added by its path
  const saved = [{ name: "Pick and export", path: "Export/Pick and export", step: composite }];
  assert.match(
    toolList("export", saved),
    /composite:Export\/Pick and export: Pick and export\. in: Files \(fileset\); out: JPEG \(file\); settings: JPEG quality/,
  );
  const described = describeComposite("composite:Export/Pick and export", "Pick and export", undefined, composite);
  assert.match(described, /in_5 "Files" fileset \(NOT CONNECTED\)/);
  // what its file says of when to use it is said with it, every line, and is searched too
  const guided = [{ ...saved[0]!, guidance: "For the web: after the final stretch.\nNot for prints." }];
  assert.match(
    toolList("", guided),
    /settings: JPEG quality\n {4}when to use it:\n {6}For the web: after the final stretch\.\n {6}Not for prints\./,
  );
  assert.match(toolList("prints", guided), /composite:Export\/Pick and export/);
  assert.doesNotMatch(toolList("prints", saved), /composite:Export\/Pick and export/);
  assert.match(
    describeComposite("composite:Export/Pick and export", "Pick and export", undefined, composite, [], guided[0]?.guidance),
    /^when to use it:\n {2}For the web: after the final stretch\.\n {2}Not for prints\.$/m,
  );
  assert.match(described, /node_3 at column 2, rows 0-5: JPEG \[tool_app_jpeg\]/);
  const context = { composites: new Map(saved.map((one) => [one.path, one.step])) };
  const again = applyOperations(
    workflow,
    parseOperations([
      { op: "add", tool: "composite:Export/Pick and export", ref: "copy" },
      { op: "connect", from: "node_1.out_files", to: "$copy.in_5" },
      { op: "unpromote", step: "$copy", setting: "node_3.quality" },
      { op: "ungroup", step: "node_4" },
    ]),
    context,
  );
  assert.deepEqual(isWorkflow.getErrors(again.workflow), []);
  assert.deepEqual(
    Object.values(again.workflow.graph.nodes)
      .map((node) => node.tool)
      .sort(),
    ["tool_app_composite", "tool_app_files", "tool_app_jpeg", "tool_app_pick"],
  );
  assert.throws(() => apply(workflow, [{ op: "add", tool: "composite:Nothing" }]), /there is no saved composite "Nothing"/);
  assert.throws(() => apply(workflow, [{ op: "promote", step: "node_4", setting: "quality" }]), /is not a setting/);
});

test("a number shown on a composite is given the ends of its slider, which the outline says", () => {
  const grouped = apply(chain.workflow, [
    { op: "group", steps: ["node_2", "node_3"], ref: "export" },
    { op: "promote", step: "$export", setting: "node_3.quality", name: "JPEG quality", min: 60, max: 95 },
  ]).workflow;
  assert.match(outline(grouped), /"JPEG quality": \d+ \(a slider from 60 to 95\)/);
  // for a setting that is shown already, the ends are changed; one end alone is none
  const again = apply(grouped, [{ op: "promote", step: "node_4", setting: "node_3.quality", name: "JPEG quality", min: 50, max: 100 }]);
  assert.match(outline(again.workflow), /\(a slider from 50 to 100\)/);
  assert.throws(() => apply(grouped, [{ op: "promote", step: "node_4", setting: "node_3.quality", min: 50 }]), /both of its ends/);
});

/** What a stack of two frames measured (shared/src/execution/results.ts). */
const STACKED = {
  kind: "integration" as const,
  rejection: "winsorized sigma clipping",
  rejected: [{ low: 0.001, high: 0.004 }],
  stacked: 2,
  total: 2,
  noise: [0.0003],
};

test("a generation is reported step by step, with what each gave and the ids to ask for more with", () => {
  assert.deepEqual(isStepResults.getErrors(STACKED), []);
  const step = {
    fingerprint: "f",
    startedAt: 1000,
    finishedAt: 3500,
    images: undefined,
    counts: undefined,
    log: undefined,
    outputs: undefined,
  };
  const report = generationReport(
    {
      id: "g1",
      path: ["node_3"],
      label: "JPEG",
      workflow: "M31",
      status: "error",
      queuedAt: 0,
      startedAt: 1000,
      finishedAt: 9000,
      error: null,
      steps: [
        { ...step, id: "node_1", label: "Lights", tool: "Files", status: "completed", message: "2 files", counts: { out_files: 2 } },
        {
          ...step,
          id: "node_2",
          label: "Stack",
          tool: "Stack",
          status: "cached",
          message: null,
          images: { out_image: "abc" },
          outputs: "key",
          results: STACKED,
        },
        { ...step, id: "node_3", label: "JPEG", tool: "JPEG", status: "error", message: "it failed", log: "log1" },
      ],
    },
    9000,
  );
  assert.equal(
    report,
    [
      'generation g1: "JPEG" of "M31" is error (8.0 s)',
      "  node_1 Lights [Files]: completed (2.5 s): 2 files",
      "      gave: out_files 2 files",
      "  node_2 Stack [Stack]: cached (2.5 s)",
      "      picture of out_image: abc",
      "      outputs id: key",
      `      measured: ${JSON.stringify(STACKED)}`,
      "  node_3 JPEG [JPEG]: error (2.5 s): it failed",
      "      log: log1",
    ].join("\n"),
  );
  // brief: a step that was not run is its one line, and nothing says what it measured
  assert.equal(
    generationReport(
      {
        id: "g1",
        path: ["node_2"],
        label: "Stack",
        workflow: "M31",
        status: "completed" as const,
        queuedAt: 0,
        startedAt: 1000,
        finishedAt: 9000,
        error: null,
        steps: [
          {
            ...step,
            id: "node_1",
            label: "Lights",
            tool: "Files",
            status: "cached" as const,
            message: "2 files",
            counts: { out_files: 2 },
          },
          {
            ...step,
            id: "node_2",
            label: "Stack",
            tool: "Stack",
            status: "completed" as const,
            message: null,
            images: { out_image: "abc" },
            results: STACKED,
          },
        ],
      },
      9000,
      true,
    ),
    [
      'generation g1: "Stack" of "M31" is completed (8.0 s)',
      "  node_1 Lights [Files]: cached (2.5 s): 2 files",
      "  node_2 Stack [Stack]: completed (2.5 s)",
      "      picture of out_image: abc",
    ].join("\n"),
  );
  const measured = new Map([
    [
      "node_2",
      {
        status: "completed" as const,
        message: null,
        at: 0,
        images: { out_image: "abc" },
        counts: undefined,
        outputs: undefined,
        results: STACKED,
      },
    ],
  ]);
  assert.match(statusReport([{ id: "node_2", label: "Stack" }], measured), /measured: /);
  assert.equal(
    statusReport([{ id: "node_2", label: "Stack" }], measured, true),
    "node_2 Stack: completed (1970-01-01 00:00 UTC)\n    picture of out_image: abc",
  );
  // the log's id, for `log <id>`, and what the attempts read together warn of (execution/warnings.ts)
  const flats = new Map([
    ["node_3", { status: "completed" as const, message: "0 of 30 files", at: 0, counts: { out_files: 0 }, log: "f".repeat(64) }],
  ]);
  assert.equal(
    statusReport([{ id: "node_3", label: "Flats" }], flats, true, [{ step: "node_3", message: "“Flats” picks none of the 30 files" }]),
    [
      "node_3 Flats: completed (1970-01-01 00:00 UTC): 0 of 30 files",
      "    WARNING: “Flats” picks none of the 30 files",
      "    gave: out_files 0 files",
      `    log: ${"f".repeat(64)}`,
    ].join("\n"),
  );
  const records = new Map([
    ["node_1", { status: "completed" as const, message: "2 files", at: 0, images: undefined, counts: undefined, outputs: undefined }],
  ]);
  assert.equal(
    statusReport(
      [
        { id: "node_1", label: "Lights" },
        { id: "node_2", label: "Stack" },
      ],
      records,
    ),
    "node_1 Lights: completed (1970-01-01 00:00 UTC): 2 files\nnode_2 Stack: not generated as it is now",
  );
});

/** A FITS file of nothing but its header: these keywords. */
function fits(file: string, keywords: Readonly<Record<string, string | number>>): void {
  const card = (name: string, value: string | number): string =>
    `${name.padEnd(8)}= ${typeof value === "number" ? String(value).padStart(20) : `'${value.padEnd(8)}'`}`.padEnd(80);
  const cards = [
    "SIMPLE  =                    T".padEnd(80),
    ...Object.entries(keywords).map(([name, value]) => card(name, value)),
    "END".padEnd(80),
  ];
  writeFileSync(file, cards.join("").padEnd(Math.ceil((cards.length * 80) / 2880) * 2880));
}

test("the frames of a session are told by folder and by what their headers say they are", async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "fasterism-frames-")));
  mkdirSync(join(home, "M31", "lights"), { recursive: true });
  mkdirSync(join(home, "M31", "flats"));
  mkdirSync(join(home, ".fasterism"));
  const light = {
    IMAGETYP: "Light Frame",
    EXPTIME: 120,
    GAIN: 100,
    XBINNING: 1,
    "CCD-TEMP": -9.8,
    NAXIS1: 6248,
    NAXIS2: 4176,
    OBJECT: "M31",
  };
  for (const index of [1, 2, 3])
    fits(join(home, "M31", "lights", `L_${index}.fits`), { ...light, FILTER: "L", "DATE-OBS": "2026-11-10T03:12:00" });
  fits(join(home, "M31", "lights", "Ha_1.fits"), { ...light, FILTER: "Ha", EXPTIME: 300, "DATE-OBS": "2026-11-11T01:00:00" });
  // (an exposure is told as the header has it: Select by header compares numbers by value)
  fits(join(home, "M31", "flats", "flat_1.fits"), { IMAGETYP: "Flat", FILTER: "L", EXPTIME: 1.4166660308838 });
  writeFileSync(join(home, "M31", "notes.txt"), "not an image");
  fits(join(home, ".fasterism", "cached.fit"), { IMAGETYP: "Light" }); // (the cache is no session)

  const folders = await folderReport(home, home, Date.now() + 3 * 3_600_000);
  assert.match(folders ?? "", /2 folders with image files/);
  assert.match(folders ?? "", /"M31\/flats": 1 image file, newest written .* UTC, 3 h ago/);
  assert.match(folders ?? "", /"M31\/lights": 4 image files/);

  // of many folders, the ones written last, the newest first; all of them when asked
  const many = realpathSync(mkdtempSync(join(tmpdir(), "fasterism-folders-")));
  for (let index = 0; index < FOLDERS_SHOWN + 2; index++) {
    const name = `night ${String(index).padStart(2, "0")}`;
    mkdirSync(join(many, name));
    fits(join(many, name, "light.fits"), { IMAGETYP: "Light" });
    utimesSync(join(many, name, "light.fits"), index * 3600, index * 3600);
  }
  const newest = (await folderReport(many, many))?.split("\n") ?? [];
  assert.match(newest[1] ?? "", new RegExp(`^${FOLDERS_SHOWN + 2} folders with image files, the one written last first`));
  assert.match(newest[2] ?? "", new RegExp(`^  "night ${FOLDERS_SHOWN + 1}": 1 image file`));
  assert.equal(newest.length, 2 + FOLDERS_SHOWN + 1);
  assert.match(newest.at(-1) ?? "", /^ {2}and 2 folders written before those \(frames --all lists every one/);
  const every = (await folderReport(many, many, Date.now(), true))?.split("\n") ?? [];
  assert.equal(every.length, 2 + FOLDERS_SHOWN + 2);
  assert.match(every.at(-1) ?? "", /^ {2}"night 00"/);

  assert.equal(
    await framesReport(home, join(home, "M31")),
    [
      `home directory: ${home}`,
      "",
      '"M31/flats":',
      '  1 x Flat, filter "L", 1.4166660308838 s',
      "",
      '"M31/lights":',
      '  3 x Light Frame, filter "L", 120 s, gain 100, bin 1, -10 °C, 6248x4176 px, object "M31", taken 2026-11-10',
      '  1 x Light Frame, filter "Ha", 300 s, gain 100, bin 1, -10 °C, 6248x4176 px, object "M31", taken 2026-11-11',
      "  where the lights were pointed (RA/DEC headers) and the camera angle, by object and filter:",
      '    object "M31", filter "Ha", 1 sub: no RA/DEC in the headers',
      '    object "M31", filter "L", 3 subs: no RA/DEC in the headers',
    ].join("\n"),
  );
  assert.equal(await framesReport(home, join(home, "nowhere")), undefined);
});

test("the pointing of a session's lights is told by object and filter, and a mount that stopped tracking is warned of", async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "fasterism-pointing-")));
  mkdirSync(join(home, "night"));
  const light = { IMAGETYP: "Light", EXPTIME: 30 };
  const at = (minutes: number): string => new Date(Date.UTC(2026, 9, 29, 3, 0) + minutes * 60_000).toISOString().slice(0, 19);
  // the Bubble: Hα dithered a little round one place; OIII taken while the mount stood still, its RA climbing
  // at the sidereal rate (and over 0h: 359.9° to 0.6°), as a mount reports it, read now and then
  for (let index = 0; index < 8; index++)
    fits(join(home, "night", `Light_ngc7635_30.0s_Bin1_H_${index}_57deg_${index}.fit`), {
      ...light,
      FILTER: "H",
      OBJECT: "ngc7635",
      RA: 350.2 + (index % 2) * 0.004,
      DEC: 61.2 + (index % 3) * 0.002,
      ROTATOR: 57,
      "DATE-OBS": at(index),
    });
  for (let index = 0; index < 10; index++) {
    const read = Math.floor(index / 2) * 2; // (the same RA twice: read every other sub)
    fits(join(home, "night", `Light_ngc7635_30.0s_Bin1_O_${index}_57deg_${index}.fit`), {
      ...light,
      FILTER: "O",
      OBJECT: "ngc7635",
      RA: (359.9 + (read * 1.5 * 15) / 60) % 360,
      DEC: 61.2,
      "DATE-OBS": at(10 + index * 1.5),
    });
  }
  // another target in the same folder, at another camera angle; its pointing in the form some programs write
  for (let index = 0; index < 3; index++)
    fits(join(home, "night", `Light_ngc7380_30.0s_Bin1_H_${index}_2deg_${index}.fit`), {
      ...light,
      FILTER: "H",
      OBJECT: "ngc7380",
      OBJCTRA: "22 47 21",
      OBJCTDEC: "+58 08 00",
      "DATE-OBS": at(40 + index),
    });
  const report = (await framesReport(home, join(home, "night")))?.split("\n") ?? [];
  const after = report.indexOf("  where the lights were pointed (RA/DEC headers) and the camera angle, by object and filter:");
  assert.ok(after > 0, report.join("\n"));
  assert.deepEqual(report.slice(after + 1), [
    // (the camera angle of the one target from the file names, which carry it where no header does)
    '    object "ngc7380", filter "H", 3 subs: pointed at RA 22h47m21s DEC +58°08\', every sub within 0.0\' of it; drift 0.0\' from the first sub to the last, over 2 min; camera angle 2°',
    '    object "ngc7635", filter "H", 8 subs: pointed at RA 23h20m48s DEC +61°12\', every sub within 0.1\' of it; drift 0.2\' from the first sub to the last, over 7 min; camera angle 57°',
    "    object \"ngc7635\", filter \"O\", 10 subs: pointed at RA 00h05m36s DEC +61°12', 2 subs within 2' of it and 8 up to 43' away; drift 87' from the first sub to the last, over 14 min, steadily; camera angle 57°",
    '      WARNING: the RA climbs at about the sidereal rate (15°/h) across 10 subs, 03:10 to 03:23 UTC: the mount was not tracking, those subs are trails. Leave them out (knowledge/fixes/session-frames.md, "Subs taken without tracking")',
    '    NOTE: lights of 2 objects in one folder ("ngc7380" at 2°; "ngc7635" at 57°), their centres up to 575\' apart. Another camera angle or a centre far off is another target: select each by its OBJECT (a "where" row of Select by header) and never stack them together; one centre and one angle under two names is one target (knowledge/fixes/session-frames.md)',
  ]);
});

test("a pointing is read from either form of header and measured on the sky, round 0h too", () => {
  assert.deepEqual(pointingOf({ RA: 350.5, DEC: -12.25 }), { ra: 350.5, dec: -12.25 });
  const read = pointingOf({ OBJCTRA: "23 21 14.4", OBJCTDEC: "-61 20 24" });
  assert.ok(read);
  assert.ok(Math.abs(read.ra - 350.31) < 1e-9 && Math.abs(read.dec + 61.34) < 1e-9);
  assert.equal(pointingOf({ RA: 10 }), undefined);
  assert.equal(pointingOf({ RA: "x", DEC: 3 }), undefined);
  // a degree of RA is a degree on the sky at the equator, and half of one at 60°
  assert.ok(Math.abs(arcminutesApart({ ra: 359.5, dec: 0 }, { ra: 0.5, dec: 0 }) - 60) < 1e-6);
  assert.ok(Math.abs(arcminutesApart({ ra: 10, dec: 60 }, { ra: 11, dec: 60 }) - 30) < 0.01);
  assert.deepEqual(
    centreOf([
      { ra: 359, dec: 1 },
      { ra: 1, dec: 3 },
      { ra: 0.5, dec: 2 },
    ]),
    { ra: 0.5, dec: 2 },
  );
  assert.equal(cameraAngleOf({ ROTATOR: 47 }, "Light_57deg_0001.fit"), 47);
  assert.equal(cameraAngleOf({ ROTATANG: 12.5 }, "x.fit"), 12.5);
  assert.equal(cameraAngleOf({}, "Light_ngc7635_30.0s_Bin1_O_20261028-222754_57deg_0039.fit"), 57);
  assert.equal(cameraAngleOf({}, "Light_0039.fit"), undefined);
  assert.equal(
    pointingSummary([{ pointing: { ra: 1, dec: 1 }, time: 0 }, { pointing: { ra: 1, dec: 1 } }, {}])[0],
    "pointed at RA 00h04m00s DEC +01°00', every sub within 0.0' of it (1 with no RA/DEC)",
  );
});

test("a tool with many settings is described as its step shows it: what matters first, sections, conditions, and the mask's own", () => {
  const deconvolution = findTool("tool_siril_rl");
  assert.ok(deconvolution && deconvolution.kind === "siril");
  const text = describeTool(deconvolution);
  const at = (needle: string): number => {
    const index = text.indexOf(needle);
    assert.ok(index >= 0, `no ${needle}`);
    return index;
  };
  assert.match(
    text,
    /^tool_siril_rl: Deconvolution \(siril; Sharpening\)\ninputs:\n {2}in_image "Image" file\|fileset mappable\n {2}in_psf "PSF" file \(optional\)/,
  );
  assert.match(text, /settings \(\d+; as the step shows them/);
  // the settings that decide the result, then "Invert mask" beside the mask, then the sections of the layout
  assert.ok(at("  shown first:\n    method ") < at("  with the mask:\n    invertMask "));
  assert.ok(at("  with the mask:\n") < at("  Richardson-Lucy:\n"));
  assert.ok(at("  Richardson-Lucy:\n") < at("  PSF:\n"));
  // what a setting depends on: another setting's value, several of them, a line to a port
  assert.match(text, / {4}iterations "Iterations": integer 1\.\.1000; default \d+; while method is "rl"\n/);
  assert.match(text, / {4}stepSize [^\n]*; while method is "rl" and multiplicative is false\n/);
  assert.match(text, / {4}psf "PSF": one of "stars" \| "blind" \| "manual"; default "stars"; while in_psf is not connected\n/);
  assert.match(text, / {4}angle [^\n]*; while in_psf is not connected and psf is "manual" and profile is "gaussian" or "moffat"\n/);
  assert.match(text, / {4}fwhm [^\n]*; while in_psf is not connected and psf is "manual" and profile is not "airy"\n/);
  assert.match(text, / {4}invertMask "Invert mask": boolean; default false; shown beside the mask, while in_mask is connected\n/);
  // (nothing of a Siril tool is kept from the step)
  assert.doesNotMatch(text, /not shown on the step/);
  // every setting once
  const listed = [...text.matchAll(/^ {4}(\w+) "/gm)].map((match) => match[1]);
  assert.deepEqual([...listed].sort(), Object.keys(deconvolution.fields).sort());
  // a filter keeps the sections of what it finds, and nothing else
  assert.match(
    describeTool(deconvolution, "psf"),
    /settings \(3 of \d+, matching "psf"; as the step shows them[^\n]*\n {2}shown first:\n {4}psf [^\n]*\n {2}PSF:\n {4}psfSize [^\n]*\n {4}symmetric [^\n]*; while in_psf is not connected and psf is "stars"$/,
  );

  // a tool with few settings has them in its own order, the mask's last; and one that makes more than its image says when
  const blur = findTool("tool_siril_gauss");
  assert.ok(blur);
  assert.match(
    describeTool(blur),
    /settings \(2\):\n {2}sigma "Sigma \(px\)": number [^\n]*\n {2}invertMask "Invert mask": boolean; default false; shown beside the mask, while in_mask is connected$/,
  );
  const stars = findTool("tool_app_starxterminator");
  assert.ok(stars);
  assert.match(describeTool(stars), /\nextra outputs \(out_stars made only while a line leaves it\)\n/);
  const starnet = findTool("tool_siril_starnet");
  assert.ok(starnet);
  assert.match(
    describeTool(starnet),
    /\nextra outputs \(out_stars made only while a line leaves it; out_stars_screen made only while a line leaves it\)\n/,
  );
  const reduced = findTool("tool_app_reducestars");
  assert.ok(reduced);
  assert.match(
    describeTool(reduced),
    /\nextra outputs \(out_starless made on every run; out_stars made on every run; out_stars_reduced made on every run\)\n/,
  );
  // every tool there is can be described, and is in the list under its id
  const list = toolList("");
  for (const tool of allTools()) {
    assert.match(describeTool(tool), new RegExp(`^${tool.id}: `));
    assert.ok(list.includes(`${tool.id}: `), tool.id);
  }
});

test("a filter choice is set by the name of one of the user's filters, and the outline says which it holds", () => {
  const filters = defaultFilters();
  const added = apply(emptyWorkflow(), [{ op: "add", tool: "standard_channel", ref: "channel" }]).workflow;
  assert.match(
    outline(added, filters),
    /"Filter": "L" \(a filter choice; the filters it can be set to: "L", "R", "G", "B", "S", "H", "O"\)/,
  );
  const set = applyOperations(added, parseOperations([{ op: "set", step: "node_1", params: { Filter: "O" } }]), { filters });
  assert.deepEqual(set.labels, ["Change Filter"]);
  assert.match(outline(set.workflow, filters), /"Filter": "O" \(a filter choice/);
  // the steps inside are set for it: the lights and the flats of that filter are the ones picked out
  const inside = set.workflow.graph.nodes.node_1;
  assert.ok(inside?.tool === "tool_app_composite");
  assert.deepEqual(
    ["node_light_frames", "node_flat_frames"].map(
      (id) => (inside.params.graph.nodes[id as "node_1"]?.params as { filter?: unknown }).filter,
    ),
    ["O", "O"],
  );
  assert.match(
    outline(set.workflow),
    /"Filter": set for none of the filters in the app's settings \(a filter choice; the filters it can be set to: none\)/,
  );
  assert.throws(
    () => applyOperations(added, parseOperations([{ op: "set", step: "node_1", params: { Filter: "Clear" } }]), { filters }),
    (err) => err instanceof OperationError && /choosing one of the filters in the app's settings/.test(err.message),
  );
  // a setting inside is made part of a filter choice with "of"
  const shown = apply(set.workflow, [
    { op: "unpromote", step: "node_1", setting: "node_flat_frames.filter" },
    { op: "promote", step: "node_1", setting: "node_flat_frames.filter", name: "Filter", of: "name" },
  ]).workflow;
  assert.match(outline(shown, filters), /"Filter": "O" \(a filter choice/);
  assert.deepEqual(operationErrors([{ op: "promote", step: "node_1", setting: "node_flat_frames.filter", of: "colour" }]).length > 0, true);
});

test("the standard workflows are added by their ids, and are in the list of tools with what they take and give", () => {
  const ids = [
    "channel",
    "common_crop",
    "starless_gradient",
    "linear_channel",
    "linear_channel_siril",
    "linear_colour",
    "linear_colour_siril",
    "auto_stretch",
  ].map((id) => `standard_${id}`);
  const list = toolList("");
  let workflow: ReadonlyWorkflow = emptyWorkflow();
  for (const id of ids) {
    assert.match(list, new RegExp(`^ {2}${id}: [^\\n]* \\(in: [^\\n]*; out: [^\\n]*\\)$`, "m"), id);
    workflow = apply(workflow, [{ op: "add", tool: id }]).workflow;
  }
  assert.deepEqual(isWorkflow.getErrors(workflow), []);
  assert.deepEqual(
    Object.values(workflow.graph.nodes).map((node) => node.tool),
    ids.map(() => "tool_app_composite"),
  );
  // nothing in any of them brings a tool the kind of image it is not made for
  assert.deepEqual(
    kindLines(workflow).filter((line) => line.text.startsWith("REFUSED")),
    [],
  );
  assert.throws(() => apply(emptyWorkflow(), [{ op: "add", tool: "standard_nothing" }]), OperationError);
});

test("a line that brings a tool the kind of image it is not made for is refused, one it is only not meant for is drawn and said", () => {
  // the lights are said to be stretched: Pick one frame gives a stretched image
  const stretched = apply(chain.workflow, [{ op: "set", step: "node_1", params: { linearity: "stretched" } }]).workflow;
  // a stretched image into BlurXTerminator: refused, with the editor's reason, and nothing done
  assert.throws(
    () =>
      apply(stretched, [
        { op: "add", tool: "tool_app_blurxterminator", ref: "bxt" },
        { op: "connect", from: "node_2.out_image", to: "$bxt.in_image" },
      ]),
    (err: unknown) =>
      err instanceof OperationError &&
      /operation 2 \(connect\) cannot be done: the line cannot be drawn: “Image” of BlurXTerminator takes a linear image, and “Pick one frame” gives a stretched image/.test(
        err.message,
      ),
  );
  // linear after all, into Unsharp mask: drawn, and the outline says so; and StarNet's Linear image is on for a stretched one
  const { workflow } = apply(stretched, [
    { op: "set", step: "node_1", params: { linearity: "linear" } },
    { op: "add", tool: "tool_siril_unsharp", ref: "usm" },
    { op: "connect", from: "node_2.out_image", to: "$usm.in_image" },
  ]);
  assert.deepEqual(
    kindLines(workflow).map((line) => line.text),
    [
      "WARNING node_4.in_image: “Image” of Unsharp mask is usually given a stretched image, and “Pick one frame” gives a linear image: it has not been stretched yet (allowed; it is not what the tool is meant for)",
    ],
  );
  // StarNet connected to a stretched image gets its Linear image turned off by the line itself
  const connected = apply(stretched, [
    { op: "add", tool: "tool_siril_starnet", ref: "stars" },
    { op: "connect", from: "node_2.out_image", to: "$stars.in_image" },
  ]);
  const starnet = connected.workflow.graph.nodes["node_4"];
  assert.equal(starnet && starnet.tool !== "tool_app_composite" && (starnet.params as Readonly<Record<string, unknown>>)["stretch"], false);
  assert.deepEqual(kindLines(connected.workflow), []);
  // turned back on by hand, the outline says so
  const stars = apply(connected.workflow, [{ op: "set", step: "node_4", params: { stretch: true } }]).workflow;
  const [heading, note, ...more] = kindReport(kindLines(stars));
  assert.equal(heading, "Linear and stretched images:");
  assert.match(
    note ?? "",
    /^ {2}SETTING node_4 "stretch": A stretched image arrives on “Image”, and .* is on: StarNet would stretch it once more before looking for the stars\. Turn it off\. \(set it to false\)$/,
  );
  assert.deepEqual(more, []);
  // set as it says, there is nothing left to say
  assert.deepEqual(kindLines(apply(stars, [{ op: "set", step: "node_4", params: { stretch: false } }]).workflow), []);
  // nothing to say: nothing said
  assert.deepEqual(kindReport(kindLines(chain.workflow)), []);
});

test("a step given a set on its mappable image is outlined as run over it, and a set into one file is refused", () => {
  // Lights into a Lightness mask straight, the set itself; Auto crop beside it, whose image takes one file
  const { workflow } = apply(emptyWorkflow(), [
    { op: "add", tool: "tool_app_files", ref: "lights", label: "Lights", params: { path: "lights" } },
    { op: "add", tool: "tool_app_lightnessmask", ref: "each" },
    { op: "add", tool: "tool_app_autocrop", ref: "crop" },
    { op: "connect", from: "$lights.out_files", to: "$each.in_image" },
  ]);
  const text = outline(workflow);
  assert.match(text, /run over the set on in_image: once for each file of it, and every output gives a set/);
  assert.match(text, /in_image "Image" fileset \(mappable: takes a file or a set, on any number of lines\) <- node_1\.out_files/);
  assert.match(text, /out_image "Mask" fileset/);
  const mask = findTool("tool_app_lightnessmask");
  assert.ok(mask);
  assert.match(describeTool(mask), /in_image is mappable: a line carrying one file runs the step once/);
  // the editor refuses a line from it into one file, and so does the assistant
  assert.throws(
    () => apply(workflow, [{ op: "connect", from: "node_2.out_image", to: "node_3.in_image" }]),
    (err: unknown) => err instanceof OperationError && /takes a single file/.test(err.message),
  );
});

test("frames are put around steps, changed, moved and removed, steps are added into them, and the outline says what is in each", () => {
  // chain: Files (node_1) -> Pick one frame (node_2) -> JPEG (node_3)
  const { workflow, framed, labels } = apply(chain.workflow, [
    { op: "frame", steps: ["node_1", "node_2"], title: "Sulphur", colour: "red", ref: "s" },
    { op: "add", tool: "tool_app_jpeg", ref: "extra", frame: "$s" },
    { op: "reframe", frame: "$s", title: "S II" },
  ]);
  assert.deepEqual(isWorkflow.getErrors(workflow), []);
  assert.deepEqual(framed, [{ id: "frame_1", ref: "s", inside: [] }]);
  assert.deepEqual(labels, ["Add frame “Sulphur”", "Add JPEG", "Rename frame"]);
  const text = outline(workflow);
  assert.match(text, /frame_1 "S II" \(red\): columns 0-1, rows 0-\d+: node_1, node_4, node_2/);
  assert.match(text, /node_4 at column 0, rows \d+-\d+, in frame_1 "S II": JPEG/);
  assert.doesNotMatch(text, /node_3 at [^:]*in frame_1/);

  const tidy = apply(workflow, [{ op: "tidy" }]).workflow;
  assert.match(
    outline(tidy),
    /frame_1 "S II" \(red\): [^:]*: node_1, node_4, node_2|frame_1 "S II" \(red\): [^:]*: node_1, node_2, node_4/,
  );
  const moved = apply(tidy, [{ op: "move", frame: "frame_1", at: { column: 3, row: 0 } }]).workflow;
  assert.match(outline(moved), /frame_1 "S II" \(red\): columns 3-/);
  assert.equal(apply(moved, [{ op: "unframe", frame: "frame_1" }]).workflow.layout.frames, undefined);

  assert.throws(() => apply(workflow, [{ op: "frame", steps: ["node_2", "node_3"] }]), /it would overlap the frame “S II”/);
  assert.throws(() => apply(workflow, [{ op: "reframe", frame: "frame_9", title: "x" }]), /there is no frame frame_9/);
  assert.throws(() => apply(workflow, [{ op: "frame", title: "x" }]), /around what\?/);
  assert.throws(
    () => apply(workflow, [{ op: "add", tool: "tool_app_jpeg", frame: "frame_1", at: { column: 9, row: 0 } }]),
    /is not in frame_1/,
  );
});

test("an image is measured from what is kept beside its picture: levels, black and blown, sky, subject, colour and evenness", () => {
  // a histogram of 101 levels: level n is n / 100
  const counts = new Uint32Array(101);
  counts[0] = 10;
  counts[8] = 880;
  counts[50] = 100;
  counts[100] = 10;
  assert.equal(levelBelow(counts, 0.01), 0);
  assert.equal(levelBelow(counts, 0.5), 0.08);
  assert.equal(levelBelow(counts, 0.95), 0.5);
  assert.equal(levelBelow(counts, 0.999), 1);
  assert.equal(shareFrom(counts, 0.99), 0.01);
  assert.equal(shareFrom(counts, 0.5), 0.11);

  // 24 × 16 reduced pixels: sky at 0.08 with one hot pixel (a star) in every block, a subject of 0.5 in the
  // middle, and in blue a sky that is brighter on the right half
  const width = 24;
  const height = 16;
  const channel = (sky: (x: number) => number): Float32Array =>
    Float32Array.from({ length: width * height }, (_, at) => {
      const x = at % width;
      const y = Math.floor(at / width);
      if (x % 2 === 0 && y % 2 === 0) return 1;
      return x >= 10 && x < 14 && y >= 6 && y < 10 ? 0.5 : sky(x);
    });
  const values = { width, height, channels: [channel(() => 0.08), channel(() => 0.08), channel((x) => (x < 12 ? 0.08 : 0.1))] };
  const blocks = blockMedians(values);
  assert.deepEqual([blocks.columns, blocks.rows], [12, 8]);
  assert.equal(blocks.channels[0]?.[0], Math.fround(0.08)); // (the star of the block does not move its median)
  assert.equal(blocks.channels[0]?.[3 * 12 + 5], 0.5);

  const statistics = { median: 0.08, mad: 0.01, minimum: 0, maximum: 1, mean: 0.1 };
  const report = measureReport({
    statistics: [statistics, statistics, statistics],
    histogram: { bins: 101, channels: [counts, counts, counts] },
    values,
  }).split("\n");
  const line = (start: string): string => report.find((candidate) => candidate.trimStart().startsWith(start)) ?? "";
  assert.match(line("median"), /^ {2}median +0\.0800 +0\.0800 +0\.0800$/);
  assert.match(line("at 0"), /1\.00 % +1\.00 % +1\.00 % +\(black/);
  assert.match(line(">= 0.99"), /1\.00 % +1\.00 % +1\.00 % +\(blown/);
  assert.match(line("noise"), /0\.0148 +0\.0148 +0\.0148/);
  assert.match(line("darkest 10 %"), /0\.0800 +0\.0800 +0\.0800 .*colour: R \+0\.0 %, G \+0\.0 %, B \+0\.0 % of their mean \(neutral\)/);
  assert.match(line("brightest 5 %"), /0\.5000 +0\.5000 +0\.5000/);
  assert.equal(line("the subject is"), "  the subject is 0.4200 above the sky, 6.3 times it");
  // the map: flat in red, and in blue a step of 0.02, which is 1.3 of the noise, down the middle
  const map = (name: string): string[] =>
    report.slice(report.findIndex((candidate) => candidate.startsWith(`${name}: each block`)) + 1).slice(0, 8);
  assert.match(report.find((candidate) => candidate.startsWith("R: ")) ?? "", /the darker half of the blocks spans 0\.00\)/);
  assert.equal(map("R")[0], `  ${"    0.0".repeat(12)}`);
  assert.equal(map("B")[0], `  ${"    0.0".repeat(6)}${"    1.3".repeat(6)}`);
  assert.match(map("R")[3] ?? "", /^ {2}( {4}0\.0){5}( {3}28\.3){2}( {4}0\.0){5}$/);

  // a grey image has no colour to tell, and a blank one no map
  const grey = measureReport({
    statistics: [{ ...statistics, mad: 0 }],
    histogram: { bins: 101, channels: [counts] },
    values: { width, height, channels: [channel(() => 0.08)] },
  });
  assert.match(grey, /^1 channel \(grey\)/);
  assert.doesNotMatch(grey, /colour:|each block less the sky/);
});

test("add makes a step as the editor does under the app's settings: the sensor in a spectrophotometric calibration, inside a block too", async () => {
  const { defaultSettings } = await import("@fasterism/shared/settings");
  const settings = { ...defaultSettings(), sensor: { spccName: "ZWO ASI2600MM", colour: false } };
  const sensorsIn = (workflow: ReadonlyWorkflow): unknown[] => {
    const found: unknown[] = [];
    const walk = (node: unknown): void => {
      if (typeof node !== "object" || node === null) return;
      if ("tool" in node && node.tool === "tool_siril_spcc" && "params" in node && typeof node.params === "object" && node.params !== null)
        found.push("monoSensor" in node.params ? node.params.monoSensor : undefined);
      for (const value of Object.values(node)) walk(value);
    };
    walk(workflow.graph);
    return found;
  };
  const operations = parseOperations([
    { op: "add", tool: "tool_siril_spcc" },
    { op: "add", tool: "standard_linear_colour" },
  ]);
  assert.deepEqual(sensorsIn(applyOperations(emptyWorkflow(), operations, { settings }).workflow), ["ZWO ASI2600MM", "ZWO ASI2600MM"]);
  // without the settings, as the tool and the block have it
  const spcc = findTool("tool_siril_spcc");
  assert.ok(spcc !== undefined && spcc.kind === "siril");
  const fields: Readonly<Record<string, unknown>> = spcc.fields;
  const fallback = fields["monoSensor"];
  assert.ok(typeof fallback === "object" && fallback !== null && "default" in fallback);
  assert.deepEqual(sensorsIn(applyOperations(emptyWorkflow(), operations).workflow), [fallback.default, fallback.default]);
});
