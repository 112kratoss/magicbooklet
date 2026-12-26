/**
 * Edits whose last save is still on its way after their page was left. Whatever reads edits next, the
 * list or the editor opened again, waits for it: a moment too soon it would find the edit as it was
 * before, and the next change would meet a version that is not the one it was made from.
 */
const leaving = new Map<string, Promise<void>>();
/** However slow the connection is, nobody waits longer than this: for the list, and for the very edit that was left. */
const MOST_MS = 4_000;
const MOST_OF_ONE_MS = 15_000;

export function editLeaves(id: string, stored: Promise<unknown>): void {
  const entry: Promise<void> = stored.then(() => {}, () => {}).then(() => {
    if (leaving.get(id) === entry) leaving.delete(id);
  });
  leaving.set(id, entry);
}

/** Resolves once the edit named, or every one of them, is stored or has turned out not to be. */
export async function editsAreStored(id?: string): Promise<void> {
  const awaited = id === undefined ? [...leaving.values()] : [leaving.get(id)].filter((entry) => entry !== undefined);
  if (awaited.length === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([Promise.all(awaited), new Promise((resolve) => (timer = setTimeout(resolve, id === undefined ? MOST_MS : MOST_OF_ONE_MS)))]);
  clearTimeout(timer);
}
