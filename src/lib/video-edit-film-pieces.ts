import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * The pieces of a film a run has made and the next one goes on from: in the creator's own folder, by a
 * name no other run can give, until the film is whole or given up. Kept apart from what reads and makes
 * films, since whoever only asks for one clears them away too.
 */

export const FILM_PIECES_BUCKET = 'generated_videos';

export const filmPiecePath = (userId: string, requestId: string, index: number, claimToken: string): string => `${userId}/film_piece_${requestId}_${index}_${claimToken.slice(0, 8)}.mp4`;

export async function storeFilmPiece(serviceClient: SupabaseClient, to: string, piece: Buffer): Promise<void> {
  // A Blob: a Buffer would be stored as text.
  const { error } = await serviceClient.storage.from(FILM_PIECES_BUCKET).upload(to, new Blob([new Uint8Array(piece)], { type: 'video/mp4' }), { contentType: 'video/mp4', upsert: true });
  if (error) throw error;
}

export async function removeFilmPieces(serviceClient: SupabaseClient, pieces: readonly string[]): Promise<void> {
  if (pieces.length === 0) return;
  const { error } = await serviceClient.storage.from(FILM_PIECES_BUCKET).remove([...pieces]);
  if (error) throw error;
}
