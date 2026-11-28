// The approval and weighting expressions of subframe selection (execution/subframes.ts): small arithmetic and
// logical expressions over the measurements of a frame, in the notation such expressions are commonly written
// in ("FWHM < 4.5 && Eccentricity < 0.6", "PSFSignalWeight / PSFSignalWeightMax").
//
// The notation is JavaScript's, and the app evaluates the expressions itself, with this parser rather than as
// JavaScript: an expression comes with a workflow file, which may come from anyone, and is never run. What it
// takes is what such expressions are written with:
//
//   numbers (1, 0.5, 2e-3), true and false, the names of the measurements, parentheses;
//   + - * / % and ** ; ! and unary - + ; < <= > >= == != === !== ; && || ; a ? b : c;
//   Math.abs, min, max, sqrt, pow, log, log10, exp, round, floor, ceil, and Math.PI and Math.E (also without
//   "Math.").
//
// Values are numbers and booleans, a boolean taken as 1 or 0 in arithmetic as JavaScript does, and && and || give
// one of their operands as in JavaScript. A name that is not a measurement is an error when the expression is
// checked against the names there are (`unknownNames`), and when it is evaluated.

export class ExpressionError extends Error {
  override readonly name = "ExpressionError";
  /** Where in the text, counted in characters from 0. */
  readonly at: number;
  constructor(message: string, at: number) {
    super(message);
    this.at = at;
  }
}

type Value = number | boolean;

type Node =
  | { readonly kind: "number"; readonly value: Value }
  | { readonly kind: "name"; readonly name: string; readonly at: number }
  | { readonly kind: "unary"; readonly op: string; readonly operand: Node }
  | { readonly kind: "binary"; readonly op: string; readonly left: Node; readonly right: Node }
  | { readonly kind: "conditional"; readonly test: Node; readonly then: Node; readonly otherwise: Node }
  | { readonly kind: "call"; readonly name: string; readonly args: readonly Node[]; readonly at: number };

const FUNCTIONS: Readonly<Record<string, { readonly arity: readonly [number, number]; readonly f: (...args: number[]) => number }>> = {
  abs: { arity: [1, 1], f: Math.abs },
  min: { arity: [1, Infinity], f: Math.min },
  max: { arity: [1, Infinity], f: Math.max },
  sqrt: { arity: [1, 1], f: Math.sqrt },
  pow: { arity: [2, 2], f: Math.pow },
  log: { arity: [1, 1], f: Math.log },
  log10: { arity: [1, 1], f: Math.log10 },
  exp: { arity: [1, 1], f: Math.exp },
  round: { arity: [1, 1], f: Math.round },
  floor: { arity: [1, 1], f: Math.floor },
  ceil: { arity: [1, 1], f: Math.ceil },
};
const CONSTANTS: Readonly<Record<string, number>> = { PI: Math.PI, E: Math.E };

interface Token {
  readonly kind: "number" | "name" | "op" | "end";
  readonly text: string;
  readonly at: number;
}

const OPERATORS = ["===", "!==", "**", "==", "!=", "<=", ">=", "&&", "||", "<", ">", "+", "-", "*", "/", "%", "!", "(", ")", "?", ":", ","];

function tokens(text: string): Token[] {
  const result: Token[] = [];
  let at = 0;
  while (at < text.length) {
    const rest = text.slice(at);
    const space = /^\s+/.exec(rest);
    if (space) {
      at += space[0].length;
      continue;
    }
    const number = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(rest);
    if (number) {
      result.push({ kind: "number", text: number[0], at });
      at += number[0].length;
      continue;
    }
    // a dotted name is one token: Math.abs
    const name = /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*/.exec(rest);
    if (name) {
      result.push({ kind: "name", text: name[0], at });
      at += name[0].length;
      continue;
    }
    const op = OPERATORS.find((candidate) => rest.startsWith(candidate));
    if (op === undefined) throw new ExpressionError(`“${rest[0] ?? ""}” is not something an expression can have`, at);
    result.push({ kind: "op", text: op, at });
    at += op.length;
  }
  result.push({ kind: "end", text: "", at });
  return result;
}

