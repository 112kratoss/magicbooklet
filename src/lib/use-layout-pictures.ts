'use client';

import { useEffect, useState } from 'react';

import type { LayoutPicture } from './layout-studio-pictures';
import { useLayoutStudioActions } from './use-layout-studio';

const NONE: ReadonlyMap<string, LayoutPicture | null> = new Map();

/**
 * The pictures of these ids: each one's, or null where the creator has none to send by that id. An
 * id that is not in the answer is not known yet, or could not be asked about.
 */
export function useLayoutPictures(ids: readonly string[]): ReadonlyMap<string, LayoutPicture | null> {
  const { pictures } = useLayoutStudioActions();
  const [found, setFound] = useState(NONE);
  const asked = ids.join(',');
  useEffect(() => {
    if (!pictures || asked === '') return;
    let here = true;
    pictures.find(asked.split(',')).then(
      (answer) => here && setFound(answer),
      () => {},
    );
    return () => {
      here = false;
    };
  }, [pictures, asked]);
  return found;
}
