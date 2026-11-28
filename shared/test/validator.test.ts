import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertValid,
  isArray,
  isBoolean,
  isEqual,
  isEvery,
  isInteger,
  isKeyedRecord,
  isLazy,
  isNonEmptyString,
  isNull,
  isNullable,
  isNumber,
  isObject,
  isOption,
  isPrefixedString,
  isRecord,
  isSome,
  isString,
  isUnknown,
  refine,
  ValidationError,
  type ValidatedType,
  type Validator,
} from "../src/validator.ts";

test("leaf validators accept their type only", () => {
  assert.equal(isString(""), true);
  assert.equal(isString(5), false);
  assert.equal(isNonEmptyString("a"), true);
  assert.equal(isNonEmptyString(""), false);
  assert.equal(isNumber(-3.5), true);
  assert.equal(isNumber("5"), false);
  assert.equal(isInteger(3), true);
  assert.equal(isInteger(3.5), false);
  assert.equal(isInteger("3"), false);
  assert.equal(isBoolean(false), true);
  assert.equal(isBoolean(0), false);
  assert.equal(isNull(null), true);
  assert.equal(isNull(undefined), false);
  assert.equal(isUnknown(undefined), true);
  assert.equal(isEqual("a")("a"), true);
  assert.equal(isEqual(1)("1"), false);
});

test("leaf getErrors: empty when valid, path-qualified and type-naming when not", () => {
  assert.deepEqual(isString.getErrors("x"), []);
  assert.deepEqual(isString.getErrors(5), ["value is not a string (got number)"]);
  assert.deepEqual(isNumber.getErrors(null, "body.count"), ["body.count is not a number (got null)"]);
  assert.deepEqual(isNonEmptyString.getErrors("", "name"), ["name is an empty string"]);
  assert.deepEqual(isInteger.getErrors(1.5, "n"), ["n is not an integer (got 1.5)"]);
  assert.deepEqual(isBoolean.getErrors([], "flag"), ["flag is not a boolean (got array)"]);
  assert.deepEqual(isEqual("a").getErrors("b", "kind"), ['kind is not "a" (got "b")']);
});

test("isOption and isNullable admit exactly one extra value", () => {
  assert.equal(isOption(isString)(undefined), true);
  assert.equal(isOption(isString)(null), false);
  assert.equal(isNullable(isString)(null), true);
  assert.equal(isNullable(isString)(undefined), false);
  assert.deepEqual(isOption(isString).getErrors(3, "a"), ["a is not a string (got number)"]);
});

test("isArray checks every item and reports each bad index", () => {
  assert.equal(isArray(isNumber)([]), true);
  assert.equal(isArray(isNumber)([1, "2"]), false);
  assert.deepEqual(isArray(isNumber).getErrors("no"), ["value is not an array (got string)"]);
  assert.deepEqual(isArray(isNumber).getErrors([1, "2", null], "xs"), [
    "xs[1] is not a number (got string)",
    "xs[2] is not a number (got null)",
  ]);
});

test("isRecord checks every value; arrays are not records", () => {
  assert.equal(isRecord(isNumber)({ a: 1, b: 2 }), true);
  assert.equal(isRecord(isNumber)({ a: "1" }), false);
  assert.equal(isRecord(isUnknown)([]), false);
  assert.equal(isRecord(isUnknown)(null), false);
  assert.deepEqual(isRecord(isNumber).getErrors({ a: 1, b: "2" }, "m"), ["m.b is not a number (got string)"]);
  assert.deepEqual(isRecord(isNumber).getErrors([1], "m"), ["m is not an object (got array)"]);
});

test("isObject: required and optional keys, extra keys allowed, nested paths", () => {
  const isPerson = isObject({ name: isString, age: isOption(isNumber), address: isObject({ zip: isString }) });
  assert.equal(isPerson({ name: "A", address: { zip: "1" }, extra: true }), true);
  assert.equal(isPerson({ name: "A", age: "9", address: { zip: "1" } }), false);
  assert.equal(isPerson(null), false);
  assert.deepEqual(isPerson.validatedKeys, ["name", "age", "address"]);
  assert.deepEqual(isPerson.getErrors(7, "p"), ["p is not an object (got number)"]);
  assert.deepEqual(isPerson.getErrors({ age: "9", address: { zip: 1 } }, "p"), [
    "p.name is missing",
    "p.age is not a number (got string)",
    "p.address.zip is not a string (got number)",
  ]);
});

test("validators narrow: the inferred type is usable without casts", () => {
  const isPerson = isObject({ name: isString, tags: isArray(isString), nickname: isOption(isString) });
  type Person = ValidatedType<typeof isPerson>;
  const data: unknown = JSON.parse('{"name":"Ada","tags":["x","y"]}');
  assert.ok(isPerson(data));
  const person: Person = data;
  const nickname: string | undefined = person.nickname;
  assert.equal(person.name.toUpperCase() + person.tags.length, "ADA2");
  assert.equal(nickname, undefined);
});

