// The curve of Siril's stretches (shared/src/tool/ghs.ts) against Siril 1.4.4 itself: what its ght, modasinh,
// linstretch and their inverses gave for a greyscale image of known 32-bit values (32-bit FITS in and out), one
// row per run (the value put in, what came out). How the colour models apply the curve is checked in the web
// app (steps/ghs/ghs-render.spec.ts).
import assert from "node:assert/strict";
import test from "node:test";
import {
  appliedTo,
  autoBlackPointOf,
  BLACK_POINT_RANGE,
  blackPointIsAutomatic,
  ghsSettingsOf,
  ghsTransfer,
  INTENSITY_RANGE,
  isIdentity,
  keepsLinearity,
  resolvedGhs,
  STRENGTH_RANGE,
} from "../src/tool/ghs.ts";
import { toolById } from "../src/tool/registry.ts";

const RUNS: readonly { name: string; command: string; params: Record<string, unknown>; samples: readonly (readonly [number, number])[] }[] =
  [
    {
      name: "b0",
      command: "ght -D=3 -B=0 -SP=0.01",
      params: { stretch: "ght", strength: 3, intensity: 0, symmetryPoint: 0.01 },
      samples: [
        [0, 0],
        [0.03125, 0.4320771098136902],
        [0.125, 0.9051101803779602],
        [0.1875, 0.9712145328521729],
        [0.25, 0.991267740726471],
        [0.375, 0.9991964101791382],
        [0.5, 0.9999260306358337],
        [0.75, 0.9999993443489075],
        [1, 1],
        [1.4467592336586677e-5, 0.00019441673066467047],
        [0.0003906250058207661, 0.005267739295959473],
        [0.007407407276332378, 0.10689786076545715],
        [0.031785301864147186, 0.4378497898578644],
        [0.08437500149011612, 0.7939608097076416],
        [0.18775860965251923, 0.9713562726974487],
      ],
    },
    {
      name: "b1",
      command: "ght -D=4 -B=1 -SP=0.01",
      params: { stretch: "ght", strength: 4, intensity: 1, symmetryPoint: 0.01 },
      samples: [
        [0, 0],
        [0.03125, 0.6625063419342041],
        [0.125, 0.9089831709861755],
        [0.1875, 0.9424129128456116],
        [0.25, 0.9596872329711914],
        [0.375, 0.9773513674736023],
        [0.5, 0.9863337278366089],
        [0.75, 0.9954186081886292],
        [1, 1],
        [1.4467592336586677e-5, 0.00024715348263271153],
        [0.0003906250058207661, 0.006762320641428232],
        [0.007407407276332378, 0.17057786881923676],
        [0.031785301864147186, 0.6671574711799622],
        [0.08437500149011612, 0.8631671667098999],
        [0.18775860965251923, 0.9425070285797119],
      ],
    },
    {
      name: "b6",
      command: "ght -D=5 -B=6 -SP=0.005",
      params: { stretch: "ght", strength: 5, intensity: 6, symmetryPoint: 0.005 },
      samples: [
        [0, 0],
        [0.03125, 0.7128260135650635],
        [0.125, 0.8527123928070068],
        [0.1875, 0.8860326409339905],
        [0.25, 0.9081445336341858],
        [0.375, 0.9373823404312134],
        [0.5, 0.9568736553192139],
        [0.75, 0.9827266335487366],
        [1, 0.9999999403953552],
        [1.4467592336586677e-5, 0.00032210975768975914],
        [0.0003906250058207661, 0.009022827260196209],
        [0.007407407276332378, 0.45383569598197937],
        [0.031785301864147186, 0.7148790955543518],
        [0.08437500149011612, 0.8176668882369995],
        [0.18775860965251923, 0.8861414790153503],
      ],
    },
    {
      name: "b12 strong",
      command: "ght -D=9 -B=12 -SP=0.002",
      params: { stretch: "ght", strength: 9, intensity: 12, symmetryPoint: 0.002 },
      samples: [
        [0, 0],
        [0.03125, 0.8648261427879333],
        [0.125, 0.924656093120575],
        [0.1875, 0.9404966235160828],
        [0.25, 0.9513691663742065],
        [0.375, 0.9662138819694519],
        [0.5, 0.9764246940612793],
        [0.75, 0.9903863072395325],
        [1, 0.9999999403953552],
        [1.4467592336586677e-5, 0.0003992438723798841],
        [0.0003906250058207661, 0.012047253549098969],
        [0.007407407276332378, 0.7847765684127808],
        [0.031785301864147186, 0.8656269311904907],
        [0.08437500149011612, 0.9086687564849854],
        [0.18775860965251923, 0.9405494332313538],
      ],
    },
    {
      name: "lp hp",
      command: "ght -D=4 -B=3 -LP=0.05 -SP=0.1 -HP=0.5",
      params: { stretch: "ght", strength: 4, intensity: 3, shadowsLinearTo: 0.05, symmetryPoint: 0.1, highlightsLinearFrom: 0.5 },
      samples: [
        [0, 0],
        [0.03125, 0.05867771804332733],
        [0.125, 0.7113140225410461],
        [0.1875, 0.8295162916183472],
        [0.25, 0.8713427186012268],
        [0.375, 0.9114279747009277],
        [0.5, 0.9327914118766785],
        [0.75, 0.9663956761360168],
        [1, 1],
        [1.4467592336586677e-5, 2.7165609935764223e-5],
        [0.0003906250058207661, 0.0007334714755415916],
        [0.007407407276332378, 0.013908792287111282],
        [0.031785301864147186, 0.05968284606933594],
        [0.08437500149011612, 0.2111872434616089],
        [0.18775860965251923, 0.8297615051269531],
      ],
    },
    {
      name: "hp=sp",
      command: "ght -D=4 -B=10 -SP=0.05 -HP=0.05",
      params: { stretch: "ght", strength: 4, intensity: 10, symmetryPoint: 0.05, highlightsLinearFrom: 0.05 },
      samples: [
        [0, 0],
        [0.03125, 0.0013536959886550903],
        [0.125, 0.08403593301773071],
        [0.1875, 0.14946195483207703],
        [0.25, 0.21488796174526215],
        [0.375, 0.3457399904727936],
        [0.5, 0.4765920042991638],
        [0.75, 0.7382960915565491],
        [1, 1.0000001192092896],
        [1.4467592336586677e-5, 3.9130875961745915e-7],
        [0.0003906250058207661, 1.0592562830424868e-5],
        [0.007407407276332378, 0.0002175151603296399],
        [0.031785301864147186, 0.0013941586948931217],
        [0.08437500149011612, 0.04150902479887009],
        [0.18775860965251923, 0.14973266422748566],
      ],
    },
    {
      name: "sp mid",
      command: "ght -D=2 -B=2 -LP=0.2 -SP=0.5 -HP=0.8",
      params: { stretch: "ght", strength: 2, intensity: 2, shadowsLinearTo: 0.2, symmetryPoint: 0.5, highlightsLinearFrom: 0.8 },
      samples: [
        [0, 0],
        [0.03125, 0.01411865372210741],
        [0.125, 0.05647461488842964],
        [0.1875, 0.08471192419528961],
        [0.25, 0.1154678612947464],
        [0.375, 0.21483135223388672],
        [0.5, 0.5],
        [0.75, 0.8845321536064148],
        [1, 1],
        [1.4467592336586677e-5, 6.536413820867892e-6],
        [0.0003906250058207661, 0.00017648316861595958],
        [0.007407407276332378, 0.003346643876284361],
        [0.031785301864147186, 0.014360501430928707],
        [0.08437500149011612, 0.038120366632938385],
        [0.18775860965251923, 0.08482876420021057],
      ],
    },
    {
      name: "modasinh",
      command: "modasinh -D=4 -LP=0.005 -SP=0.01",
      params: { stretch: "modasinh", strength: 4, shadowsLinearTo: 0.005, symmetryPoint: 0.01 },
      samples: [
        [0, 0],
        [0.03125, 0.28911226987838745],
        [0.125, 0.5863215923309326],
        [0.1875, 0.6692507266998291],
        [0.25, 0.727153480052948],
        [0.375, 0.807794988155365],
        [0.5, 0.864501416683197],
        [0.75, 0.9439166784286499],
        [1, 0.9999999403953552],
        [1.4467592336586677e-5, 0.00014436057244893163],
        [0.0003906250058207661, 0.0038977356161922216],
        [0.007407407276332378, 0.0742466077208519],
        [0.031785301864147186, 0.29273492097854614],
        [0.08437500149011612, 0.5040318369865417],
        [0.18775860965251923, 0.6695297956466675],
      ],
    },
    {
      name: "linstretch",
      command: "linstretch -BP=0.01",
      params: { stretch: "linstretch", blackPoint: 0.01 },
      samples: [
        [0, 0],
        [0.03125, 0.021464645862579346],
        [0.125, 0.11616161465644836],
        [0.1875, 0.17929291725158691],
        [0.25, 0.24242423474788666],
        [0.375, 0.36868688464164734],
        [0.5, 0.49494948983192444],
        [0.75, 0.747474730014801],
        [1, 1],
        [1.4467592336586677e-5, 0],
        [0.0003906250058207661, 0],
        [0.007407407276332378, 0],
        [0.031785301864147186, 0.02200535498559475],
        [0.08437500149011612, 0.0751262679696083],
        [0.18775860965251923, 0.17955414950847626],
      ],
    },
    {
      name: "inverse b6",
      command: "invght -D=5 -B=6 -SP=0.005",
      params: { inverse: true, stretch: "ght", strength: 5, intensity: 6, symmetryPoint: 0.005 },
      samples: [
        [0, 0],
        [0.03125, 0.0012352531775832176],
        [0.125, 0.0035192910581827164],
        [0.1875, 0.004353968892246485],
        [0.25, 0.004893434699624777],
        [0.375, 0.00600281311199069],
        [0.5, 0.008728532120585442],
        [0.75, 0.04313965141773224],
        [1, 1],
        [1.4467592336586677e-5, 6.496520086329838e-7],
        [0.0003906250058207661, 1.753963078954257e-5],
        [0.007407407276332378, 0.0003228714340366423],
        [0.031785301864147186, 0.001253732480108738],
        [0.08437500149011612, 0.0027293856255710125],
        [0.18775860965251923, 0.0043567088432610035],
      ],
    },
    {
      name: "inverse lp hp",
      command: "invght -D=4 -B=3 -LP=0.05 -SP=0.1 -HP=0.5",
      params: {
        inverse: true,
        stretch: "ght",
        strength: 4,
        intensity: 3,
        shadowsLinearTo: 0.05,
        symmetryPoint: 0.1,
        highlightsLinearFrom: 0.5,
      },
      samples: [
        [0, 0],
        [0.03125, 0.016642816364765167],
        [0.125, 0.06377909332513809],
        [0.1875, 0.08036910742521286],
        [0.25, 0.08932508528232574],
        [0.375, 0.09786118566989899],
        [0.5, 0.10218941420316696],
        [0.75, 0.13666383922100067],
        [1, 1],
        [1.4467592336586677e-5, 7.705007192271296e-6],
        [0.0003906250058207661, 0.00020803521329071373],
        [0.007407407276332378, 0.0039449636824429035],
        [0.031785301864147186, 0.016927901655435562],
        [0.08437500149011612, 0.04493560642004013],
        [0.18775860965251923, 0.0804179310798645],
      ],
    },
    {
      name: "inverse modasinh",
      command: "invmodasinh -D=4 -LP=0.005 -SP=0.01",
      params: { inverse: true, stretch: "modasinh", strength: 4, shadowsLinearTo: 0.005, symmetryPoint: 0.01 },
      samples: [
        [0, 0],
        [0.03125, 0.0031318264082074165],
        [0.125, 0.012334789149463177],
        [0.1875, 0.018663402646780014],
        [0.25, 0.025911035016179085],
        [0.375, 0.046417735517024994],
        [0.5, 0.08278708904981613],
        [0.75, 0.28028982877731323],
        [1, 1.000000238418579],
        [1.4467592336586677e-5, 1.4499196367978584e-6],
        [0.0003906250058207661, 3.914783155778423e-5],
        [0.007407407276332378, 0.0007423588540405035],
        [0.031785301864147186, 0.0031854736153036356],
        [0.08437500149011612, 0.008394156582653522],
        [0.18775860965251923, 0.018691010773181915],
      ],
    },
  ];

