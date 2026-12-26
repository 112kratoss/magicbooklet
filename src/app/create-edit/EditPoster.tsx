'use client';

import { useState, type ReactNode } from 'react';

import { OptimizedPreviewImage } from '@/components/OptimizedPreviewImage';

/** A creation's picture in a tile, or what stands for it where there is none or none loads. */
export function EditPoster({ src, sizes, children }: { src: string | null | undefined; sizes: string; children: ReactNode }) {
  const [lost, setLost] = useState<string | null>(null);
  if (!src || lost === src) return children;
  return <OptimizedPreviewImage previewSrc={src} fallbackSrc={src} fallbackToUnoptimized alt="" sizes={sizes} className="object-cover" onError={() => setLost(src)} />;
}
