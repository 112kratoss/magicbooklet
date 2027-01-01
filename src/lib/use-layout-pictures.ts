'use client';

import { useEffect, useReducer, useState } from 'react';

import type { LayoutPicture } from './layout-studio-pictures';
import { useLayoutStudioActions } from './use-layout-studio';

const NONE: ReadonlyMap<string, LayoutPicture | null> = new Map();

export interface LayoutPicturesFound {
  /**
   * Each id's picture, or null where the creator has none to send by that id. An id that is not in
   * it is not known yet, or could not be asked about.
   */
  found: ReadonlyMap<string, LayoutPicture | null>;
  /** For a picture that did not load: its address has run out, or it is gone since. */
  readAgain: () => void;
}

/** The pictures of these ids. */
export function useLayoutPictures(ids: readonly string[]): LayoutPicturesFound {
  const { pictures } = useLayoutStudioActions();
  const [found, setFound] = useState(NONE);
  const [lost, readAgain] = useReducer((count: number) => count + 1, 0);
  const asked = ids.join(',');
  useEffect(() => {
    if (!pictures || asked === '') return;
    let here = true;
    pictures.find(asked.split(','), lost > 0).then(
      (answer) => here && setFound(answer),
      () => {},
    );
    return () => {
      here = false;
    };
  }, [pictures, asked, lost]);
  return { found, readAgain };
}