for (const run of RUNS) {
  test(`${run.name} gives what Siril's ${run.command} gave`, () => {
    const transfer = ghsTransfer(ghsSettingsOf(run.params));
    for (const [x, y] of run.samples) assert.ok(Math.abs(transfer(x) - y) < 5e-7, `${run.name}: ${x} → ${transfer(x)}, Siril gave ${y}`);
  });
}

test("no strength is no stretch (Siril refuses to be given -D=0)", () => {
  const transfer = ghsTransfer(ghsSettingsOf({ strength: 0, intensity: 4, symmetryPoint: 0.1 }));
  for (const x of [0, 1e-5, 0.03, 0.5, 1]) assert.equal(transfer(x), x);
});

test("the inverse curve undoes the curve", () => {
  for (const params of [
    { strength: 5, intensity: 6, symmetryPoint: 0.005 },
    { strength: 4, intensity: 3, symmetryPoint: 0.1, shadowsLinearTo: 0.05, highlightsLinearFrom: 0.5 },
    { strength: 2, intensity: 0, symmetryPoint: 0.05 },
    { stretch: "modasinh", strength: 4, symmetryPoint: 0.01, shadowsLinearTo: 0.005 },
  ]) {
    const forward = ghsTransfer(ghsSettingsOf(params));
    const back = ghsTransfer(ghsSettingsOf({ ...params, inverse: true }));
    for (let x = 0; x <= 1; x += 1 / 64) assert.ok(Math.abs(back(forward(x)) - x) < 1e-7, `${JSON.stringify(params)} at ${x}`);
  }
});

