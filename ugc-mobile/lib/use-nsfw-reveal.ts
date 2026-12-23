import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { useAuth } from '@/lib/auth';
import { canRevealNsfwInApp } from '@/lib/nsfw-reveal-policy';
import type { ShowcaseFeedItem } from '@/lib/types';

const SHOWN_FOR_MS = 10 * 60 * 1000;

interface Held {
  /** The viewer and the post it was asked for. */
  of: string;
  item?: ShowcaseFeedItem;
  /** When it is covered again. */
  until?: number;
  loading?: boolean;
  error?: string;
}

/** What `NsfwPostNotice` draws: the original of a covered post, and the way to it and back. */
export interface NsfwReveal {
  item: ShowcaseFeedItem | null;
  /** When it is covered again, in ms since the epoch: what is opened from it is covered then too. */
  until: number | null;
  loading: boolean;
  error: string | null;
  show: () => Promise<void>;
  hide: () => void;
}

/**
 * The original of a post its creator marked NSFW, from the press that reveals it until it is
 * covered again: Hide, ten minutes, the app leaving the foreground, another post or account. It
 * lives here and in no feed query, which are kept on the phone.
 *
 * The screen holds it, not the notice, which stands in the thread's list. As the comments appear
 * the list gains its pull to refresh, and React Native then builds everything in it again
 * (`ScrollView`: on iOS the refresh control becomes the content's elder sibling). Held by the
 * notice, the original went in the frame it came in, and no post could be revealed on an iPhone
 * (2026-10-13 to 2026-12-23).
 */
export function useNsfwReveal(postId: string | null): NsfwReveal {
  const { api, user } = useAuth();
  const [held, setHeld] = useState<Held | null>(null);
  const of = `${user?.id ?? ''} ${postId ?? ''}`;
  if (held && held.of !== of) setHeld(null);
  const item = held?.item ?? null;
  const until = held?.until ?? null;

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') setHeld((now) => (now?.item ? null : now));
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (until === null) return undefined;
    const timeout = setTimeout(() => setHeld(null), until - Date.now());
    return () => clearTimeout(timeout);
  }, [until]);

  const show = async () => {
    if (!postId || !canRevealNsfwInApp(Platform.OS)) return;
    setHeld({ of, loading: true });
    const answer = await api.revealNsfwPost(postId).then(
      (response): Held => (response.item?.nsfwRevealed
        ? { of, item: response.item, until: Date.now() + SHOWN_FOR_MS }
        : { of, error: 'This post is unavailable.' }),
      (failure: unknown): Held => ({ of, error: failure instanceof Error ? failure.message : 'Could not reveal this post. Please retry.' }),
    );
    // Not for a post or an account left meanwhile, and not while the app is out of sight.
    const next = answer.item && AppState.currentState !== 'active' ? null : answer;
    setHeld((now) => (now?.of === of && now.loading ? next : now));
  };

  return { item, until, loading: held?.loading === true, error: held?.error ?? null, show, hide: () => setHeld(null) };
}
