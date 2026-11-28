// Siril's PixelMath as the Pixel math step reads it (tool/sirilpm.ts), works it out (tool/sirilpm-evaluate.ts)
// and runs it (tool/sirilscript.ts). Every value said to be Siril's here was seen from Siril 1.4.4's `pm` on
// images of known pixels; what it gives on whole images is pinned by the fixtures of the step's editor
// (web/src/app/workflow/steps/pixelmath/pixelmath.siril.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultParams } from "../src/tool/definition.ts";
import { PM } from "../src/tool/siril.ts";
import { sirilScript, type ScriptContext } from "../src/tool/sirilscript.ts";
import {
  commandExpression,
  formatG,
  parameterConstants,
  parseParameters,
  parsePm,
  PM_IMAGES,
  pmImage,
  pmSettingsOf,
  withParameters,
  withParameterValue,
  withStatistics,
  withoutSpaces,
} from "../src/tool/sirilpm.ts";
import { cFac, cNcr, cPow, checkPm, compilePm, pmError, pmPlan, runPm, statisticsUsed } from "../src/tool/sirilpm-evaluate.ts";
import { histogramMedian, sirilStatistic } from "../src/tool/sirilpm-statistics.ts";

/** The value of a text with no image in it, as Siril works it out. */
function value(source: string): number {
  const parsed = parsePm(withoutSpaces(source).text, () => false);
  assert.ok("node" in parsed, `${source}: ${"error" in parsed ? parsed.error.message : ""}`);
  return compilePm(parsed.node, [])(new Float64Array(0));
}

/** The value of a text of one image at a sample. */
function at(source: string, sample: number): number {
  const parsed = parsePm(withoutSpaces(source).text, (name) => name === "I1");
  assert.ok("node" in parsed, source);
  return compilePm(parsed.node, ["I1"])(Float64Array.of(sample));
}

const fails = (source: string): string => {
  const parsed = parsePm(withoutSpaces(source).text, (name) => name === "I1");
  assert.ok("error" in parsed, `${source} was read`);
  return parsed.error.message;
};

test("the images are I1 … I10: I1 on the image the step works on, the rest on ports of their own", () => {
  assert.deepEqual(
    PM_IMAGES.map((image) => `${image.name}:${image.port}`),
    ["I1:in_image", ...[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `I${n}:in_i${n}`)],
  );
  assert.deepEqual(
    PM.inputs.map((port) => port.id),
    [...PM_IMAGES.map((image) => image.port), "in_mask"],
  );
  // the third and later are shown as they come into use; only I1 takes a set
  assert.deepEqual(
    PM.inputs.filter((port) => "progressive" in port && port.progressive).map((port) => port.label),
    ["I3", "I4", "I5", "I6", "I7", "I8", "I9", "I10"],
  );
  assert.deepEqual(
    PM.inputs.filter((port) => "mappable" in port && port.mappable).map((port) => port.id),
    ["in_image"],
  );
  assert.equal(pmImage("I11"), undefined);
  assert.equal(pmImage("i1"), undefined, "names are case-sensitive");
});

test("precedence as Siril's: the comma, && and || on one level, the comparisons, + - ~, * / %, ^ from the left", () => {
  assert.equal(value("1 || 0 && 0"), 0);
  assert.equal(value("1 < 2 < 3"), 1);
  assert.equal(value("0.6 > 0.2 + 0.3"), 1);
  assert.equal(value("2^3^2"), 64);
  assert.equal(value("2 + 3 * 4 % 5"), 4);
  assert.equal(value("(1, 0.5)"), 0.5);
  assert.equal(value("1 2"), 12, "spaces are taken out first");
  assert.equal(value("1e-1 + .5 + 5."), 5.6);
  assert.equal(value("0x10"), 16);
});

