'use client';

import type { CSSProperties } from 'react';
import { Image as ImageIcon } from 'lucide-react';

import { OptimizedPreviewImage } from '@/components/OptimizedPreviewImage';
import type { LayoutPicture as Picture } from '@/lib/layout-studio-pictures';

/** One of the creator's pictures in a box, or the box with a sign in it while there is none to show. */
export default function LayoutPicture({ picture, alt, sizes, style }: { picture: Picture | null | undefined; alt: string; sizes: string; style: CSSProperties }) {
  return (
    <span style={style} data-layout-studio-picture={picture?.id ?? ''}>
      <ImageIcon className="h-5 w-5" aria-hidden />
      {picture ? <OptimizedPreviewImage previewSrc={picture.src} alt={alt} sizes={sizes} className="object-contain" /> : null}
    </span>
  );
}
