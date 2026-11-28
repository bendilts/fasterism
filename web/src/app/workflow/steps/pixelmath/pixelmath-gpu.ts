// The kernel of a Pixel math step on the GPU (../sketch/gpu-kernels.ts): Siril's PixelMath made into WGSL, a
// function for each channel of the result, for the settings and statistics of each drawing (`wgslFor`). What it
// means is what shared/src/tool/sirilpm-evaluate.ts works out on the CPU, from the same plan (`drawingPlan`):
// the expression of each channel with its parameters and the statistics of that channel put in, read as Siril
// reads it, and the images at the pixel. Its passes are the CPU kernel's (../sketch/kernels.ts): the first finds
// the least and greatest of the raw result, the second makes of it what the app reads of Siril's file (Rescale,
// what is no finite number as 0, a result above 2 divided by 65535), or for a blend's picture cuts it off.
//
// The numbers of the expressions are in `data`, not in the WGSL: another number (a parameter dragged, another
// statistic) needs no other pipeline. Before them: a NaN and an infinity (a GPU may take a NaN never to be one,
// so they are tested by their bits), the largest float, then whether the result is rescaled, onto what, and
// whether it is cut off.
//
// It is worked out in 32-bit floats where Siril works in doubles: an expression that needs more than that (the
// difference of two large numbers that are nearly the same, a comparison right at a sample's value) can come out
// a little differently. What it does not do the CPU does (`supports`): fac, ncr and npr of the pixels, numbers
// beyond the range of a float, images of more than three channels (and the engine itself: more than eight images).
import type { PmNode } from '@fasterism/shared/tool/sirilpm';
import { constantOf, drawingPlan, type PmDrawing } from '@fasterism/shared/tool/sirilpm-evaluate';
import type { ValuedPicture } from '../live-values-picture';
import type { GpuKernel } from '../sketch/gpu-kernels';

/** The largest 32-bit float. */
const LARGEST = 3.4028234663852886e38;
/** Where the numbers of the expressions begin in `data`. */
const NUMBERS_AT = 7;

/** What the settings come to on the GPU for these images. */
interface Translation {
  readonly wgsl: string;
  readonly counts: readonly string[];
  readonly numbers: readonly number[];
  readonly rescale: { readonly low: number; readonly high: number } | undefined;
  readonly clip: boolean;
  /** Why the GPU does not draw it (the CPU does), if it does not. */
  readonly unsupported: string | undefined;
}

/** Something the WGSL does not do as the CPU does: thrown while translating. */
class Unsupported extends Error {}