test("what stands in front of a value binds tighter than ^, and is read as Siril reads it", () => {
  assert.equal(value("-2^2"), 4);
  assert.equal(at("~I1", 0.25), 0.75);
  assert.equal(at("~I1*0.5", 0.2), 0.4);
  assert.equal(at("-~I1", 0.3), 0.3, "- and ~ each flip a sign, and two flips are none");
  assert.equal(at("~~I1", 0.3), 0.3);
  assert.equal(at("!-I1", 0), 1, "after !, a - counts for nothing");
  assert.equal(at("~!I1", 0), -1, "~ in front of ! is a minus");
  assert.equal(value("!0+1"), 2);
  assert.equal(value("!!5"), 1);
  assert.equal(at("I1~0.3", 0.2), 0.8, "x ~ y is 1 − x");
});

test("Siril's functions: iif chooses where its condition is above 0, x/0 is 1, min and max as C macros", () => {
  assert.equal(value("iif(-1, 1, 2)"), 2);
  assert.equal(value("iif(0.5, 1, 2)"), 1);
  assert.equal(value("1/0*0+0.5"), 0.5);
  assert.ok(Number.isNaN(value("1%0")));
  assert.ok(Number.isNaN(value("max(1, sqrt(-1))")));
  assert.equal(value("max(sqrt(-1), 1)"), 1);
  assert.equal(value("mtf(0.25, 0.5)"), 0.75);
  assert.equal(value("mtf(0.25, 1.5)"), 1.125, "nothing held");
  assert.equal(value("log(100) + log10(1000) + ln(e) + log2(8)"), 9);
  assert.equal(value("atan2(1, 1)"), Math.PI / 4);
  assert.equal(value("atanh(0.5, 7)"), Math.atanh(0.5), "atanh takes two, and uses the first");
  assert.equal(value("pi() + pi"), 2 * Math.PI);
  assert.equal(value("sqrt.25"), 0.5, "a function of one takes the value after it");
  assert.equal(value("sqrt(1, 0.25)"), 0.5, "and in brackets a list");
  assert.equal(cFac(2.5), 2);
  assert.ok(Number.isNaN(cFac(-1)));
  assert.equal(cFac(20), 2432902008176640000);
  assert.equal(cFac(21), Number.POSITIVE_INFINITY, "past 64 bits");
  assert.equal(cNcr(5, 2), 10);
  assert.equal(value("npr(5, 2)"), 20);
  assert.ok(Number.isNaN(cNcr(2, 5)));
  assert.equal(cPow(1, Number.NaN), 1);
  assert.equal(cPow(-2, 3), -8);
  assert.ok(Number.isNaN(cPow(-8, 1 / 3)));
});

test("what Siril does not read is said where it is", () => {
  assert.match(fails("SQRT(I1)"), /case-sensitive \(sqrt\)/);
  assert.match(fails("atanh(I1)"), /atanh takes 2/);
  assert.match(fails("max(I1)"), /max takes 2 values/);
  assert.match(fails("I1 +"), /missing at the end/);
  assert.match(fails("(I1"), /not closed/);
  assert.match(fails("I1)"), /closes nothing/);
  assert.match(fails("I1 $ 2"), /cannot read “\$”/);
  assert.match(fails("I1 = 2"), /cannot read|cannot follow/);
  assert.match(fails("foo"), /no image and no function/);
  assert.match(fails("I2"), /Nothing is connected to I2/);
  assert.match(fails("2 I1"), /cannot follow|operator is missing/);
  assert.match(fails("sqrt I1"), /no image and no function/, "sqrtI1 is one name once the space is out");
});