/** Parses an expression; throws ExpressionError, with where, for one that is not well formed. */
export function parseExpression(text: string): Expression {
  const list = tokens(text);
  let index = 0;
  const peek = (): Token => list[Math.min(index, list.length - 1)] ?? { kind: "end", text: "", at: text.length };
  const take = (): Token => {
    const token = peek();
    index++;
    return token;
  };
  const isOp = (...ops: string[]): boolean => peek().kind === "op" && ops.includes(peek().text);
  const expect = (op: string): void => {
    const token = take();
    if (token.kind !== "op" || token.text !== op)
      throw new ExpressionError(
        token.kind === "end" ? `“${op}” is missing at the end` : `“${op}” was expected before “${token.text}”`,
        token.at,
      );
  };

  const binary =
    (next: () => Node, ...ops: string[]) =>
    (): Node => {
      let left = next();
      while (isOp(...ops)) {
        const op = take().text;
        left = { kind: "binary", op, left, right: next() };
      }
      return left;
    };

  const primary = (): Node => {
    const token = take();
    if (token.kind === "number") return { kind: "number", value: Number(token.text) };
    if (token.kind === "op" && token.text === "(") {
      const inner = conditional();
      expect(")");
      return inner;
    }
    if (token.kind === "name") {
      if (token.text === "true" || token.text === "false") return { kind: "number", value: token.text === "true" };
      const bare = token.text.startsWith("Math.") ? token.text.slice(5) : token.text;
      if (isOp("(")) {
        take();
        const fn = Object.hasOwn(FUNCTIONS, bare) ? FUNCTIONS[bare] : undefined;
        if (!fn) throw new ExpressionError(`There is no function “${token.text}”`, token.at);
        const args: Node[] = [];
        if (!isOp(")")) {
          args.push(conditional());
          while (isOp(",")) {
            take();
            args.push(conditional());
          }
        }
        expect(")");
        const [least, most] = fn.arity;
        if (args.length < least || args.length > most)
          throw new ExpressionError(
            `${token.text} takes ${least === most ? least : `at least ${least}`} argument${least === 1 && most === 1 ? "" : "s"}`,
            token.at,
          );
        return { kind: "call", name: bare, args, at: token.at };
      }
      if (token.text.startsWith("Math.")) {
        if (Object.hasOwn(CONSTANTS, bare)) return { kind: "number", value: CONSTANTS[bare] ?? 0 };
        throw new ExpressionError(`There is no “${token.text}”`, token.at);
      }
      if (token.text.includes(".")) throw new ExpressionError(`“${token.text}” is not a name an expression can have`, token.at);
      return { kind: "name", name: token.text, at: token.at };
    }
    if (token.kind === "end")
      throw new ExpressionError(text.trim() === "" ? "The expression is empty" : "The expression ends too soon", token.at);
    throw new ExpressionError(`“${token.text}” cannot come here`, token.at);
  };
  const power = (): Node => {
    const base = primary();
    if (!isOp("**")) return base;
    take();
    return { kind: "binary", op: "**", left: base, right: unary() }; // (right to left, as in JavaScript)
  };
  const unary = (): Node => {
    if (isOp("!", "-", "+")) {
      const op = take().text;
      return { kind: "unary", op, operand: unary() };
    }
    return power();
  };
  const multiplicative = binary(unary, "*", "/", "%");
  const additive = binary(multiplicative, "+", "-");
  const relational = binary(additive, "<", "<=", ">", ">=");
  const equality = binary(relational, "==", "!=", "===", "!==");
  const and = binary(equality, "&&");
  const or = binary(and, "||");
  const conditional = (): Node => {
    const test = or();
    if (!isOp("?")) return test;
    take();
    const then = conditional();
    expect(":");
    return { kind: "conditional", test, then, otherwise: conditional() };
  };

  const root = conditional();
  const last = peek();
  if (last.kind !== "end") throw new ExpressionError(`“${last.text}” cannot come here`, last.at);
  return new Expression(root);
}

