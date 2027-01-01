/**
 * Whether the pictures a layout's looks name are the creator's to use. The one way it is found out,
 * by the server for an agent and by the studio for the creator: their own library, asked for the ids
 * as them (the read get_generation makes, and `GET /api/generations`).
 *
 * An id the library does not answer is not there, and nothing more is known of it here or said of it
 * anywhere: it was never made, it is gone, or it is somebody else's, and which of the three is not
 * the caller's to learn.
 */

export type OwnCreation = Readonly<Record<string, unknown>>;

/** `listOwnerGenerationsForRoute` with the creator filled in: it answers their creations and nobody else's. */
export type ReadOwnCreations = (params: URLSearchParams) => Promise<{ generations: ReadonlyArray<OwnCreation> }>;

/** As many ids as the library answers at once. */
const IDS_A_READ = 50;

/** The creator's own among these ids. */
export async function readOwnCreations(ids: Iterable<string>, readOwn: ReadOwnCreations): Promise<Map<string, OwnCreation>> {
  const asked = [...new Set(ids)];
  const own = new Map<string, OwnCreation>();
  for (let from = 0; from < asked.length; from += IDS_A_READ) {
    const page = asked.slice(from, from + IDS_A_READ);
    // An archived picture is still the creator's, as it is to get_generation.
    const { generations } = await readOwn(new URLSearchParams({ ids: page.join(','), detail: 'summary', includeArchived: 'true' }));
    for (const creation of generations) if (typeof creation.id === 'string') own.set(creation.id, creation);
  }
  return own;
}

/** A finished picture with a file to send. A clip, a run that failed or is not done, and a file that is gone are not. */
export function isPictureToSend(creation: OwnCreation): boolean {
  return creation.status === 'succeeded' && creation.category === 'image' && typeof creation.output_url === 'string' && creation.output_url !== '' && !creation.moderation_removed_at;
}

export type LayoutPictureStanding = 'picture' | /** The creator's, and no picture to send. */ 'other' | 'absent';

export async function readLayoutPictures(ids: Iterable<string>, readOwn: ReadOwnCreations): Promise<(id: string) => LayoutPictureStanding> {
  const own = await readOwnCreations(ids, readOwn);
  return (id) => {
    const creation = own.get(id);
    return creation === undefined ? 'absent' : isPictureToSend(creation) ? 'picture' : 'other';
  };
}
