import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import { useAuth } from '@/lib/auth';
import { readShownStudioTemplates } from '@/lib/preset-policy/preset-policy';

/**
 * Which of the studio's templates are switched on (owner, 2026-12-31). Their cards and screens ship
 * with the app, so an operator's switch in the console is what takes one off, with no update: the
 * server says which are on beside the one-tap templates (`GET /api/presets`), and refuses a new run
 * of one that is off whatever is drawn here (`src/lib/studio-template-switches.ts`).
 *
 * - a list: the ones that are on.
 * - `null`: nothing to go by (no answer could be had, or none in time, or a server that does not
 *   say): all are shown.
 * - `undefined`: the first answer is still on its way.
 */
export type ShownStudioTemplates = readonly string[] | null | undefined;

const STORAGE_KEY = 'magicbooklet.studioTemplates.v1';

/** How long a phone that has never had an answer waits for its first: a request that hangs takes a minute to fail. */
const FIRST_ANSWER_WAIT_MS = 3_000;

// The last answer, kept from one launch to the next: Templates draws its cards at once from it, and
// one that was switched off does not come back for the second a fresh answer takes.
let kept: ShownStudioTemplates;

async function readKept(): Promise<ShownStudioTemplates> {
  try {
    return readShownStudioTemplates({ studioTemplates: JSON.parse((await AsyncStorage.getItem(STORAGE_KEY)) ?? 'null') }) ?? undefined;
  } catch {
    return undefined;
  }
}

/** The one-tap templates, and which of the studio's are on: one read for the catalog and the studio's screens. */
export function usePresetList() {
  const { api } = useAuth();
  return useQuery({ queryKey: ['presets', 'mobile'], queryFn: () => api.listPresets() });
}

export function useShownStudioTemplates(): ShownStudioTemplates {
  const { data, isError, fetchStatus } = usePresetList();
  const [last, setLast] = useState(kept);
  // One list for one answer, so it is kept once and not at every render.
  const answer = useMemo(() => (data === undefined ? undefined : readShownStudioTemplates(data)), [data]);

  useEffect(() => {
    if (kept !== undefined) return;
    let left = false;
    void readKept().then((read) => {
      kept ??= read;
      if (!left) setLast(kept);
    });
    return () => {
      left = true;
    };
  }, []);

  useEffect(() => {
    if (!answer) return;
    kept = answer;
    void AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(answer)).catch(() => undefined);
  }, [answer]);

  const waiting = !last && answer === undefined && !isError && fetchStatus !== 'paused';
  const [waitedLong, setWaitedLong] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setWaitedLong(true), FIRST_ANSWER_WAIT_MS);
    return () => clearTimeout(timer);
  }, [waiting]);

  if (answer) return answer;
  if (last) return last;
  return waiting && !waitedLong ? undefined : null;
}

/** Whether a template's card is drawn. Nothing is drawn before the first answer, so none has to be taken away again. */
export function isStudioTemplateShown(shown: ShownStudioTemplates, template: string): boolean {
  return shown === null || Boolean(shown?.includes(template));
}

/** Test-only: a phone that has never had an answer. */
export function forgetShownStudioTemplatesForTests() {
  kept = undefined;
}