/** What every expression's WGSL has: the numbers of `data`, and the operators and functions as Siril computes them. */
const HELPERS = /* wgsl */ `
fn pm_nan() -> f32 { return data[0u]; }
fn pm_inf() -> f32 { return data[1u]; }
// (by their bits: a compiler may take a NaN or an infinity never to be one)
fn pm_isNan(v: f32) -> bool { return (bitcast<u32>(v) & 0x7fffffffu) > 0x7f800000u; }
fn pm_isFinite(v: f32) -> bool { return (bitcast<u32>(v) & 0x7f800000u) != 0x7f800000u; }
fn pm_truth(b: bool) -> f32 { return select(0.0, 1.0, b); }
fn pm_truthy(v: f32) -> bool { return pm_isNan(v) || v != 0.0; }
fn pm_either(x: f32, y: f32) -> bool { return pm_isNan(x) || pm_isNan(y); }

fn pm_lt(x: f32, y: f32) -> f32 { return pm_truth(!pm_either(x, y) && x < y); }
fn pm_le(x: f32, y: f32) -> f32 { return pm_truth(!pm_either(x, y) && x <= y); }
fn pm_gt(x: f32, y: f32) -> f32 { return pm_truth(!pm_either(x, y) && x > y); }
fn pm_ge(x: f32, y: f32) -> f32 { return pm_truth(!pm_either(x, y) && x >= y); }
fn pm_eq(x: f32, y: f32) -> f32 { return pm_truth(!pm_either(x, y) && x == y); }
fn pm_ne(x: f32, y: f32) -> f32 { return pm_truth(pm_either(x, y) || x != y); }

// IEEE's division, where a GPU's may not say what a division by 0 is
fn pm_ieeeDiv(x: f32, y: f32) -> f32 {
  if (pm_either(x, y)) { return pm_nan(); }
  if (y == 0.0) {
    if (x == 0.0) { return pm_nan(); }
    let negative = (x < 0.0) != ((bitcast<u32>(y) & 0x80000000u) != 0u);
    return select(pm_inf(), -pm_inf(), negative);
  }
  return x / y;
}

// tinyexpr's division: by 0, 1
fn pm_div(x: f32, y: f32) -> f32 {
  if (y == 0.0) { return 1.0; }
  return pm_ieeeDiv(x, y);
}

// C's fmod: of 0, no number
fn pm_mod(x: f32, y: f32) -> f32 {
  if (pm_either(x, y) || y == 0.0 || !pm_isFinite(x)) { return pm_nan(); }
  if (!pm_isFinite(y)) { return x; }
  return x - y * trunc(x / y);
}

// C's pow
fn pm_pow(x: f32, y: f32) -> f32 {
  if (x == 1.0 || y == 0.0) { return 1.0; }
  if (pm_either(x, y)) { return pm_nan(); }
  if (x > 0.0) { return pow(x, y); }
  if (x == 0.0) {
    if (y > 0.0) { return 0.0; }
    return pm_inf();
  }
  if (y != trunc(y)) { return pm_nan(); }
  let r = pow(-x, y);
  if (abs(y) < 16777216.0 && trunc(y) % 2.0 != 0.0) { return -r; }
  return r;
}

// the C macros: the first where it is greater (smaller), else the second, a NaN included
fn pm_max(a: f32, b: f32) -> f32 { return select(b, a, !pm_either(a, b) && a > b); }
fn pm_min(a: f32, b: f32) -> f32 { return select(b, a, !pm_either(a, b) && a < b); }

fn pm_iif(c: f32, a: f32, b: f32) -> f32 { return select(b, a, !pm_isNan(c) && c > 0.0); }

fn pm_sqrt(x: f32) -> f32 {
  if (pm_isNan(x) || x < 0.0) { return pm_nan(); }
  return sqrt(x);
}

fn pm_ln(x: f32) -> f32 {
  if (pm_isNan(x) || x < 0.0) { return pm_nan(); }
  if (x == 0.0) { return -pm_inf(); }
  return log(x);
}

fn pm_log2(x: f32) -> f32 {
  if (pm_isNan(x) || x < 0.0) { return pm_nan(); }
  if (x == 0.0) { return -pm_inf(); }
  return log2(x);
}

fn pm_log10(x: f32) -> f32 { return pm_ln(x) * 0.4342944819032518; }

fn pm_asin(x: f32) -> f32 {
  if (pm_isNan(x) || abs(x) > 1.0) { return pm_nan(); }
  return asin(x);
}

fn pm_acos(x: f32) -> f32 {
  if (pm_isNan(x) || abs(x) > 1.0) { return pm_nan(); }
  return acos(x);
}

fn pm_acosh(x: f32) -> f32 {
  if (pm_isNan(x) || x < 1.0) { return pm_nan(); }
  if (x > 1e18) { return log(x) + 0.6931471805599453; }
  return log(x + sqrt(x * x - 1.0));
}

fn pm_asinh(x: f32) -> f32 {
  let a = abs(x);
  var r: f32;
  if (a > 1e18) { r = log(a) + 0.6931471805599453; } else { r = log(a + sqrt(a * a + 1.0)); }
  if (x < 0.0) { return -r; }
  return r;
}

fn pm_atanh(x: f32) -> f32 {
  if (pm_isNan(x) || abs(x) > 1.0) { return pm_nan(); }
  if (x == 1.0) { return pm_inf(); }
  if (x == -1.0) { return -pm_inf(); }
  return 0.5 * log((1.0 + x) / (1.0 - x));
}

fn pm_tanh(x: f32) -> f32 { return tanh(clamp(x, -20.0, 20.0)); }

fn pm_sign(x: f32) -> f32 {
  if (x > 0.0) { return 1.0; }
  if (x < 0.0) { return -1.0; }
  return 0.0;
}

// tinyexpr's mtf(m, x), with C's division
fn pm_mtf(m: f32, x: f32) -> f32 { return pm_ieeeDiv((m - 1.0) * x, (2.0 * m - 1.0) * x - m); }

// what the app reads of a stored sample: rescaled first where Siril rescales, then what is no finite number as 0,
// and divided by 65535 where the file's greatest sample is above 2; a blend's picture only cut off
fn pm_finished(raw: f32) -> f32 {
  var v = raw;
  if (data[6u] != 0.0) {
    if (pm_isNan(v)) { return 0.0; }
    return clamp(v, 0.0, 1.0);
  }
  let rescaled = data[3u] != 0.0;
  if (rescaled) {
    v = ((data[5u] - data[4u]) * (v - E.least)) / (E.measured - E.least) + data[4u];
  }
  if (!pm_isFinite(v)) { return 0.0; }
  if (!rescaled && E.measured > 2.0) { return v / 65535.0; }
  return v;
}
`;

