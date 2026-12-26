import { afterEach, describe, expect, it } from 'vitest';

import {
  __resetActivityLocksForTest,
  acquireActivityLock,
  activeWorkReasons,
  hasActiveWork,
  subscribeToActivity,
} from '../lib/app-activity';
import {
  FOREGROUND_RELOAD_THRESHOLD_MS,
  decideUpdateAction,
  decideUpdateActionNow,
  isAboveHostedSheets,
  isUpdatePromptPlace,
  type UpdateDecisionContext,
} from '../lib/app-update-policy';

const IDLE: UpdateDecisionContext = {
  isUpdatePending: true,
  isCritical: false,
  hasActiveWork: false,
  backgroundedForMs: FOREGROUND_RELOAD_THRESHOLD_MS,
  atCalmPlace: true,
  isCovered: false,
  dismissed: 'none',
};

/** Someone browsing: the update landed while they were in the app. */
const BROWSING: UpdateDecisionContext = { ...IDLE, backgroundedForMs: 0 };

afterEach(() => {
  __resetActivityLocksForTest();
});

describe('activity locks', () => {
  it('holds until released, and releases idempotently', () => {
    expect(hasActiveWork()).toBe(false);

    const release = acquireActivityLock('generation');
    expect(hasActiveWork()).toBe(true);
    expect(activeWorkReasons()).toEqual(['generation']);

    release();
    expect(hasActiveWork()).toBe(false);
    // A second release must not disturb anything — useEffect cleanups can and
    // do run twice under StrictMode.
    release();
    expect(hasActiveWork()).toBe(false);
  });

  it('never lets one activity release another', () => {
    // The bug a boolean would have: upload finishes, clears the flag, and the
    // still-running generation is silently declared idle.
    const releaseGeneration = acquireActivityLock('generation');
    const releaseUpload = acquireActivityLock('upload');
    expect(activeWorkReasons()).toEqual(['generation', 'upload']);

    releaseUpload();
    expect(hasActiveWork()).toBe(true);
    expect(activeWorkReasons()).toEqual(['generation']);

    releaseGeneration();
    expect(hasActiveWork()).toBe(false);
  });

  it('deduplicates reasons but not locks', () => {
    const releaseFirst = acquireActivityLock('upload');
    const releaseSecond = acquireActivityLock('upload');
    expect(activeWorkReasons()).toEqual(['upload']);

    releaseFirst();
    expect(hasActiveWork()).toBe(true);

    releaseSecond();
    expect(hasActiveWork()).toBe(false);
  });

  it('notifies subscribers on both transitions', () => {
    const seen: boolean[] = [];
    const unsubscribe = subscribeToActivity((busy) => seen.push(busy));

    const release = acquireActivityLock('purchase');
    release();
    unsubscribe();
    acquireActivityLock('purchase');

    expect(seen).toEqual([true, false]);
  });
});

describe('where a routine update may ask', () => {
  it.each(['/', '/showcase', '/studio', '/profile'])('asks on %s', (pathname) => {
    expect(isUpdatePromptPlace(pathname)).toBe(true);
  });

  it.each([
    '/creator', '/create/video', '/post/new', '/pricing', '/search', '/onboarding', '/auth', '/join',
    '/viewer', '/showcase/3f0c', '/support', '/edit-profile', '', null, undefined,
  ])('holds back on %s', (pathname) => {
    expect(isUpdatePromptPlace(pathname)).toBe(false);
  });
});

describe('the screens an iPhone presents above the app’s own window', () => {
  it.each(['/auth', '/join', '/edit-profile'])('covers a sheet the app draws, on %s', (pathname) => {
    expect(isAboveHostedSheets(pathname, 'ios')).toBe(true);
    // Android draws them in the one window, under the sheet.
    expect(isAboveHostedSheets(pathname, 'android')).toBe(false);
  });

  it('leaves every other screen', () => {
    for (const pathname of ['/', '/creator', '/viewer', '/onboarding', null, undefined]) {
      expect(isAboveHostedSheets(pathname, 'ios')).toBe(false);
    }
  });
});

