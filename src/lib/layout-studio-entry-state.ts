// What the studio writes on its history entry: the key of a new layout's create, kept with the
// entry the new layout was opened on, and the entry's state once the layout is stored. Pure: the
// page hands in `history.state` and writes back what these answer (`currentLayoutEntryPlace`, at
// the end, is the one function here that reads the browser).
//
// The key lives with the history entry, not with the address. Every new blank layout has the same
// address, so the address cannot tell this entry's layout from the next one's; an entry's state
// survives a reload and comes back with Back and Forward, and a fresh "Blank layout" is a fresh
// entry with no key.
//
// It is kept in two places. On the entry's state, which every browser has; and, where the browser
// names its entries (the Navigation API's `currentEntry.key`, the same through a reload and through
// Back and Forward, another for every new entry), in the tab's session storage under that name.
// The second is the one that holds: Next writes an entry's state again after a navigation onto it
// or a refresh, and leaves out what others had put there, so a key kept on the state alone can be
// gone by the time the page is reloaded (a slow CI runner met exactly that).

export const LAYOUT_CREATE_MARK = 'layoutStudioCreate';

const fields = (state: unknown): Record<string, unknown> => (typeof state === 'object' && state !== null ? { ...(state as Record<string, unknown>) } : {});

/** The create key the entry carries, if a new layout opened on it has been changed. */
export function readLayoutCreateMark(state: unknown): string | null {
  const key = fields(state)[LAYOUT_CREATE_MARK];
  return typeof key === 'string' && key !== '' ? key : null;
}

/** The entry's state with the create key on it, everything else as it was (Next's own fields too). */
export function withLayoutCreateMark(state: unknown, key: string): Record<string, unknown> {
  return { ...fields(state), [LAYOUT_CREATE_MARK]: key };
}

/**
 * The entry's state once its new layout is stored and the address names it: the key is done with,
 * and Next's two fields are left out so that Next's own `replaceState` writes them back and tells
 * its router the new address (a state that carries `__NA` is passed straight through, and the
 * router would go on holding the old one). Anything else on the entry stays.
 */
export function storedLayoutEntryState(state: unknown): Record<string, unknown> {
  const kept = fields(state);
  delete kept[LAYOUT_CREATE_MARK];
  delete kept.__NA;
  delete kept.__PRIVATE_NEXTJS_INTERNALS_TREE;
  return kept;
}

/** Where a new layout's create key is kept: the entry's state, and storage under the entry's own key. */
export interface LayoutEntryPlace {
  /** `history.state` of the entry the page is on. */
  state: unknown;
  /** The entry's own key (`navigation.currentEntry.key`), or null where the browser gives none. */
  entryKey: string | null;
  /** The tab's session storage, or null where there is none. */
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
}

const storedUnder = (entryKey: string): string => `${LAYOUT_CREATE_MARK}:${entryKey}`;

/** The create key of the new layout this entry was opened on, from wherever it still is. */
export function readLayoutCreateKey(place: LayoutEntryPlace): string | null {
  if (place.entryKey && place.storage) {
    try {
      const kept = place.storage.getItem(storedUnder(place.entryKey));
      if (kept) return kept;
    } catch {
      // Storage the tab may not use is no storage.
    }
  }
  return readLayoutCreateMark(place.state);
}

/** Keeps the key under the entry's own key. The mark on the entry's state is the page's to write (`withLayoutCreateMark`). */
export function keepLayoutCreateKey(place: LayoutEntryPlace, key: string): void {
  if (!place.entryKey || !place.storage) return;
  try {
    place.storage.setItem(storedUnder(place.entryKey), key);
  } catch {
    // As above: the mark on the state still stands.
  }
}

/** The entry's new layout is stored and the address names it: the key is done with. */
export function forgetLayoutCreateKey(place: LayoutEntryPlace): void {
  if (!place.entryKey || !place.storage) return;
  try {
    place.storage.removeItem(storedUnder(place.entryKey));
  } catch {
    // Nothing was kept there.
  }
}

const madeUnder = (createKey: string): string => `layoutStudioMade:${createKey}`;

/**
 * The layout a create key made, kept by the key in the tab's storage. The address that names a
 * new layout once it is stored is written on the entry the page is on, and that is not always the
 * entry the layout was opened on: with a leave question up, the question's own entry is on top,
 * and the one under it goes on saying "new". This is what says whose that entry is.
 */