test("parameters go in as text, after the spaces are out, where operators, brackets, commas or an end are around them", () => {
  const put = (expression: string, parameters: string): string => withParameters(expression, parseParameters(parameters).parameters).text;
  assert.equal(put("a * I1 + b", "a=0.5, b = 0.1"), "0.5*I1+0.1");
  assert.equal(put("2*f", "f=1+1"), "2*1+1", "the value as it is written");
  assert.equal(put("ab*I1+a", "a=0.25"), "ab*I1+0.25", "not inside another name");
  assert.equal(put("ab*I1+a", "a=0.25,ab=2"), "2*I1+0.25");
  assert.equal(put("a+a2", "a=3"), "3+a2");
  assert.deepEqual(parseParameters("a=1,").problems.length, 1, "Siril refuses a comma at the end");
  assert.deepEqual(parseParameters("a==1").problems.length, 1);
  assert.deepEqual(parseParameters("").parameters, []);
  // a parameter whose value is a number can be a setting of a composite: written back with the rest as it was typed
  assert.deepEqual(parameterConstants("k = 0.35, f=(1+I2), g=-2"), [
    { name: "k", value: 0.35 },
    { name: "g", value: -2 },
  ]);
  assert.equal(withParameterValue("k = 0.35, f=(1+I2)", "k", 0.5), "k = 0.5, f=(1+I2)");
  assert.equal(withParameterValue("k = 0.35, f=(1+I2)", "f", 0.5), undefined);
});

test("statistics go in as %g text, from the left, until the first name(name) that is not one", () => {
  assert.equal(formatG(0.229124123), "0.229124");
  assert.equal(formatG(0.0000123456789), "1.23457e-05");
  assert.equal(formatG(4000), "4000");
  assert.equal(formatG(1234567), "1.23457e+06");
  assert.equal(formatG(-0.5), "-0.5");
  assert.equal(formatG(0), "0");
  const put = (source: string): string =>
    withStatistics(withoutSpaces(source), (use) => (use.statistic === "median" ? 0.25 : 2)).traced.text;
  assert.equal(put("I1 - med(I1) + 3*noise(I2)"), "I1-0.25+3*2");
  assert.equal(put("median(I1) + mdev(I1) + w(I1) + h(I1)"), "0.25+2+2+2");
  assert.equal(put("mean(2) + I1"), "0+I1", "of no image: 0");
  assert.equal(put("sqrt(I1)*med(I1)"), "sqrt(I1)*med(I1)", "stopped at sqrt(I1)");
  assert.equal(put("med(I1)*sqrt(I1)"), "0.25*sqrt(I1)");
  assert.equal(put("sqrt((I1))*med(I1)"), "sqrt((I1))*0.25");
  assert.equal(put("max(I1, I2) + max(I1)"), "max(I1,I2)+2", "two arguments: the pixel's");
  const settings = pmSettingsOf({ expression: "I1 - med(I1) + 3*noise(I2) + mean(I1)" });
  assert.deepEqual(statisticsUsed(settings), [
    { image: "I1", statistic: "median" },
    { image: "I2", statistic: "noise" },
    { image: "I1", statistic: "mean" },
  ]);
});

test("the editor says what Siril will refuse, where it was typed", () => {
  const connected = new Set(["I1", "I2"]);
  const said = (params: Record<string, unknown>) => checkPm(pmSettingsOf(params), { connected });
  assert.deepEqual(said({ expression: "I1*0.5 + I2*0.5" }).expression, []);
  const stopped = said({ expression: "sqrt(I1) * med(I1)" }).expression;
  assert.equal(stopped.length, 1);
  assert.match(stopped[0]?.message ?? "", /sqrt\(I1\) comes first.*sqrt\(\(I1\)\)/);
  assert.deepEqual([stopped[0]?.start, stopped[0]?.end], [11, 14], "at med, as typed");
  assert.match(said({ expression: "0.5" }).expression[0]?.message ?? "", /names no image/);
  assert.match(said({ expression: "I3 * 2" }).expression[0]?.message ?? "", /Nothing is connected to I3/);
  assert.equal(said({ expression: "mean(2) + I1" }).expression[0]?.severity, "warning");
  // an error in a parameter's value is said where the parameter is named
  const inValue = said({ expression: "I1 * k", parameters: "k=0.5)" }).expression[0];
  assert.deepEqual([inValue?.start, inValue?.end], [5, 6]);
  // only the expressions that are used are checked
  assert.deepEqual(said({ expression: "", singleExpression: false, expressionRed: "I1", expressionGreen: "I2", expressionBlue: "I1*I2" }), {
    expression: [],
    expressionRed: [],
    expressionGreen: [],
    expressionBlue: [],
    parameters: [],
  });
  assert.match(
    pmError(pmSettingsOf({ singleExpression: false, expressionRed: "I1", expressionGreen: "0", expressionBlue: "I1" }), { connected }) ??
      "",
    /^The expression of green: The expression names no image/,
  );
  assert.match(
    pmError(pmSettingsOf({ expression: "I1+I2" }), {
      connected,
      images: { I1: { channels: 1, width: 10, height: 10 }, I2: { channels: 1, width: 10, height: 12 } },
    }) ?? "",
    /I2 is 10 × 12 pixels and I1 10 × 10/,
  );
});

