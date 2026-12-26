/**
 * When an already-downloaded OTA update is allowed to take effect, and when the
 * person is asked about it.
 *
 * expo-updates does the fetching on its own: it checks on cold start, downloads
 * in the background, and swaps the new bundle in at the *next* cold start. This
 * module governs what is added on top of that, so an update does not have to
 * wait for someone to fully quit the app. The app also asks the server again
 * while it is open and when it comes back (`ota-update-check.ts`), so an update
 * published in the middle of a session is found in that session.
 *
 * The policy the product settled on:
 *
 *   - Someone using the app is asked (owner, 2026-12-26: "the user gets a pop up
 *     or bottom sheet ... saying there is an update waiting"). Update restarts
 *     the app into it; Not now leaves it to the next cold start or long absence,
 *     as every routine update was until that day. Asked once a session, and only
 *     where a restart loses nothing (`isUpdatePromptPlace`).
 *
 *   - Someone coming back after a long absence is not asked: the update is
 *     applied as they arrive, which reads as an ordinary launch.
 *
 *   - A build may be marked critical when it fixes something actively hurting
 *     users. Critical asks wherever the person is, as long as they can see the
 *     question, and says it is important.
 *
 *   - Nothing, critical included, asks or reloads while the app is busy.
 *     `hasActiveWork` is the veto, and it outranks every other signal here. See
 *     lib/app-activity.
 *
 * Keeping the decision in a pure function means the policy can be tested
 * exhaustively without a running app, an update server, or a real reload.
 */

import { hasActiveWork } from './app-activity';

/**
 * How long the app must have been away for a reload to read as a fresh launch.
 *
 * Thirty minutes, because the cost is asymmetric. Too short and someone who
 * glanced at a text message comes back to an app that blinked for no reason
 * they can see; too long and silent updates almost never land early and the
 * machinery earns nothing over the plain cold-start default. Half an hour is
 * past the point where a returning session already feels like a new one.
 */
export const FOREGROUND_RELOAD_THRESHOLD_MS = 30 * 60 * 1000;

/**
 * The tabs a routine update may ask on, as `usePathname()` names them: Home,
 * Explore, Alerts (`/studio`) and Profile, where people browse. A restart opens the app on
 * Home and restores nothing, so a creator, a composer, a search, a purchase or a
 * sign-in keeps its screen, and the question waits until they are back here.
 */
const UPDATE_PROMPT_PLACES: ReadonlySet<string> = new Set(['/', '/showcase', '/studio', '/profile']);

export function isUpdatePromptPlace(pathname: string | null | undefined): boolean {
  return typeof pathname === 'string' && UPDATE_PROMPT_PLACES.has(pathname);
}

/**
 * The screens an iPhone presents above the app's own window (`presentation:
 * 'fullScreenModal'` and `'modal'` in `app/_layout.tsx`). The update sheet is
 * drawn in that window, so on these it would open behind the screen, unseen,
 * and put away the keyboard someone is typing on. Android draws them in the
 * one window, under the sheet.
 */
const IOS_PRESENTED_SCREENS: ReadonlySet<string> = new Set(['/auth', '/join', '/edit-profile']);

export function isAboveHostedSheets(pathname: string | null | undefined, platform: string): boolean {
  return platform === 'ios' && typeof pathname === 'string' && IOS_PRESENTED_SCREENS.has(pathname);
}

/** What the person has already answered Not now to in this session. */
export type DismissedPrompt = 'none' | 'routine' | 'critical';

export type UpdateDecisionContext = {
  /** An update has finished downloading and is sitting ready. */
  isUpdatePending: boolean;
  /**
   * This update is flagged critical: the server lists it (`criticalUpdate` on
   * `/api/app-version`) or its manifest carries `extra.critical`. Routine
   * updates are false.
   */
  isCritical: boolean;
  /**
   * Any screen currently holds an activity lock — a generation is running, a
   * media upload is in flight, or a purchase sheet is open.
   */
  hasActiveWork: boolean;
  /**
   * Milliseconds the app spent backgrounded before this foreground event. Zero
   * when the decision is being made for a reason other than foregrounding.
   */
  backgroundedForMs: number;
  /** On one of the browsing screens (`isUpdatePromptPlace`), with nothing open over it and no keyboard up. */
  atCalmPlace: boolean;
  /** Something above the sheet hides it: the splash, the first-open intro, or `isAboveHostedSheets`. */
  isCovered: boolean;
  /** Asking again in the same session is nagging. */
  dismissed: DismissedPrompt;
};

export type UpdateDecision =
  /** Reload now, with no UI. The user should not be able to tell this happened. */
  | 'apply-silently'
  /** Show the update sheet and let the user choose when to restart. */
  | 'prompt'
  /** Do nothing. The update stays pending and applies at the next cold start. */
  | 'wait';

/**
 * Decide what to do with a pending update.
 *
 * The order of these checks is the policy. Read top to bottom:
 *
 *  1. Nothing to apply — nothing to do.
 *  2. **Busy always wins.** A generation, upload, or purchase in flight vetoes
 *     every reload including a critical one. This is the rule the product
 *     chose deliberately: the worst outcome is not a user running an old build
 *     for another ten minutes, it is a user watching a render they paid credits
 *     for vanish because the app restarted underneath them. Critical updates
 *     lose this argument on purpose.
 *  3. A critical update prompts as soon as it is safe, wherever the person is
 *     and can see it. Not now to a routine prompt does not answer for it.
 *  4. Someone just back from a long absence gets the update without a question:
 *     the reload is indistinguishable from a normal launch.
 *  5. Anyone else is asked, once, on a screen where a restart costs nothing.
 *  6. Anything else waits for the next cold start, which is expo-updates'
 *     own default and always correct.
 */
export function decideUpdateAction(context: UpdateDecisionContext): UpdateDecision {
  if (!context.isUpdatePending) return 'wait';
  if (context.hasActiveWork) return 'wait';

  if (context.isCritical && context.dismissed !== 'critical' && !context.isCovered) return 'prompt';

  if (context.backgroundedForMs >= FOREGROUND_RELOAD_THRESHOLD_MS) return 'apply-silently';

  if (context.dismissed === 'none' && context.atCalmPlace && !context.isCovered) return 'prompt';

  return 'wait';
}

/**
 * Convenience wrapper that reads the live activity registry, so callers do not
 * have to remember to pass it and cannot accidentally pass a stale value.
 */
export function decideUpdateActionNow(
  context: Omit<UpdateDecisionContext, 'hasActiveWork'>,
): UpdateDecision {
  return decideUpdateAction({ ...context, hasActiveWork: hasActiveWork() });
}
