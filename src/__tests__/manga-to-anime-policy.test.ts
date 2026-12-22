import { describe, expect, it } from 'vitest';

import { animeStudioChangeNote } from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';
import {
  addMangaPages,
  inPageNameOrder,
  MANGA_FRAME_DROPPED,
  MANGA_MAX_PAGES,
  MANGA_PAGE_REFUSALS,
  mangaPagesHint,
  mangaPagesLeftOutNote,
  moveMangaPage,
  removeMangaPage,
} from '../../ugc-mobile/lib/manga-to-anime-policy/manga-to-anime-policy';

const pages = (...ids: string[]) => ids.map((id) => ({ id, page: `${id}.png` }));
const order = (list: ReadonlyArray<{ id: string }>) => list.map(({ id }) => id).join('');

describe('the pages a person adds', () => {
  it('keeps them in the order they were picked, up to the most a clip takes, and says what was left out', () => {
    expect(order(addMangaPages(pages('a'), pages('b', 'c')).pages)).toBe('abc');
    const full = addMangaPages(pages('a', 'b'), pages('c', 'd', 'e', 'f'));
    expect(order(full.pages)).toBe('abcd');
    expect(full.pages).toHaveLength(MANGA_MAX_PAGES);
    expect(mangaPagesLeftOutNote(full.leftOut)).toBe('A clip takes 4 pages. The last 2 were left out.');
    expect(mangaPagesLeftOutNote(1)).toContain('The last one was left out.');
    expect(mangaPagesLeftOutNote(0)).toBeNull();
    expect(addMangaPages(full.pages, pages('g')).leftOut).toBe(1);
  });

  it('moves one a place at a time, never past an end, and never changes the list it was given', () => {
    const three = pages('a', 'b', 'c');
    expect(order(moveMangaPage(three, 'c', -1))).toBe('acb');
    expect(order(moveMangaPage(three, 'a', 1))).toBe('bac');
    expect(order(moveMangaPage(three, 'a', -1))).toBe('abc');
    expect(order(moveMangaPage(three, 'c', 1))).toBe('abc');
    expect(order(moveMangaPage(three, 'gone', 1))).toBe('abc');
    expect(order(removeMangaPage(three, 'b'))).toBe('ac');
    expect(order(three)).toBe('abc');
  });

  it('takes pages picked together in the order their names count up, unless one has no name', () => {
    const names = (...list: Array<string | null>) => list.map((name) => ({ name }));
    const sorted = (list: Array<{ name: string | null }>) => inPageNameOrder(list, ({ name }) => name).map(({ name }) => name);
    expect(sorted(names('page-10.png', 'page-2.png', 'Page-1.PNG'))).toEqual(['Page-1.PNG', 'page-2.png', 'page-10.png']);
    expect(sorted(names('IMG_0013.JPG', 'IMG_0012.JPG'))).toEqual(['IMG_0012.JPG', 'IMG_0013.JPG']);
    expect(sorted(names('b.png', null, 'a.png'))).toEqual(['b.png', null, 'a.png']);
  });

  it('asks for pages until there is one, then says whose may be used', () => {
    expect(mangaPagesHint(0)).toBe('Add 1 to 4 pages, in story order.');
    expect(mangaPagesHint(2)).toBe('Use pages you drew or have the right to use.');
  });
});

describe('the template\'s words', () => {
  it('says the film was made from the story when the coloured panel was dropped', () => {
    const none = { renamed: ['THE RAIN SWORDSWOMAN'], realPeopleReplaced: false, softened: false, madeNonSexual: false };
    expect(animeStudioChangeNote({ ...none, softened: true, frameDropped: true }, 2, MANGA_FRAME_DROPPED))
      .toBe('We filmed the cast as THE RAIN SWORDSWOMAN after the model refused the names; softened a few details the model would not film; filmed it from your pages\' story alone, since the model would not use the coloured panel.');
  });

  it('turns pages down under reasons the runs table takes, before anything is charged', () => {
    for (const [reason, words] of Object.entries(MANGA_PAGE_REFUSALS)) {
      expect(reason).toMatch(/^[a-z0-9-]{1,40}$/);
      expect(words).toMatch(/You were not charged\.$/);
    }
  });
});
