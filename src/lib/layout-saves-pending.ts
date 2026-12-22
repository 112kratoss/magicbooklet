// The saves a studio sent as it was left, for whoever reads the list of layouts next. Leaving the
// studio for the list sends what is unsaved and draws the list in the same moment; read then, the
// list would not hold the layout just made, or would hold it as it was. The studio registers the
// save here, and the list waits for it before it reads. No studio code: the list imports this.

const pending = new Set<Promise<unknown>>();

/** A save that is on its way. It is forgotten when it settles, however it ends. */
export function trackLayoutSave(save: Promise<unknown>): void {
  pending.add(save);
  const forget = (): void => {
    pending.delete(save);
  };
  save.then(forget, forget);
}

/**
 * Resolves true once no save is on its way, those begun meanwhile included. With `withinMs`, false
 * if they have not settled by then: a save that hangs must not hold the list.
 */
export function layoutSavesSettled(withinMs?: number): Promise<boolean> {
  const settled = (async (): Promise<boolean> => {
    while (pending.size > 0) await Promise.allSettled([...pending]);
    return true;
  })();
  if (withinMs === undefined) return settled;
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), withinMs);
    void settled.then(() => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}
