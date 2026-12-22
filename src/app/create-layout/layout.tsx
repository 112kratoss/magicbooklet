import type { Metadata } from 'next';

import '@/app/non-public-utilities.css';

import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { createNoIndexMetadata } from '@/lib/seo';

export const metadata: Metadata = createNoIndexMetadata(LAYOUT_STUDIO_WORDS.pageTitle, LAYOUT_STUDIO_WORDS.pageDescription);

export default function CreateLayoutLayout({ children }: { children: React.ReactNode }) {
  return children;
}
