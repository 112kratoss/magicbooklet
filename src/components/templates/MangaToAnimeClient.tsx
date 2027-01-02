'use client';

/**
 * Manga to anime on the web: one to four comic pages in story order, a note if the person wants to
 * add one, the look it is made in, the language it is spoken in, and one price. The server reads the panels, draws the characters and
 * the places, and films the pages (`src/lib/manga-to-anime-writer.ts`); this page only starts the run and follows it (`useStudioRun.ts`).
 * The app's screen is `ugc-mobile/components/manga-to-anime-screen.tsx`.
 */

import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ImagePlus, X } from 'lucide-react';

import { MediaFrame, Text } from '@/components/DesignSystem';
import { MangaLanguagePicker } from '@/components/templates/MangaLanguagePicker';
import { MangaLookPicker } from '@/components/templates/MangaLookPicker';
import { StudioIdeaField, StudioTemplatePage, useStudioPageKey } from '@/components/templates/StudioTemplatePage';
import { useStudioRun } from '@/components/templates/useStudioRun';
import {
  addMangaPages,
  inPageNameOrder,
  MANGA_DEFAULT_LANGUAGE,
  MANGA_DEFAULT_LOOK,
  MANGA_MAX_PAGES,
  MANGA_NOTE_LABEL,
  MANGA_NOTE_PLACEHOLDER,
  MANGA_PAGES_HINT,
  MANGA_TO_ANIME_NAME,
  MANGA_TO_ANIME_TAGLINE,
  MANGA_TO_ANIME_TEMPLATE_ID,
  mangaPagesLeftOutNote,
  moveMangaPage,
  removeMangaPage,
  type MangaLanguageId,
  type MangaLookId,
  type MangaPageChoice,
} from '../../../ugc-mobile/lib/manga-to-anime-policy/manga-to-anime-policy';

type ChosenPage = MangaPageChoice<Readonly<{ file: File; preview: string }>>;

let pagesPicked = 0;
const nextPageId = () => `page-${(pagesPicked += 1)}`;

export default function MangaToAnimeClient({ off = false }: { off?: boolean }) {
  return <MangaToAnimePage key={useStudioPageKey()} off={off} />;
}

/**
 * The pages picked, each with the address its picture is drawn from. An address is made when its
 * page is picked and let go of when the page leaves the box, or the box leaves the screen.
 */
function useMangaPages() {
  const [pages, setPages] = useState<ChosenPage[]>([]);
  const [leftOut, setLeftOut] = useState(0);
  const previews = useRef(new Set<string>());
  useEffect(() => {
    const live = previews.current;
    return () => {
      for (const preview of live) URL.revokeObjectURL(preview);
      live.clear();
    };
  }, []);

  const add = (files: readonly File[]) => {
    const added = inPageNameOrder(files, (file) => file.name).map((file) => ({ id: nextPageId(), page: file }));
    const kept = addMangaPages(pages, added.map(({ id, page }) => ({ id, page: { file: page, preview: '' } })));
    setPages(kept.pages.map((entry) => {
      if (entry.page.preview) return entry;
      const preview = URL.createObjectURL(entry.page.file);
      previews.current.add(preview);
      return { ...entry, page: { ...entry.page, preview } };
    }));
    setLeftOut(kept.leftOut);
  };
  const letGo = (entries: readonly ChosenPage[]) => {
    for (const { page } of entries) {
      URL.revokeObjectURL(page.preview);
      previews.current.delete(page.preview);
    }
  };
  const remove = (id: string) => {
    letGo(pages.filter((entry) => entry.id === id));
    setPages(removeMangaPage(pages, id));
    setLeftOut(0);
  };
  const move = (id: string, by: -1 | 1) => setPages(moveMangaPage(pages, id, by));
  const clear = () => {
    letGo(pages);
    setPages([]);
    setLeftOut(0);
  };
  return { pages, leftOut, add, remove, move, clear };
}

