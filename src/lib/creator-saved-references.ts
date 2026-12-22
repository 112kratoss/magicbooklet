/**
 * A creator's saved references, read back onto a page where some were picked meanwhile. The store keeps
 * each kind as one list under one key, so files were lost both ways until 2026-12-22: a pick's own
 * write replaced the saved list, and the saved list, read back, replaced the pick. Now the page holds
 * both, and no list is written while it is being read back.
 */

/**
 * The saved references and the ones picked meanwhile, as one list: the saved ones first, where a browser
 * quick to open its store has them already when something is picked. Nothing of either goes. Where the
 * model takes fewer (`limit`), the last saved ones stand past it, kept and not sent, and never what was
 * just picked. A model with no place for the kind (0) sends none of it, so there the order is plain.
 */
export function savedBesidePicks<T>(saved: readonly T[], picks: readonly T[], limit: number): T[] {
  const room = limit > 0 ? Math.max(0, limit - picks.length) : saved.length;
  return [...saved.slice(0, room), ...picks, ...saved.slice(room)];
}

type NamedReference = { id: string; displayName?: string | null; handle?: string | null };

/**
 * The same for references the prompt names by their @handle. Both lists start from the same defaults
 * (`@element_1`), so of two alike one gives way, and the words on the page say which. Words typed there
 * name what was picked there (`pageWordsStay`); the saved draft's words name the saved ones. `assign` is
 * the card's own rule (`assignElementHandles`, `assignSubjectHandles`): only the handles it gives are taken.
 */
export function namedSavedBesidePicks<T extends NamedReference>(
  saved: readonly T[],
  picks: readonly T[],
  { limit, pageWordsStay, assign }: {
    limit: number;
    pageWordsStay: boolean;
    assign: (items: T[]) => Array<T & { handle: string }>;
  },
): T[] {
  const named = assign(pageWordsStay ? [...picks, ...saved] : [...saved, ...picks]);
  const handles = new Map(named.map((item) => [item.id, item.handle]));
  return savedBesidePicks(saved, picks, limit).map((item) => ({ ...item, handle: handles.get(item.id) ?? item.handle }));
}

/**
 * The writes of those lists, held while they are being read back. A write made then would replace a saved
 * list nobody has seen yet, and it can arrive first: localforage waits twice for a store that is still
 * opening before it sends a page's first reads, and once before a later write.
 */
export function createSavedListWrites() {
  let held: { read: Promise<boolean>; waiting: Map<string, Promise<void>> } | null = null;

  return {
    /**
     * Holds the writes until `read` answers: true once the page's lists are the ones to keep, with the
     * saved ones in them or the store unable to give them; false for a read given up on, whose writes go
     * with it. A read begun while another is out takes its place, for the writes that follow.
     */
    holdFor(read: Promise<boolean>): void {
      const own = { read, waiting: new Map<string, Promise<void>>() };
      held = own;
      const release = () => {
        if (held === own) held = null;
      };
      read.then(release, release);
    },

    /**
     * Sends a list now, or, while the saved lists are being read back, as it stands once they are in
     * (`sendStanding`): one write of it, however many wait, and each of them answered by that one.
     */
    write(list: string, send: () => Promise<void>, sendStanding: () => Promise<void> = send): Promise<void> {
      if (!held) return send();
      const { read, waiting } = held;
      const write = waiting.get(list) ?? read.then((keeps) => (keeps ? sendStanding() : undefined));
      waiting.set(list, write);
      return write;
    },
  };
}
