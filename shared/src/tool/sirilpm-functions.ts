// What Siril's PixelMath language has, for the list beside a Pixel math step's boxes (and whoever explains the
// language): each function, statistic, operator and constant, how it is written, and what it does in a line.
// The words are the app's own; what each does is as sirilpm-evaluate.ts works it out.

/** One entry of the list. */
export interface PmEntry {
  readonly name: string;
  /** How it is written. */
  readonly form: string;
  readonly summary: string;
  /** The caret goes between its brackets when it is put in (a function of something). */
  readonly takes: boolean;
}

const fn = (name: string, args: string, summary: string): PmEntry => ({ name, form: `${name}(${args})`, summary, takes: true });

export const PM_FUNCTION_LIST: readonly PmEntry[] = [
  fn("iif", "c, a, b", "a where c is above 0, b otherwise (a negative c chooses b)."),
  fn("min", "x, y", "The smaller of two values; with one image in its brackets, the darkest sample of that image."),
  fn("max", "x, y", "The larger of two values; with one image in its brackets, the brightest sample of that image."),
  fn("mtf", "m, x", "The midtones curve of balance m at x: 0 stays 0, 1 stays 1, m goes to 0.5. Nothing is held between 0 and 1."),
  fn("abs", "x", "x without its sign."),
  fn("sqrt", "x", "The square root; of a negative value it is no number, which becomes 0."),
  fn("pow", "x, y", "x to the power y, as x ^ y."),
  fn("exp", "x", "e to the power x."),
  fn("ln", "x", "The natural logarithm."),
  fn("log", "x", "The logarithm to base 10 (as log10)."),
  fn("log10", "x", "The logarithm to base 10."),
  fn("log2", "x", "The logarithm to base 2."),
  fn("sign", "x", "1 for a positive x, −1 for a negative one, 0 for 0."),
  fn("floor", "x", "x rounded down to a whole number."),
  fn("ceil", "x", "x rounded up to a whole number."),
  fn("trunc", "x", "The whole part of x, rounded towards 0."),
  fn("sin", "x", "The sine of x, in radians."),
  fn("cos", "x", "The cosine of x, in radians."),
  fn("tan", "x", "The tangent of x, in radians."),
  fn("asin", "x", "The angle whose sine is x, in radians."),
  fn("acos", "x", "The angle whose cosine is x, in radians."),
  fn("atan", "x", "The angle whose tangent is x, in radians."),
  fn("atan2", "y, x", "The angle of the point (x, y) from the x axis, in radians."),
  fn("sinh", "x", "The hyperbolic sine."),
  fn("cosh", "x", "The hyperbolic cosine."),
  fn("tanh", "x", "The hyperbolic tangent: an S-curve from −1 to 1."),
  fn("asinh", "x", "The inverse hyperbolic sine: a gentle log-like curve that goes through 0."),
  fn("acosh", "x", "The inverse hyperbolic cosine, for x from 1."),
  fn("atanh", "x, 0", "The inverse hyperbolic tangent of x. Siril wants a second value, which it does not use."),
  fn("fac", "n", "The factorial of the whole part of n."),
  fn("ncr", "n, k", "How many ways there are to choose k of n (whole numbers)."),
  fn("npr", "n, k", "How many ordered ways there are to choose k of n."),
];

const stat = (name: string, summary: string, also?: string): PmEntry => ({
  name,
  form: `${name}(I1)${also ? `  (also ${also})` : ""}`,
  summary,
  takes: true,
});

/** The statistics of a whole image: one number for each channel, put in before the pixels are worked out. */
export const PM_STATISTIC_LIST: readonly PmEntry[] = [
  stat("med", "The median of the image's samples that are not 0.", "median"),
  stat("mean", "The mean of the samples that are not 0."),
  stat("sdev", "The standard deviation of the samples that are not 0."),
  stat("mad", "The median of how far the samples are from the median: a spread that ignores stars.", "mdev"),
  stat("adev", "The mean of how far the samples are from the median."),
  stat("bwmv", "The biweight midvariance: a spread squared that stars and hot pixels hardly move."),
  stat("noise", "An estimate of the noise of the background, from the differences of neighbouring pixels."),
  stat("min", "The darkest sample of the image."),
  stat("max", "The brightest sample of the image."),
  stat("width", "The width of the image in pixels.", "w"),
  stat("height", "The height of the image in pixels.", "h"),
];

const op = (name: string, form: string, summary: string): PmEntry => ({ name, form, summary, takes: false });

export const PM_OPERATOR_LIST: readonly PmEntry[] = [
  op("+", "x + y", "Addition."),
  op("-", "x - y", "Subtraction; in front of a value, its sign changed."),
  op("*", "x * y", "Multiplication."),
  op("/", "x / y", "Division; Siril gives 1 for a division by 0."),
  op("%", "x % y", "The remainder of x divided by y."),
  op("^", "x ^ y", "x to the power y, from the left: 2^3^2 is 64."),
  op("~", "~x", "1 − x: the image turned over."),
  op("<", "x < y", "1 where x is less than y, 0 otherwise."),
  op("<=", "x <= y", "1 where x is at most y."),
  op(">", "x > y", "1 where x is more than y."),
  op(">=", "x >= y", "1 where x is at least y."),
  op("==", "x == y", "1 where the two are equal."),
  op("!=", "x != y", "1 where the two differ."),
  op("&&", "x && y", "1 where both are other than 0."),
  op("||", "x || y", "1 where either is other than 0."),
  op("!", "!x", "1 where x is 0, 0 otherwise."),
];

export const PM_CONSTANT_LIST: readonly PmEntry[] = [
  { name: "pi", form: "pi", summary: "π, 3.14159…", takes: false },
  { name: "e", form: "e", summary: "e, 2.71828…", takes: false },
];