/**
 * What is drawn where the expressions have no sketch: the image as it arrives, and `failed` counted once, as
 * `data` has it (1: what the CPU's kernel reports of the one band it is given).
 */
const FAILED_WGSL = /* wgsl */ `
fn kernel(x: u32, y: u32, at: u32) -> Out {
  var o = out(pixelOf(0u, at));
  if (at == 0u) { o.counts.x = u32(data[${NUMBERS_AT}u]); }
  return o;
}
`;

/** The functions that are a WGSL function of the same arguments. */
const CALLS: Readonly<Record<string, string>> = {
  abs: 'abs',
  acos: 'pm_acos',
  acosh: 'pm_acosh',
  asin: 'pm_asin',
  asinh: 'pm_asinh',
  atan: 'atan',
  atan2: 'atan2',
  ceil: 'ceil',
  cos: 'cos',
  cosh: 'cosh',
  exp: 'exp',
  floor: 'floor',
  iif: 'pm_iif',
  ln: 'pm_ln',
  log: 'pm_log10',
  log10: 'pm_log10',
  log2: 'pm_log2',
  max: 'pm_max',
  min: 'pm_min',
  mtf: 'pm_mtf',
  pow: 'pm_pow',
  sign: 'pm_sign',
  sin: 'sin',
  sinh: 'sinh',
  sqrt: 'pm_sqrt',
  tan: 'tan',
  tanh: 'pm_tanh',
  trunc: 'trunc',
};

/** The binary operators as WGSL of their two values. */
const OPERATORS: Readonly<Record<string, (x: string, y: string) => string>> = {
  ',': (_, y) => y,
  '&&': (x, y) => `pm_truth(pm_truthy(${x}) && pm_truthy(${y}))`,
  '||': (x, y) => `pm_truth(pm_truthy(${x}) || pm_truthy(${y}))`,
  '<': (x, y) => `pm_lt(${x}, ${y})`,
  '<=': (x, y) => `pm_le(${x}, ${y})`,
  '>': (x, y) => `pm_gt(${x}, ${y})`,
  '>=': (x, y) => `pm_ge(${x}, ${y})`,
  '==': (x, y) => `pm_eq(${x}, ${y})`,
  '!=': (x, y) => `pm_ne(${x}, ${y})`,
  '+': (x, y) => `${x} + ${y}`,
  '-': (x, y) => `${x} - ${y}`,
  '~': (x) => `1.0 - ${x}`,
  '*': (x, y) => `${x} * ${y}`,
  '/': (x, y) => `pm_div(${x}, ${y})`,
  '%': (x, y) => `pm_mod(${x}, ${y})`,
  '^': (x, y) => `pm_pow(${x}, ${y})`,
};