const context = (images: Readonly<Record<string, { width: number; height: number; channels: number }>>): ScriptContext => {
  const ports = (name: string): string => pmImage(name)?.port ?? "";
  const first = images["I1"];
  return {
    connected: new Set(Object.keys(images).map(ports)),
    ...(first ? { image: first } : {}),
    others: Object.fromEntries(Object.entries(images).map(([name, size]) => [ports(name), size])),
  };
};
const MONO = { width: 100, height: 80, channels: 1 };
const COLOUR = { width: 100, height: 80, channels: 3 };
const script = (params: Record<string, unknown>, images: Readonly<Record<string, typeof MONO>>) =>
  sirilScript(PM, { ...defaultParams(PM), ...params }, context(images));

test("one expression over images all of one channel or all of three is one pm, each image a file of its own", () => {
  assert.deepEqual(script({ expression: "I1 * 0.5 + I2 * 0.5" }, { I1: COLOUR, I2: COLOUR }), {
    lines: ['pm "$I1$*0.5+$I2$*0.5"'],
    load: false,
    staged: [
      { port: "in_image", name: "I1" },
      { port: "in_i2", name: "I2" },
    ],
  });
  assert.deepEqual(
    script({ expression: "k*I1", parameters: "k=2", rescale: true, rescaleLow: 0.1, rescaleHigh: 0.9 }, { I1: MONO }).lines,
    ['pm "2*$I1$" -rescale 0.1 0.9'],
  );
  // statistics are Siril's to put in: the command names their images as files too
  assert.deepEqual(script({ expression: "I1 - med(I3)" }, { I1: MONO, I3: MONO }).lines, ['pm "$I1$-med($I3$)"']);
  assert.equal(
    commandExpression("I1+I10*I1", (name) => name),
    "$I1$+$I10$*$I1$",
  );
});

test("an expression for each channel, or images of one channel and of three together: split, a pm a channel, rgbcomp", () => {
  assert.deepEqual(script({ expression: "I1 + I2" }, { I1: COLOUR, I2: MONO }), {
    lines: [
      "load I1",
      "split I1_r I1_g I1_b",
      'pm "$I1_r$+$I2$"',
      "save pm_r",
      'pm "$I1_g$+$I2$"',
      "save pm_g",
      'pm "$I1_b$+$I2$"',
      "save pm_b",
      "rgbcomp pm_r pm_g pm_b -out=pm_rgb",
    ],
    load: false,
    staged: [
      { port: "in_image", name: "I1" },
      { port: "in_i2", name: "I2" },
    ],
    result: "pm_rgb.fit",
  });
  const three = script(
    { singleExpression: false, expressionRed: "I2", expressionGreen: "0.7*I3 + 0.3*I2", expressionBlue: "I3", rescale: true },
    { I1: MONO, I2: MONO, I3: MONO },
  );
  assert.deepEqual(three.lines, [
    'pm "$I2$"',
    "save pm_r",
    'pm "0.7*$I3$+0.3*$I2$"',
    "save pm_g",
    'pm "$I3$"',
    "save pm_b",
    "rgbcomp pm_r pm_g pm_b -out=pm_rgb",
    // rescaled over all three channels at once, as Siril's dialog rescales
    "load pm_rgb",
    'pm "$pm_rgb$" -rescale 0 1',
  ]);
  assert.equal(three.result, undefined);
  assert.throws(() => script({ expression: "sqrt(I1)*med(I1)" }, { I1: MONO }), /comes first/);
  assert.throws(() => script({ expression: "I1 + I2" }, { I1: MONO }), /Nothing is connected to I2/);
});

