import assert from "node:assert/strict";
import { test } from "node:test";
import { ExpressionError, expressionProblem, parseExpression, unknownNames } from "../src/execution/expression.ts";

const value = (text: string, values: Record<string, number> = {}): number | boolean => parseExpression(text).evaluate(values);

test("arithmetic as in JavaScript: precedence, associativity, powers, remainders", () => {
  assert.equal(value("1 + 2 * 3"), 7);
  assert.equal(value("(1 + 2) * 3"), 9);
  assert.equal(value("10 - 4 - 3"), 3);
  assert.equal(value("2 ** 3 ** 2"), 512); // (right to left)
  assert.equal(value("-2 ** 2"), -4); // (JavaScript refuses it; here it is read as in mathematics)
  assert.equal(value("7 % 4"), 3);
  assert.equal(value("1e-3 * 1000"), 1);
  assert.equal(value(".5 + 0.25"), 0.75);
  assert.equal(value("+3"), 3);
});

test("comparisons, logic and conditionals give what JavaScript gives", () => {
  assert.equal(value("1 < 2 && 2 <= 2 && 3 > 2 && 3 >= 4"), false);
  assert.equal(value("1 == 1 && 1 === 1 && 1 != 2 && 1 !== 2"), true);
  assert.equal(value("!0"), true);
  assert.equal(value("0 || 5"), 5);
  assert.equal(value("3 && 4"), 4);
  assert.equal(value("true + true"), 2);
  assert.equal(value("1 > 2 ? 10 : 2 > 1 ? 20 : 30"), 20);
});

test("names are read from the values; functions and constants of Math, with or without Math.", () => {
  const values = { FWHM: 3.6, FWHMMedian: 3.5, Eccentricity: 0.42, Stars: 140 };
  assert.equal(value("FWHM < 4.5 && Eccentricity < 0.6", values), true);
  assert.equal(value("Math.abs(FWHM - FWHMMedian)", values), Math.abs(3.6 - 3.5));
  assert.equal(value("max(Stars, 200)", values), 200);
  assert.equal(value("Math.min(1, 2, 3)"), 1);
  assert.equal(value("pow(2, 10)"), 1024);
  assert.equal(value("Math.round(Math.PI * 100)"), 314);
  assert.equal(value("log10(1000)"), 3);
  assert.deepEqual(parseExpression("FWHM < FWHMMedian * 1.3 && Stars > 0.5 * StarsMedian || FWHM > 1").names, [
    "FWHM",
    "FWHMMedian",
    "Stars",
    "StarsMedian",
  ]);
  assert.equal(parseExpression("Eccentricity < 0.6").holds({ Eccentricity: 0.7 }), false);
  assert.equal(parseExpression("PSFSignalWeight / 2").value({ PSFSignalWeight: 0.004 }), 0.002);
});

test("what is not an expression is an error that says where", () => {
  const fails = (text: string, message: RegExp, at?: number): void => {
    assert.throws(
      () => parseExpression(text),
      (err: unknown) => err instanceof ExpressionError && message.test(err.message) && (at === undefined || err.at === at),
      text,
    );
  };
  fails("", /empty/);
  fails("FWHM <", /ends too soon/);
  fails("(FWHM < 4", /“\)” is missing/);
  fails("FWHM < 4)", /“\)” cannot come here/, 8);
  fails("FWHM # 2", /“#” is not something/, 5);
  fails("alert(1)", /no function “alert”/);
  fails("Math.random()", /no function/);
  fails("Math.foo", /no “Math.foo”/);
  fails("window.location", /not a name/);
  fails("pow(2)", /pow takes 2 arguments/);
  fails("FWHM = 3", /“=” cannot come here|not something/);
  // a name the values do not have
  assert.throws(() => value("FWMH < 3", { FWHM: 2 }), /no measurement “FWMH”/);
});

test("the problems the step body shows beside an expression", () => {
  const known = new Set(["FWHM", "Stars"]);
  assert.equal(expressionProblem("", known), undefined);
  assert.equal(expressionProblem("FWHM < 3 && Stars > 10", known), undefined);
  assert.equal(expressionProblem("FWMH < 3 && Sars > 1", known), "Unknown names: FWMH, Sars");
  assert.equal(expressionProblem("FWHM <", known), "The expression ends too soon (at character 7)");
  assert.deepEqual(unknownNames(parseExpression("FWHM + Noise"), known), ["Noise"]);
});
