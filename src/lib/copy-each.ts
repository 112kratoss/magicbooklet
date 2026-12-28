/**
 * Makes each item's copy, `atOnce` at a time, and answers them in the items' order. One that fails
 * stops the rest from starting, and the copies already under way are waited for before its error
 * is thrown: the caller then takes back everything made, and nothing lands after it has.
 */
export async function copyEach<T, R>(
  items: readonly T[],
  atOnce: number,
  copy: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const made = new Array<R>(items.length);
  const failures: unknown[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, async () => {
    while (failures.length === 0 && next < items.length) {
      const index = next;
      next += 1;
      try {
        made[index] = await copy(items[index]!, index);
      } catch (error) {
        failures.push(error);
      }
    }
  }));
  if (failures.length > 0) throw failures[0];
  return made;
}