const PREFIXES: Readonly<Record<string, (x: string) => string>> = {
  negate: (x) => `-${x}`,
  inverse: (x) => `1.0 - ${x}`,
  not: (x) => `pm_truth(!pm_truthy(${x}))`,
  notnot: (x) => `pm_truth(pm_truthy(${x}))`,
  negateNot: (x) => `-pm_truth(!pm_truthy(${x}))`,
  negateNotnot: (x) => `-pm_truth(pm_truthy(${x}))`,
};

/** The WGSL function of one channel of the result: `fn pm_channel<channel>(at: u32) -> f32`. */
function channelFunction(
  node: PmNode,
  channel: number,
  read: (name: string, channel: number) => string,
  number: (value: number) => string,
): string {
  const lines: string[] = [];
  let temps = 0;
  const value = (expression: string): string => {
    const name = `pm_t${temps++}`;
    lines.push(`  let ${name} = ${expression};`);
    return name;
  };
  const walk = (at: PmNode): string => {
    // (worked out in double precision first, as Siril works out what has no image in it)
    const constant = constantOf(at);
    if (constant !== undefined) return number(constant);
    switch (at.kind) {
      case 'number':
        return number(at.value);
      case 'image':
        return read(at.name, channel);
      case 'prefix':
        return value((PREFIXES[at.operator] ?? ((x: string) => x))(walk(at.operand)));
      case 'binary': {
        const operation = OPERATORS[at.operator];
        if (!operation) throw new Unsupported(`the operator ${at.operator}`);
        return value(operation(walk(at.left), walk(at.right)));
      }
      case 'call': {
        const args = at.args.map(walk);
        if (at.name === 'atanh') return value(`pm_atanh(${args[0] ?? '0.0'})`);
        const own = CALLS[at.name];
        if (!own) throw new Unsupported(`${at.name}() of the pixels`);
        return value(`${own}(${args.join(', ')})`);
      }
    }
  };
  const last = walk(node);
  return [`fn pm_channel${channel}(at: u32) -> f32 {`, ...lines, `  return ${last};`, '}'].join('\n');
}