test("a plan's result: double precision stored as floats, rescaled over all channels, and read back as the app reads a file", () => {
  const images = { I1: { channels: 1 } };
  const run = (params: Record<string, unknown>, samples: readonly number[]): number[] => {
    const plan = pmPlan(pmSettingsOf(params), images, () => undefined);
    assert.ok(plan.ok, plan.ok ? "" : plan.reason);
    if (!plan.ok) return [];
    return [...(runPm(plan, [{ channels: [Float32Array.from(samples)] }], samples.length).channels[0] ?? [])];
  };
  assert.deepEqual(run({ expression: "I1*0.1" }, [0.2]), [Math.fround(Math.fround(0.2) * 0.1)]);
  // no number and infinities are 0, and above 2 anywhere is camera units: all of it divided by 65535
  assert.deepEqual(run({ expression: "sqrt(I1-0.5)" }, [0.25, 0.75]), [0, Math.fround(Math.sqrt(Math.fround(0.75) - 0.5))]);
  assert.deepEqual(run({ expression: "I1*2" }, [1, 0.5]), [2, 1], "2 is kept");
  assert.deepEqual(run({ expression: "I1*3" }, [1, 0.5]), [Math.fround(3 / 65535), Math.fround(1.5 / 65535)]);
  // (in 32-bit floats, as Siril: 0.8 · 1 / 2 + 0.1 is a little under 0.5)
  assert.deepEqual(run({ expression: "I1*2", rescale: true, rescaleLow: 0.1, rescaleHigh: 0.9 }, [0, 0.5, 1]), [
    Math.fround(0.1),
    0.4999999701976776,
    Math.fround(0.9),
  ]);
  // a colour result where an image named has colour, and one expression for each channel makes three
  const colour = pmPlan(pmSettingsOf({ expression: "I1+I2" }), { I1: { channels: 3 }, I2: { channels: 1 } }, () => undefined);
  assert.ok(colour.ok && colour.channels.length === 3);
  const three = pmPlan(
    pmSettingsOf({ singleExpression: false, expressionRed: "I1", expressionGreen: "I1", expressionBlue: "I1" }),
    images,
    () => undefined,
  );
  assert.ok(three.ok && three.channels.length === 3);
});

test("the statistics as Siril works them out: 0 left out of all but min and max, the median from a histogram", () => {
  const values = Float32Array.from({ length: 16 }, (_, i) => i / 15);
  const channel = { values, width: 4, height: 4 };
  assert.equal(sirilStatistic(channel, "min"), 0);
  assert.equal(sirilStatistic(channel, "max"), 1);
  // the mean of the fifteen samples that are not 0
  assert.ok(Math.abs((sirilStatistic(channel, "mean") ?? 0) - 8 / 15) < 1e-7);
  // Siril gave 0.566667 for the median of these, not the 0.5333 of the samples themselves
  assert.equal(formatG(sirilStatistic(channel, "median") ?? 0), "0.566667");
  // (interpolated in the histogram: of 1, 2 and 3 it is 2.5)
  assert.equal(histogramMedian(Float32Array.of(1, 2, 3)), 2.5);
  assert.equal(sirilStatistic(channel, "width"), 4);
  // an image with no sample but 0 has none, not even its size
  const black = { values: new Float32Array(16), width: 4, height: 4 };
  assert.equal(sirilStatistic(black, "median"), undefined);
  assert.equal(sirilStatistic(black, "width"), undefined);
  const plan = pmPlan(pmSettingsOf({ expression: "I1 - med(I1)" }), { I1: { channels: 1 } }, () => undefined);
  assert.ok(!plan.ok && /no sample but 0/.test(plan.reason));
});