const num = (value: Value): number => (typeof value === "boolean" ? (value ? 1 : 0) : value);
const truthy = (value: Value): boolean => (typeof value === "boolean" ? value : value !== 0 && !Number.isNaN(value));

/** A parsed expression: what names it uses, and its value for given values of them. */
export class Expression {
  readonly #root: Node;
  /** The names of measurements it reads, each once, in the order they first appear. */
  readonly names: readonly string[];

  constructor(root: Node) {
    this.#root = root;
    const names: string[] = [];
    const visit = (node: Node): void => {
      const children =
        node.kind === "unary"
          ? [node.operand]
          : node.kind === "binary"
            ? [node.left, node.right]
            : node.kind === "conditional"
              ? [node.test, node.then, node.otherwise]
              : node.kind === "call"
                ? node.args
                : [];
      if (node.kind === "name" && !names.includes(node.name)) names.push(node.name);
      children.forEach(visit);
    };
    visit(root);
    this.names = names;
  }

  /** The value, with the names read from `values`. Throws ExpressionError for a name it does not have. */
  evaluate(values: Readonly<Record<string, number>>): Value {
    const run = (node: Node): Value => {
      switch (node.kind) {
        case "number":
          return node.value;
        case "name": {
          const value = Object.hasOwn(values, node.name) ? values[node.name] : undefined;
          if (value === undefined) throw new ExpressionError(`There is no measurement “${node.name}”`, node.at);
          return value;
        }
        case "unary": {
          const value = run(node.operand);
          return node.op === "!" ? !truthy(value) : node.op === "-" ? -num(value) : num(value);
        }
        case "conditional":
          return truthy(run(node.test)) ? run(node.then) : run(node.otherwise);
        case "call": {
          const fn = FUNCTIONS[node.name];
          if (!fn) throw new ExpressionError(`There is no function “${node.name}”`, node.at);
          return fn.f(...node.args.map((arg) => num(run(arg))));
        }
        case "binary": {
          if (node.op === "&&") {
            const left = run(node.left);
            return truthy(left) ? run(node.right) : left;
          }
          if (node.op === "||") {
            const left = run(node.left);
            return truthy(left) ? left : run(node.right);
          }
          const left = run(node.left),
            right = run(node.right);
          switch (node.op) {
            case "==":
            case "===":
              return num(left) === num(right);
            case "!=":
            case "!==":
              return num(left) !== num(right);
          }
          const a = num(left),
            b = num(right);
          switch (node.op) {
            case "<":
              return a < b;
            case "<=":
              return a <= b;
            case ">":
              return a > b;
            case ">=":
              return a >= b;
            case "+":
              return a + b;
            case "-":
              return a - b;
            case "*":
              return a * b;
            case "/":
              return a / b;
            case "%":
              return a % b;
            default:
              return a ** b;
          }
        }
      }
    };
    return run(this.#root);
  }

  /** As a condition: true or false. */
  holds(values: Readonly<Record<string, number>>): boolean {
    return truthy(this.evaluate(values));
  }

  /** As a number. */
  value(values: Readonly<Record<string, number>>): number {
    return num(this.evaluate(values));
  }
}

/** The names an expression reads that are not among `known`, each once. */
export function unknownNames(expression: Expression, known: ReadonlySet<string>): string[] {
  return expression.names.filter((name) => !known.has(name));
}

/** Why an expression cannot be used ("Unknown name “FWMH”", "“)” was expected…"), or undefined if it can; an empty text is none. */
export function expressionProblem(text: string, known: ReadonlySet<string>): string | undefined {
  if (text.trim() === "") return undefined;
  try {
    const unknown = unknownNames(parseExpression(text), known);
    return unknown.length === 0 ? undefined : `Unknown name${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}`;
  } catch (err) {
    return err instanceof ExpressionError ? `${err.message} (at character ${err.at + 1})` : String(err);
  }
}