test("isEvery intersects, isSome unions", () => {
  const isBoth = isEvery(isObject({ a: isString }), isObject({ b: isNumber }));
  assert.equal(isBoth({ a: "x", b: 1 }), true);
  assert.deepEqual(isBoth.getErrors({}, "v"), ["v.a is missing", "v.b is missing"]);

  const isEither = isSome(isString, isNumber);
  assert.equal(isEither(1), true);
  assert.deepEqual(isEither.getErrors("x"), []);
  assert.deepEqual(isEither.getErrors(true, "v"), [
    "v did not match any of the 2 allowed types:",
    "  - v is not a string (got boolean)",
    "  - v is not a number (got boolean)",
  ]);
});

test("isLazy allows recursive validators", () => {
  interface Tree {
    label: string;
    children: Tree[];
  }
  const isTree: Validator<Tree> = isObject({ label: isString, children: isArray(isLazy(() => isTree)) });
  assert.equal(isTree({ label: "a", children: [{ label: "b", children: [] }] }), true);
  assert.deepEqual(isTree.getErrors({ label: "a", children: [{ label: 1, children: [] }] }, "t"), [
    "t.children[0].label is not a string (got number)",
  ]);
});

test("refine adds rules on top of a shape, and only runs them once the shape is right", () => {
  const isRange = refine(isObject({ min: isNumber, max: isNumber }), (range, path) =>
    range.min <= range.max ? [] : [`${path}.min is greater than ${path}.max`],
  );
  assert.equal(isRange({ min: 1, max: 2 }), true);
  assert.equal(isRange({ min: 3, max: 2 }), false);
  assert.deepEqual(isRange.getErrors({ min: 3, max: 2 }, "r"), ["r.min is greater than r.max"]);
  assert.deepEqual(isRange.getErrors({ min: "3" }, "r"), ["r.min is not a number (got string)", "r.max is missing"]);
});

test("assertValid narrows or throws a ValidationError carrying every message", () => {
  const data: unknown = { name: "x" };
  assertValid(isObject({ name: isString }), data);
  assert.equal(data.name, "x");

  assert.throws(
    () => assertValid(isObject({ name: isString, n: isNumber }), { name: 1 }, "body"),
    (err) => {
      assert.ok(err instanceof ValidationError);
      assert.deepEqual(err.errors, ["body.name is not a string (got number)", "body.n is missing"]);
      assert.equal(err.message, "body.name is not a string (got number)\nbody.n is missing");
      return true;
    },
  );
});

test("isPrefixedString requires the prefix and something after it, and types the result", () => {
  const isUserId = isPrefixedString("user_");
  assert.equal(isUserId("user_1"), true);
  assert.equal(isUserId("user_"), false);
  assert.equal(isUserId("team_1"), false);
  assert.equal(isUserId(1), false);
  assert.deepEqual(isUserId.getErrors("team_1", "id"), ['id does not start with "user_" (got "team_1")']);
  assert.deepEqual(isUserId.getErrors("user_", "id"), ['id has nothing after "user_"']);
  assert.deepEqual(isUserId.getErrors(null, "id"), ["id is not a string (got null)"]);

  const id: ValidatedType<typeof isUserId> = "user_7";
  // @ts-expect-error the wrong prefix does not compile
  const wrong: ValidatedType<typeof isUserId> = "team_7";
  assert.notEqual(id, wrong);
});

test("isKeyedRecord validates keys as well as values", () => {
  const isScores = isKeyedRecord(isPrefixedString("user_"), isNumber);
  assert.equal(isScores({}), true);
  assert.equal(isScores({ user_a: 1, user_b: 2 }), true);
  assert.equal(isScores({ user_a: 1, b: 2 }), false);
  assert.equal(isScores({ user_a: "1" }), false);
  assert.equal(isScores([]), false);
  assert.deepEqual(isScores.getErrors({ b: "2", user_c: 3 }, "scores"), [
    'scores key "b" does not start with "user_" (got "b")',
    "scores.b is not a number (got string)",
  ]);

  const data: unknown = { user_a: 1 };
  assert.ok(isScores(data));
  const score: number | undefined = data["user_a"];
  assert.equal(score, 1);
});

test("a number is a finite one: NaN and the infinities do not survive JSON", () => {
  assert.equal(isNumber(1.5), true);
  for (const value of [NaN, Infinity, -Infinity]) assert.equal(isNumber(value), false);
  assert.deepEqual(isNumber.getErrors(NaN, "x"), ["x is not a number (got NaN)"]);
});
