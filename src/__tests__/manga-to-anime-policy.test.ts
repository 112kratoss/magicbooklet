import { describe, expect, it } from 'vitest';

import {
  addMangaPages,
  MANGA_FAILURE_WORDS,
  MANGA_MAX_PAGES,
  mangaChangeNote,
  mangaPagesBody,
  mangaPagesLeftOutNote,
  mangaStageLabel,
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

  it('sends them in that order, with a storage path only when there is one', () => {
    expect(mangaPagesBody([{ url: 'https://s/1', storagePath: 'u/1.jpg' }, { url: 'https://s/2', storagePath: null }]))
      .toEqual([{ url: 'https://s/1', storagePath: 'u/1.jpg' }, { url: 'https://s/2' }]);
  });
});

describe('the template\'s words', () => {
  it('says what is being done, and says again after a refusal', () => {
    expect(['writing', 'drawing', 'filming'].map((status) => mangaStageLabel(status as never, 0))).toEqual(['Reading your pages', 'Colouring the first panel', 'Filming']);
    expect(mangaStageLabel('filming', 1)).toBe('Adjusting the scene and filming again');
  });

  it('notes a change only when there was one', () => {
    const none = { renamed: ['THE RAIN SWORDSWOMAN'], realPeopleReplaced: false, softened: false, madeNonSexual: false };
    expect(mangaChangeNote(none)).toBeNull();
    expect(mangaChangeNote({ ...none, softened: true, frameDropped: true }))
      .toBe('We softened a few details the model would not film; filmed it from the story alone, since the model would not film from the picture.');
  });

  it('says nothing was charged only where the pages were turned down before anything was made', () => {
    const free = Object.entries(MANGA_FAILURE_WORDS).filter(([, words]) => words.includes('You were not charged')).map(([reason]) => reason);
    expect(free).toEqual(['not_a_comic', 'sexual']);
  });
});