test("settings out of range are brought into it, the linear ends to their side of the symmetry point", () => {
  const settings = ghsSettingsOf({
    strength: 30,
    intensity: -40,
    blackPoint: -7,
    symmetryPoint: 0.2,
    shadowsLinearTo: 0.5,
    highlightsLinearFrom: 0.1,
    stretch: "nonsense",
    channels: "RGB",
    colourModel: "lightness",
  });
  assert.equal(settings.strength, STRENGTH_RANGE.max);
  assert.equal(settings.intensity, INTENSITY_RANGE.min);
  assert.equal(settings.blackPoint, BLACK_POINT_RANGE.min);
  assert.equal(ghsSettingsOf({ intensity: 99 }).intensity, INTENSITY_RANGE.max);
  // what a step of the tool can hold is within what is read of it
  const fields = toolById("tool_siril_ght").fields;
  for (const [field, range] of [
    [fields.strength, STRENGTH_RANGE],
    [fields.intensity, INTENSITY_RANGE],
    [fields.blackPoint, BLACK_POINT_RANGE],
  ] as const) {
    assert.ok(field.min >= range.min && field.max <= range.max, `${field.label}: ${field.min} to ${field.max}`);
  }
  assert.equal(settings.shadowsLinearTo, 0.2);
  assert.equal(settings.highlightsLinearFrom, 0.2);
  assert.equal(settings.stretch, "ght");
  assert.equal(settings.channels, "all");
  assert.equal(settings.colourModel, "independent");
});