function MangaToAnimePage({ off }: { off: boolean }) {
  const [note, setNote] = useState('');
  const [look, setLook] = useState<MangaLookId>(MANGA_DEFAULT_LOOK);
  const [language, setLanguage] = useState<MangaLanguageId>(MANGA_DEFAULT_LANGUAGE);
  const { pages, leftOut, add, remove, move, clear } = useMangaPages();
  const studio = useStudioRun({
    template: MANGA_TO_ANIME_TEMPLATE_ID,
    returnUrl: '/templates/manga-to-anime',
    quote: { pictureCount: pages.length },
    words: note,
    ready: pages.length > 0,
    pictures: pages.map(({ page }) => page.file),
    given: (pictures) => ({ idea: note, pictures, look, language }),
    onStarted: () => {
      setNote('');
      clear();
    },
  });
  const leftOutNote = mangaPagesLeftOutNote(leftOut);

  return (
    <StudioTemplatePage name={MANGA_TO_ANIME_NAME} tagline={MANGA_TO_ANIME_TAGLINE} studio={studio} off={off}>
      <div>
        <Text variant="bodySm" className="font-bold text-white">Pages</Text>
        <Text variant="bodySm" className="mt-1">{MANGA_PAGES_HINT}</Text>
        {/* Tiles of one width that wrap: two to a row on a narrow phone, four in a column of the page. */}
        <ol aria-label="Your pages" className="mt-3 flex flex-wrap gap-3">
          {pages.map((entry, index) => (
            <li key={entry.id} className="w-28">
              <PageTile
                number={index + 1}
                last={index === pages.length - 1}
                preview={entry.page.preview}
                onRemove={() => remove(entry.id)}
                onMove={(by) => move(entry.id, by)}
              />
            </li>
          ))}
          {pages.length < MANGA_MAX_PAGES ? (
            <li className="w-28">
              <AddPages onAdd={add} />
            </li>
          ) : null}
        </ol>
        {leftOutNote ? <p role="status" className="mt-2 text-sm text-[var(--ui-text-muted)]">{leftOutNote}</p> : null}
      </div>
      <MangaLookPicker look={look} onChange={setLook} />
      <MangaLanguagePicker language={language} onChange={setLanguage} />
      <StudioIdeaField id="manga-to-anime-note" label={MANGA_NOTE_LABEL} placeholder={MANGA_NOTE_PLACEHOLDER} value={note} onChange={setNote} />
    </StudioTemplatePage>
  );
}

/** Where pages are picked, several at once, in the place the next page will take. */
function AddPages({ onAdd }: { onAdd: (files: File[]) => void }) {
  return (
    <label
      style={{ aspectRatio: '2 / 3' }}
      className={[
        'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-ui-xl border border-dashed',
        'border-[var(--ui-border-default)] bg-[var(--ui-surface-inset)] px-3 text-center text-sm font-bold',
        'text-[var(--ui-text-muted)] transition-colors duration-150 hover:text-[var(--ui-text-secondary)]',
        'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--ui-focus)]/55',
      ].join(' ')}
    >
      <ImagePlus className="h-5 w-5" aria-hidden />
      Add pages
      <input
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          // The same file can be picked again once it has been taken out.
          event.target.value = '';
          if (files.length) onAdd(files);
        }}
      />
    </label>
  );
}

const TILE_BUTTON = 'ui-focus-ring rounded-full p-2 text-[var(--ui-text-secondary)] hover:text-white disabled:opacity-40';

/** One page in the box, numbered in story order, with what moves it or takes it out. */
function PageTile({ number, last, preview, onRemove, onMove }: {
  number: number;
  last: boolean;
  preview: string;
  onRemove: () => void;
  onMove: (by: -1 | 1) => void;
}) {
  return (
    <figure className="relative">
      <MediaFrame aspectRatio="2 / 3" className="bg-black/40">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={preview} alt={`Page ${number}`} className="h-full w-full object-contain" />
      </MediaFrame>
      <figcaption className="mt-1 flex items-center justify-between gap-1">
        <span className="text-xs font-semibold text-[var(--ui-text-muted)]">Page {number}</span>
        <span className="flex">
          <button type="button" onClick={() => onMove(-1)} disabled={number === 1} className={TILE_BUTTON} aria-label={`Move page ${number} earlier`}>
            <ArrowLeft className="h-4 w-4" aria-hidden />
          </button>
          <button type="button" onClick={() => onMove(1)} disabled={last} className={TILE_BUTTON} aria-label={`Move page ${number} later`}>
            <ArrowRight className="h-4 w-4" aria-hidden />
          </button>
        </span>
      </figcaption>
      <button
        type="button"
        onClick={onRemove}
        className="ui-focus-ring absolute right-2 top-2 rounded-full bg-black/70 p-2 text-white"
        aria-label={`Remove page ${number}`}
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </figure>
  );
}
