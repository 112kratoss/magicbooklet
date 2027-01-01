/**
 * Whether two pieces of plain data read the same, compared without building anything. Not by their text:
 * what comes back from a `jsonb` column has its keys in the database's order. A field that is undefined
 * is one that is not there, and what is the same object in both is not read.
 */
export function samePlainData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    if (a.length !== other.length) return false;
    for (let index = 0; index < a.length; index++) if (!samePlainData(a[index], other[index])) return false;
    return true;
  }
  const one = a as Record<string, unknown>;
  const other = b as Record<string, unknown>;
  const keys = Object.keys(one).filter((key) => one[key] !== undefined);
  if (keys.length !== Object.keys(other).filter((key) => other[key] !== undefined).length) return false;
  for (const key of keys) if (!samePlainData(one[key], other[key])) return false;
  return true;
}
