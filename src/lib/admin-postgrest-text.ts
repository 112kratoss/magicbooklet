/**
 * Free text inside a PostgREST filter. Two languages read it on the way: LIKE,
 * where %, _ and \ are special, and PostgREST's own `or=(…)` list, where a
 * comma or a bracket would end the value. An operator's search is letters in
 * both, so a term can never widen a search or add a condition to it.
 */

export function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/** A value for inside `.or('column.operator.<here>')`. */
export function quoteFilterValue(value: string): string {
  return `"${value.replace(/[\\"]/g, (character) => `\\${character}`)}"`;
}

/** `*term*` for ilike, quoted for an `or` list. PostgREST reads * as %. */
export function containsFilterValue(term: string): string {
  return quoteFilterValue(`*${escapeLike(term.replace(/\*/g, ' '))}*`);
}
