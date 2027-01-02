'use client';

/**
 * Where the look of a Manga to anime film is chosen: a picture of each, drawn in it, with its name under it (owner,
 * 2026-12-30). The pictures show one character of ours in both looks, so that all that differs is the look. The app's
 * is in `ugc-mobile/components/manga-to-anime-screen.tsx`.
 */

import clsx from 'clsx';
import { useLayoutEffect, useRef } from 'react';

import { Text } from '@/components/DesignSystem';
import {
  MANGA_LOOK_HINT,
  MANGA_LOOK_LABEL,
  MANGA_LOOKS,
  readMangaLook,
  type MangaLookId,
} from '../../../ugc-mobile/lib/manga-to-anime-policy/manga-to-anime-policy';

import animePicture from './manga-look-anime.webp';
import film3dPicture from './manga-look-film-3d.webp';

const PICTURES: Readonly<Record<MangaLookId, string>> = { 'film-3d': film3dPicture.src, anime: animePicture.src };

export function MangaLookPicker({ look, onChange }: { look: MangaLookId; onChange: (look: MangaLookId) => void }) {
  const groupRef = useRef<HTMLDivElement>(null);
  const readRef = useRef(false);
  // The server draws the first look chosen. Another picked before the page's script ran is heard by nobody, and the
  // next render would take it back: what the group shows as the page mounts counts (as the page's tick box does).
  useLayoutEffect(() => {
    if (readRef.current) return;
    readRef.current = true;
    const shown = groupRef.current?.querySelector<HTMLInputElement>('input:checked');
    if (shown && shown.value !== look) onChange(readMangaLook(shown.value));
  }, [look, onChange]);

  return (
    <div>
      <Text variant="bodySm" id="manga-look" className="font-bold text-white">{MANGA_LOOK_LABEL}</Text>
      <Text variant="bodySm" className="mt-1">{MANGA_LOOK_HINT}</Text>
      <div ref={groupRef} role="radiogroup" aria-labelledby="manga-look" className="mt-3 grid max-w-72 grid-cols-2 gap-3">
        {MANGA_LOOKS.map(({ id, name }) => (
          <label key={id} className="min-w-0 cursor-pointer">
            <input
              type="radio"
              name="manga-look"
              value={id}
              checked={look === id}
              onChange={() => onChange(id)}
              className="peer sr-only"
            />
            {/* The ring is drawn inside the tile's own box, so choosing one moves nothing. */}
            <span className={clsx('block overflow-hidden rounded-ui-xl border-2 transition-colors duration-150 peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--ui-focus)]/55', look === id ? 'border-[var(--ui-primary)]' : 'border-transparent')}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={PICTURES[id]} alt="" width={128} height={128} className="aspect-square h-auto w-full object-cover" />
            </span>
            <Text as="span" variant="bodySm" className={clsx('mt-1 block font-semibold', look === id ? 'text-white' : 'text-[var(--ui-text-secondary)]')}>{name}</Text>
          </label>
        ))}
      </div>
    </div>
  );
}