test("what changes nothing, and what keeps a linear image linear", () => {
  assert.ok(isIdentity(ghsSettingsOf({})));
  assert.ok(isIdentity(ghsSettingsOf({ strength: 0, blackPoint: 0.1 })), "the black point is linstretch's only");
  assert.ok(!isIdentity(ghsSettingsOf({ strength: 0.1 })));
  assert.ok(keepsLinearity(ghsSettingsOf({ stretch: "linstretch", blackPoint: 0.01 })));
  assert.ok(!keepsLinearity(ghsSettingsOf({ strength: 2, symmetryPoint: 0.01 })));
});

test("how Siril applies the stretch to the channels of an image", () => {
  const applied = (params: Record<string, unknown>, channels = 3): unknown => appliedTo(ghsSettingsOf(params), channels);
  assert.deepEqual(applied({}), { channels: [0, 1, 2], model: "independent" });
  assert.deepEqual(applied({ channels: "RB", colourModel: "even" }), { channels: [0, 2], model: "even" });
  // a luminance of some of the channels is weighted evenly, and the saturation takes them all
  assert.deepEqual(applied({ channels: "GB", colourModel: "human" }), { channels: [1, 2], model: "even" });
  assert.deepEqual(applied({ channels: "G", colourModel: "sat" }), { channels: [0, 1, 2], model: "sat" });
  // linstretch has no luminance
  assert.deepEqual(applied({ stretch: "linstretch", colourModel: "human", channels: "R" }), { channels: [0], model: "independent" });
  // a greyscale image is stretched as it is
  assert.deepEqual(applied({ channels: "B", colourModel: "sat" }, 1), { channels: [0], model: "independent" });
});

