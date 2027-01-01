/**
 * What is open over a browsing screen, for the update sheet to wait on.
 *
 * A routine update asks on Home, Explore, Alerts and Profile because a restart
 * costs nothing there (`isUpdatePromptPlace`). A surface opened over one of
 * them changes that without changing the path: Home's comments with half a
 * comment in them are lost to a restart. Whoever draws such a surface holds the
 * prompt while it is up: every sheet in the overlay host does
 * (`components/overlay-host.tsx`), and so does a thread docked beside the feed
 * while it has a draft (`components/comments-sheet.tsx`).
 *
 * Not an activity lock (`lib/app-activity.ts`): nothing here is work a critical
 * update or a long absence has to wait for.
 */
const holds = new Set<symbol>();
const listeners = new Set<() => void>();

/** Hold the prompt back. Returns the release, for an effect's cleanup; a second call is a no-op. */
export function holdUpdatePrompt(): () => void {
  const hold = Symbol('update-prompt-hold');
  holds.add(hold);
  listeners.forEach((listener) => listener());
  return () => {
    if (!holds.delete(hold)) return;
    listeners.forEach((listener) => listener());
  };
}

export function isUpdatePromptHeld(): boolean {
  return holds.size > 0;
}

export function subscribeUpdatePromptHolds(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
