/**
 * Edits whose last save is still on its way after their page was left. Whatever reads edits next, the
 * list or the editor opened again, waits for it: a moment too soon it would find the edit as it was
 * before, and the next change would meet a version that is not the one it was made from.
 */
interface Leaving {
  stored: Promise<void>;
  letGo: () => void;
}
const leaving = new Map<string, Leaving>();
/** However slow the connection is, nobody waits longer than this: for the list, and for the very edit that was left. */
const MOST_MS = 4_000;
const MOST_OF_ONE_MS = 15_000;

/** `letGo`: the edit is open anew before this was over, and what is left of its old page has to keep its hands off it. */
export function editLeaves(id: string, stored: Promise<unknown>, letGo: () => void = () => {}): void {
  const entry: Leaving = {
    letGo,
    stored: stored.then(() => {}, () => {}).then(() => {
      if (leaving.get(id) === entry) leaving.delete(id);
    }),
  };
  leaving.set(id, entry);
}

/**
 * Resolves once the edit named, or every one of them, is stored or has turned out not to be. An edit that
 * is opened after all that waiting is that page's alone: a start still on its way is asked about by the
 * new one, under the same key (video-edit-start-keeper.ts).
 */
export async function editsAreStored(id?: string): Promise<void> {
  const awaited = id === undefined ? [...leaving.values()] : [leaving.get(id)].filter((entry) => entry !== undefined);
  if (awaited.length === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([Promise.all(awaited.map(({ stored }) => stored)), new Promise((resolve) => (timer = setTimeout(resolve, id === undefined ? MOST_MS : MOST_OF_ONE_MS)))]);
  clearTimeout(timer);
  if (id === undefined) return;
  const [late] = awaited;
  if (leaving.get(id) !== late) return;
  leaving.delete(id);
  late.letGo();
}
