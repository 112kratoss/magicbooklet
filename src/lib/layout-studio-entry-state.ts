// What the studio writes on its history entry: the key of a new layout's create, kept with the
// entry the new layout was opened on, and the entry's state once the layout is stored. Pure: the
// page hands in `history.state` and writes back what these answer.
//
// The key lives with the history entry, not with the address. Every new blank layout has the same
// address, so the address cannot tell this entry's layout from the next one's; an entry's state
// survives a reload and comes back with Back and Forward, and a fresh "Blank layout" is a fresh
// entry with no key.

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
