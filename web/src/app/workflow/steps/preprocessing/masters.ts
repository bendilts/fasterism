// A Calibrate step's masters in words: which are connected, and so used, and which are not. A master is used
// exactly when its port has a line, unless nothing arrives along that line (docs/tools.md, "Empty inputs"), when
// the frames are calibrated without it.

/** The masters, by their input port, as the sentence names them. */
export const MASTERS = [
  { port: 'in_bias', name: 'master bias' },
  { port: 'in_dark', name: 'master dark' },
  { port: 'in_flat', name: 'master flat' },
] as const;

/** A list in words: "a", "a and b", "a, b and c" (or with "or"). */
export function listed(items: readonly string[], conjunction: 'and' | 'or' = 'and'): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} ${conjunction} ${items.at(-1) ?? ''}`;
}

/**
 * What the step calibrates with: `connected` are the input ports a line ends on, `empty` those of them along
 * which it is known that nothing arrives.
 */
export function mastersInWords(connected: ReadonlySet<string>, empty: ReadonlySet<string> = new Set()): string {
  const used = MASTERS.filter((master) => connected.has(master.port) && !empty.has(master.port)).map((master) => `a ${master.name}`);
  const absent = MASTERS.filter((master) => !connected.has(master.port)).map((master) => master.name);
  const nothing = MASTERS.filter((master) => connected.has(master.port) && empty.has(master.port)).map((master) => master.name);
  const parts: string[] = [];
  parts.push(used.length > 0 ? `Calibrated with ${listed(used)}` : 'No master is used: nothing is subtracted or divided');
  if (nothing.length > 0) parts.push(`nothing arrives as the ${listed(nothing)}, so it is not used`);
  if (absent.length > 0 && used.length > 0) parts.push(`no ${listed(absent, 'or')} connected`);
  return `${parts.join('; ')}.`;
}
