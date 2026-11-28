// Functions of one number that WGSL does not have, or has only in a form that loses the digits of a small result
// in 32-bit floats, for the kernels on the GPU (gpu-kernels.ts) that need them: the CPU works these out in 64
// bits, where 1 + x and e^x − 1 lose nothing that shows.
//
//   log1pOf(v)    ln(1 + v), to the last digits for a small v (Goldberg's: the rounding of 1 + v cancels out)
//   expm1Of(v)    e^v − 1, the same way (Kahan's)
//   asinhOf(v)    asinh(v) by way of log1pOf, so that a small v keeps its digits
//   sinhOf(v)     sinh(v) by way of expm1Of, for the same reason
export const FUNCTIONS_WGSL = /* wgsl */ `
fn log1pOf(v: f32) -> f32 {
  let u = 1.0 + v;
  if (u == 1.0) { return v; }
  return log(u) * v / (u - 1.0);
}

fn expm1Of(v: f32) -> f32 {
  if (v > 80.0) { return exp(v); }
  let u = exp(v);
  if (u == 1.0) { return v; }
  let less = u - 1.0;
  if (less == -1.0) { return -1.0; }
  return less * v / log(u);
}

fn asinhOf(v: f32) -> f32 {
  let a = abs(v);
  let r = log1pOf(a + a * a / (1.0 + sqrt(1.0 + a * a)));
  if (v < 0.0) { return -r; }
  return r;
}

fn sinhOf(v: f32) -> f32 {
  let e = expm1Of(v);
  return 0.5 * (e + e / (e + 1.0));
}
`;