describe('decideUpdateAction', () => {
  it('waits when there is nothing to apply', () => {
    expect(decideUpdateAction({ ...IDLE, isUpdatePending: false })).toBe('wait');
    expect(decideUpdateAction({ ...IDLE, isUpdatePending: false, isCritical: true })).toBe('wait');
  });

  it('applies a routine update silently after a long enough absence', () => {
    expect(decideUpdateAction(IDLE)).toBe('apply-silently');
  });

  // Owner, 2026-12-26: someone using the app is told an update is ready, and chooses.
  it('asks someone browsing, and never reloads under them', () => {
    expect(decideUpdateAction(BROWSING)).toBe('prompt');
    expect(
      decideUpdateAction({ ...IDLE, backgroundedForMs: FOREGROUND_RELOAD_THRESHOLD_MS - 1 }),
    ).toBe('prompt');
  });

  it('holds a routine prompt until the person is somewhere a restart costs nothing', () => {
    expect(decideUpdateAction({ ...BROWSING, atCalmPlace: false })).toBe('wait');
    // A critical one does not wait for that.
    expect(decideUpdateAction({ ...BROWSING, atCalmPlace: false, isCritical: true })).toBe('prompt');
  });

  // Review of #1211: a critical sheet drew itself under the first-open intro, where nobody saw it.
  it('asks nobody while something covers the app, critical included', () => {
    expect(decideUpdateAction({ ...BROWSING, isCovered: true })).toBe('wait');
    expect(decideUpdateAction({ ...BROWSING, isCovered: true, isCritical: true })).toBe('wait');
    // What covers the app does not hold back an update nobody has to answer.
    expect(decideUpdateAction({ ...IDLE, isCovered: true })).toBe('apply-silently');
    expect(decideUpdateAction({ ...IDLE, isCovered: true, isCritical: true })).toBe('apply-silently');
  });

  it('asks about a routine update once, then leaves it as it always was', () => {
    const dismissed = { ...BROWSING, dismissed: 'routine' } as const;
    expect(decideUpdateAction(dismissed)).toBe('wait');
    expect(decideUpdateAction({ ...dismissed, backgroundedForMs: FOREGROUND_RELOAD_THRESHOLD_MS })).toBe('apply-silently');
    // "Not now" to a routine update does not answer for a critical one.
    expect(decideUpdateAction({ ...dismissed, isCritical: true })).toBe('prompt');
  });

  it('prompts for a critical update without waiting for the threshold', () => {
    expect(
      decideUpdateAction({ ...IDLE, isCritical: true, backgroundedForMs: 0 }),
    ).toBe('prompt');
  });

  it('never reloads while the app is busy, critical included', () => {
    // The rule the product chose deliberately: losing a paid-for render is
    // worse than running an old build for another ten minutes.
    expect(decideUpdateAction({ ...IDLE, hasActiveWork: true })).toBe('wait');
    expect(decideUpdateAction({ ...IDLE, hasActiveWork: true, isCritical: true })).toBe('wait');
    expect(
      decideUpdateAction({
        ...IDLE,
        hasActiveWork: true,
        isCritical: true,
        backgroundedForMs: FOREGROUND_RELOAD_THRESHOLD_MS * 10,
      }),
    ).toBe('wait');
  });

  it('stops prompting once dismissed, but can still land silently later', () => {
    const dismissed = { ...IDLE, isCritical: true, dismissed: 'critical' } as const;

    // Same session, user still active: no second prompt.
    expect(decideUpdateAction({ ...dismissed, backgroundedForMs: 0 })).toBe('wait');
    // They put the phone down for an hour: it applies quietly, no nagging.
    expect(decideUpdateAction(dismissed)).toBe('apply-silently');
  });

  it('reads the live activity registry through decideUpdateActionNow', () => {
    expect(decideUpdateActionNow({
      isUpdatePending: true,
      isCritical: false,
      backgroundedForMs: FOREGROUND_RELOAD_THRESHOLD_MS,
      atCalmPlace: true,
      isCovered: false,
      dismissed: 'none',
    })).toBe('apply-silently');

    const release = acquireActivityLock('generation');
    expect(decideUpdateActionNow({
      isUpdatePending: true,
      isCritical: false,
      backgroundedForMs: FOREGROUND_RELOAD_THRESHOLD_MS,
      atCalmPlace: true,
      isCovered: false,
      dismissed: 'none',
    })).toBe('wait');

    release();
  });

  it('keeps the threshold long enough that a glance at another app is safe', () => {
    // Pinned rather than asserted loosely: shortening this is a product
    // decision about interrupting people, not a tuning knob.
    expect(FOREGROUND_RELOAD_THRESHOLD_MS).toBe(30 * 60 * 1000);
  });
});