test("the automatic black point is the screen stretch's, from the channels stretched", () => {
  const channels = [
    { median: 0.0006, mad: 0.00003 },
    { median: 0.0008, mad: 0.00005 },
    { median: 0.0006, mad: 0.00003 },
  ];
  const linear = ghsSettingsOf({ stretch: "linstretch", autoBlackPoint: true, blackPoint: 0.1 });
  assert.ok(blackPointIsAutomatic(linear));
  assert.ok(!blackPointIsAutomatic(ghsSettingsOf({ autoBlackPoint: true })), "linstretch's only");
  const linked = (0.0006 + 0.0008 + 0.0006) / 3 - 2.8 * 1.4826 * (0.00011 / 3);
  assert.equal(autoBlackPointOf(linear, channels), Number(linked.toFixed(6)));
  assert.equal(autoBlackPointOf({ ...linear, channels: "G" }, channels), Number((0.0008 - 2.8 * 1.4826 * 0.00005).toFixed(6)));
  assert.equal(autoBlackPointOf({ ...linear, blackPointSigma: 0 }, channels), Number(((0.0006 + 0.0008 + 0.0006) / 3).toFixed(6)));
  assert.equal(autoBlackPointOf({ ...linear, colourModel: "sat" }, channels), undefined);
  // a greyscale image has its one channel, whatever the settings
  assert.equal(
    autoBlackPointOf({ ...linear, colourModel: "sat", channels: "B" }, [channels[0]!]),
    Number((0.0006 - 2.8 * 1.4826 * 0.00003).toFixed(6)),
  );

  // resolved: the automatic one in place of the step's own, where the statistics are there
  assert.equal(resolvedGhs(linear, channels).blackPoint, autoBlackPointOf(linear, channels));
  assert.equal(resolvedGhs(linear, undefined).blackPoint, 0.1);
  assert.equal(resolvedGhs({ ...linear, autoBlackPoint: false }, channels).blackPoint, 0.1);
  assert.equal(ghsSettingsOf({ blackPointSigma: -30 }).blackPointSigma, -10);
  assert.equal(ghsSettingsOf({}).blackPointSigma, -2.8);
});
