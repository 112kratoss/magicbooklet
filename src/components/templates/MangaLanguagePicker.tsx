'use client';

/**
 * The language the characters of a Manga to anime film speak, in the browser's own list (owner, 2027-01-02). The
 * app's is in `ugc-mobile/components/manga-to-anime-screen.tsx`.
 */

import { useRef } from 'react';

import { Text } from '@/components/DesignSystem';
import { useFieldValueBeforeHydration } from '@/lib/use-field-value-before-hydration';
import {
  MANGA_LANGUAGE_HINT,
  MANGA_LANGUAGE_LABEL,
  MANGA_LANGUAGES,
  readMangaLanguage,
  type MangaLanguageId,
} from '../../../ugc-mobile/lib/manga-to-anime-policy/manga-to-anime-policy';

export function MangaLanguagePicker({ language, onChange }: { language: MangaLanguageId; onChange: (language: MangaLanguageId) => void }) {
  const listRef = useRef<HTMLSelectElement>(null);
  const choose = (value: string) => {
    const picked = readMangaLanguage(value);
    if (picked) onChange(picked);
  };
  // As for the look (`MangaLookPicker`): one picked before the page's script ran counts.
  useFieldValueBeforeHydration(listRef, { drawn: language, onValue: choose });

  return (
    <div>
      <label htmlFor="manga-language"><Text as="span" variant="bodySm" className="font-bold text-white">{MANGA_LANGUAGE_LABEL}</Text></label>
      <Text variant="bodySm" id="manga-language-hint" className="mt-1">{MANGA_LANGUAGE_HINT}</Text>
      <select
        ref={listRef}
        id="manga-language"
        aria-describedby="manga-language-hint"
        value={language}
        onChange={(event) => choose(event.target.value)}
        className="ui-focus-ring mt-3 min-h-12 w-full max-w-72 rounded-2xl border border-[var(--ui-border-default)] bg-[var(--ui-surface-inset)] px-4 py-3 text-white"
      >
        {MANGA_LANGUAGES.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select>
    </div>
  );
}
