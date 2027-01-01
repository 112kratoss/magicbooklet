'use client';

import { useEffect, useState } from 'react';

import { useAuth } from '@/components/AuthProvider';
import { readRemixSource, type RemixReader } from '@/lib/use-remix-source-read';
import { createFilmKeptReads, type FilmKeptReads } from '@/lib/video-edit-film-kept';

/** How the clips of the open edit were filmed, read as the account whose edit it is. */
export function useEditFilmKept(): FilmKeptReads {
  const { user, session } = useAuth();
  const [account, token] = [user?.id ?? null, session?.access_token ?? null];
  const [{ reads, readAs }] = useState(() => {
    let reader: RemixReader = { formAccount: account, pageToken: token };
    return {
      reads: createFilmKeptReads((id) => readRemixSource({ id, postId: null }, reader)),
      readAs(next: RemixReader) {
        reader = next;
      },
    };
  });
  useEffect(() => readAs({ formAccount: account, pageToken: token }), [readAs, account, token]);
  return reads;
}
