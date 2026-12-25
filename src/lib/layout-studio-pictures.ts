// The creator's own pictures, for the looks of a layout: a page of them to choose from, and the ones
// a layout names. Both are read from their library with the studio's session, which answers their
// creations and nobody else's. A layout holds an id and never an address, so what a picture is shown
// by here is read each time the studio is open, and stored nowhere.
import { isPictureToSend, readOwnCreations, type OwnCreation } from './layout-look-pictures';
import type { LayoutFetch } from './layout-session-fetch';
import { readJsonResponse } from './read-json-response';

export interface LayoutPicture {
  id: string;
  /** Its title, or what it was asked for with. */
  name: string;
  /** Where it is shown from. */
  src: string;
}

export interface LayoutPicturePage {
  pictures: LayoutPicture[];
  /** What the next page is asked for with. Null: that was the last. */
  next: string | null;
}

export interface LayoutStudioPictures {
  /** Finished pictures, newest first. Rejects where the library could not be read. */
  page(cursor: string | null): Promise<LayoutPicturePage>;
  /**
   * Each of these ids: its picture, or null where there is none of the creator's to send. Rejects
   * likewise. `again`: an address did not load, so what is known of them is read anew.
   */
  find(ids: readonly string[], again?: boolean): Promise<ReadonlyMap<string, LayoutPicture | null>>;
}

const PAGE_SIZE = 48;
/** The library lists clips among the pictures. A press reads on until it has a few rows of pictures, and no further than this. */
const ENOUGH = 12;
const PAGES_A_PRESS = 4;
const NAME_LENGTH = 80;
/** An address is signed for an hour: past this it is read again, which also finds a picture that is gone. */
const KEPT_MS = 50 * 60 * 1000;
/** One read this lately and still not loading is a picture that does not load: reading it once more would not end. */
const JUST_READ_MS = 60 * 1000;

const text = (value: unknown): string => (typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '');

const pictureOf = (creation: OwnCreation): LayoutPicture => ({
  id: String(creation.id),
  name: (text(creation.title) || text(creation.prompt)).slice(0, NAME_LENGTH),
  src: text(creation.preview_url) || String(creation.output_url),
});

export function createLayoutStudioPictures(send: LayoutFetch, now: () => number = Date.now): LayoutStudioPictures {
  const known = new Map<string, { picture: LayoutPicture; readAt: number }>();
  const read = async (params: URLSearchParams): Promise<{ generations: OwnCreation[]; next: string | null }> => {
    const response = await send(`/api/generations?${params.toString()}`);
    const answer = await readJsonResponse<{ generations?: unknown; pagination?: { nextCursor?: unknown } }>(response);
    if (!response.ok || !Array.isArray(answer.generations)) throw new Error('The library was not read.');
    const next = answer.pagination?.nextCursor;
    return { generations: answer.generations as OwnCreation[], next: typeof next === 'string' && next !== '' ? next : null };
  };

  return {
    async page(cursor) {
      const pictures: LayoutPicture[] = [];
      let next = cursor;
      for (let pages = 0; pages < PAGES_A_PRESS; pages++) {
        const answer = await read(new URLSearchParams({ detail: 'summary', limit: String(PAGE_SIZE), ...(next ? { cursor: next } : {}) }));
        pictures.push(...answer.generations.filter(isPictureToSend).map(pictureOf));
        next = answer.next;
        if (next === null || pictures.length >= ENOUGH) break;
      }
      for (const picture of pictures) known.set(picture.id, { picture, readAt: now() });
      return { pictures, next };
    },
    async find(ids, again = false) {
      const readAt = now();
      const asked = ids.filter((id) => readAt - (known.get(id)?.readAt ?? -Infinity) > (again ? JUST_READ_MS : KEPT_MS));
      if (asked.length > 0) {
        const own = await readOwnCreations(asked, read);
        for (const id of asked) {
          const creation = own.get(id);
          if (creation && isPictureToSend(creation)) known.set(id, { picture: pictureOf(creation), readAt });
          else known.delete(id);
        }
      }
      return new Map(ids.map((id) => [id, known.get(id)?.picture ?? null]));
    },
  };
}
