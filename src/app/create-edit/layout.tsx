import type { Metadata } from 'next';

import '@/app/non-public-utilities.css';

import { createNoIndexMetadata } from '@/lib/seo';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';

export const metadata: Metadata = createNoIndexMetadata(VIDEO_EDIT_WORDS.pageTitle, VIDEO_EDIT_WORDS.pageDescription);

export default function CreateEditLayout({ children }: { children: React.ReactNode }) {
  return children;
}