export function keepLayoutMadeUnderKey(place: Pick<LayoutEntryPlace, 'storage'>, createKey: string, layoutId: string): void {
  if (!place.storage) return;
  try {
    place.storage.setItem(madeUnder(createKey), layoutId);
  } catch {
    // Not kept: the entry is then taken for a new layout's, as it was before this was kept at all.
  }
}

/**
 * The marks the leave question keeps on the studio's two entries (`use-leave-guard.ts`, which is
 * given the first as its `historyKey` and adds `Page` for the second): its own entry, on top
 * while leaving would lose work, and the page's entry under it. Both hold the question's id.
 */
export const LAYOUT_LEAVE_GUARD_KEY = 'layoutStudioLeaveGuard';
const LEAVE_GUARD_PAGE_KEY = `${LAYOUT_LEAVE_GUARD_KEY}Page`;

const shownUnderGuard = (guardId: string): string => `layoutStudioGuardShows:${guardId}`;
const markOn = (state: unknown, name: string): string | null => {
  const value = fields(state)[name];
  return typeof value === 'string' && value !== '' ? value : null;
};

/** Whether the entry the page is on is the leave question's own, over the page's entry. */
export function layoutEntryIsLeaveQuestions(place: Pick<LayoutEntryPlace, 'state'>): boolean {
  return markOn(place.state, LAYOUT_LEAVE_GUARD_KEY) !== null;
}

/**
 * Called as a layout's address is written on the entry the page is on. Where that entry is the
 * leave question's, the page's own entry under it keeps the address it had: "new" for a layout
 * first stored, the original's for a layout kept as a copy. So the layout is kept by the
 * question's id, which that entry carries too.
 */
export function keepLayoutShownUnderGuard(place: LayoutEntryPlace, layoutId: string): string | null {
  const guardId = markOn(place.state, LAYOUT_LEAVE_GUARD_KEY);
  if (!guardId || !place.storage) return null;
  try {
    place.storage.setItem(shownUnderGuard(guardId), layoutId);
    return guardId;
  } catch {
    // Not kept: the entry is then taken at its address, as it was before this was kept at all.
    return null;
  }
}

/**
 * The id of the layout the studio of this entry shows, where the entry's own address does not
 * say it: the layout its create key made, or the one written on the leave question's entry over
 * it. Null for every other entry, and wherever this tab kept neither.
 */
export function readLayoutShownFromEntry(place: LayoutEntryPlace): string | null {
  if (!place.storage) return null;
  const createKey = readLayoutCreateKey(place);
  const guardId = markOn(place.state, LEAVE_GUARD_PAGE_KEY);
  try {
    // The question's record first: it is the later one where a layout was made and then copied.
    return (guardId && place.storage.getItem(shownUnderGuard(guardId))) || (createKey && place.storage.getItem(madeUnder(createKey))) || null;
  } catch {
    return null;
  }
}

/**
 * Leaving was chosen at the leave question, so the studio that was open is being left: what its
 * entries were kept as showing is forgotten, and each of them is taken at its address again.
 * Without this, a link to the layout the entry under the question still names (the original of a
 * copy) stepped back onto that entry, where the record kept the studio being left, under the
 * other's address.
 *
 * `guardId` is the question's id the record was kept under (`keepLayoutShownUnderGuard` answers
 * it), and `createKey` the key a new layout was first stored under: the studio remembers both.
 * They cannot be read from the entry by then, since the question takes its mark off its entry
 * before it says that leaving was chosen. The create key itself stays with its entry: opened
 * again, it still asks for the layout the key made.
 */
export function forgetLayoutShownOnLeave(place: Pick<LayoutEntryPlace, 'storage'>, guardId: string | null, createKey: string | null): void {
  if (!place.storage) return;
  try {
    if (guardId) place.storage.removeItem(shownUnderGuard(guardId));
    if (createKey) place.storage.removeItem(madeUnder(createKey));
  } catch {
    // Nothing was kept there.
  }
}

/** The history entry the page is on, as the keeping above needs it. The one reader of the browser here. */
export function currentLayoutEntryPlace(): LayoutEntryPlace {
  const navigation = (window as { navigation?: { currentEntry?: { key?: unknown } | null } }).navigation;
  const entryKey = navigation?.currentEntry?.key;
  let storage: Storage | null = null;
  try {
    storage = window.sessionStorage;
  } catch {
    // A tab that may not use storage.
  }
  return { state: window.history.state, entryKey: typeof entryKey === 'string' && entryKey !== '' ? entryKey : null, storage };
}