function translate(drawing: PmDrawing, images: readonly ValuedPicture[]): Translation {
  const failed = (unsupported?: string): Translation => ({
    wgsl: FAILED_WGSL,
    counts: ['failed'],
    numbers: [1],
    rescale: undefined,
    clip: false,
    unsupported,
  });
  const channels = images.map((image) => image.values.channels.length);
  if (channels.some((count) => count < 1 || count > 3)) return failed('an image has more than three channels, or none');
  if (images.length !== drawing.names.length) return failed('the images are not those the expressions are given');
  const plan = drawingPlan(drawing);
  if (!plan.ok) return failed();
  try {
    const numbers: number[] = [];
    const kept = new Map<number, number>();
    const number = (v: number): string => {
      if (Number.isFinite(v) && Math.abs(v) > LARGEST) throw new Unsupported(`the number ${v} is past the range of a 32-bit float`);
      let index = kept.get(v);
      if (index === undefined) {
        index = numbers.length;
        numbers.push(v);
        kept.set(v, index);
      }
      return `data[${NUMBERS_AT + index}u]`;
    };
    const slot = (name: string): number => {
      const index = drawing.names.indexOf(name);
      if (index < 0) throw new Unsupported(`there is no image ${name}`);
      return index;
    };
    // (a view is one channel of an image of the drawing, whatever channel of the result: PmDrawing.views)
    const read = (name: string, channel: number): string => {
      const view = drawing.views && Object.hasOwn(drawing.views, name) ? drawing.views[name] : undefined;
      return view ? `sampleOf(${slot(view.image)}u, ${view.channel}u, at)` : `sampleOf(${slot(name)}u, ${channel}u, at)`;
    };
    const functions = plan.channels.map((planned, channel) => channelFunction(planned.node, channel, read, number));
    const count = plan.channels.length;
    const kernel = [
      'fn kernel(x: u32, y: u32, at: u32) -> Out {',
      '  var raw = vec3<f32>(0.0);',
      ...plan.channels.map((_, channel) => `  raw[${channel}] = pm_channel${channel}(at);`),
      '  var o = out(vec3<f32>(0.0));',
      // (the extent of the raw result: its least and greatest that are numbers, an infinity as the largest float,
      // and its greatest finite sample)
      '  var most = -data[2u];',
      '  var least = data[2u];',
      '  var finite = 0.0;',
      '  var notFinite = 0u;',
      `  for (var c = 0u; c < ${count}u; c++) {`,
      '    let r = raw[c];',
      '    if (!pm_isFinite(r)) { notFinite += 1u; }',
      '    if (pm_isNan(r)) { continue; }',
      '    if (!pm_isFinite(r)) {',
      '      if (r > 0.0) { most = data[2u]; } else { least = -data[2u]; }',
      '      continue;',
      '    }',
      '    most = max(most, r);',
      '    least = min(least, r);',
      '    finite = max(finite, r);',
      '  }',
      '  if (E.measuring != 0u) {',
      '    o.largest = select(finite, most, data[3u] != 0.0);',
      '    o.least = least;',
      '    return o;',
      '  }',
      '  var v = vec3<f32>(0.0);',
      `  for (var c = 0u; c < ${count}u; c++) {`,
      '    let f = pm_finished(raw[c]);',
      '    v[c] = f;',
      '    if (f < 0.0) { o.counts.y += 1u; } else if (f > 1.0) { o.counts.z += 1u; }',
      '  }',
      '  o.value = v;',
      '  o.counts.x = notFinite;',
      '  o.largest = finite;',
      '  return o;',
      '}',
    ].join('\n');
    return {
      wgsl: [HELPERS, ...functions, kernel].join('\n\n'),
      counts: ['notFinite', 'below', 'above'],
      numbers,
      rescale: plan.rescale,
      clip: drawing.clip === true,
      unsupported: undefined,
    };
  } catch (error) {
    if (error instanceof Unsupported) return failed(error.message);
    throw error;
  }
}

/** The translations of the last few drawings, by settings and channels. */
const translations = new Map<string, Translation>();
const KEPT_TRANSLATIONS = 8;

/** What a drawing comes to for these images: translated once, for the WGSL, the counts and the data alike. */
export function pixelMathTranslation(drawing: PmDrawing, images: readonly ValuedPicture[]): Translation {
  const key = JSON.stringify([drawing, images.map((image) => image.values.channels.length)]);
  let found = translations.get(key);
  if (found) translations.delete(key);
  else found = translate(drawing, images);
  translations.set(key, found);
  for (const oldest of translations.keys()) {
    if (translations.size <= KEPT_TRANSLATIONS) break;
    translations.delete(oldest);
  }
  return found;
}

export const PIXELMATH_KERNEL: GpuKernel<PmDrawing> = {
  wgsl: FAILED_WGSL,
  wgslFor: (drawing, images) => pixelMathTranslation(drawing, images).wgsl,
  countsFor: (drawing, images) => pixelMathTranslation(drawing, images).counts,
  largest: true,
  least: true,
  supports: (drawing, images) => pixelMathTranslation(drawing, images).unsupported === undefined,
  data(drawing, images) {
    const { numbers, rescale, clip } = pixelMathTranslation(drawing, images);
    const data = new Float32Array(NUMBERS_AT + numbers.length);
    data.set([Number.NaN, Number.POSITIVE_INFINITY, LARGEST, rescale ? 1 : 0, rescale?.low ?? 0, rescale?.high ?? 1, clip ? 1 : 0]);
    data.set(numbers, NUMBERS_AT);
    return data;
  },
};
