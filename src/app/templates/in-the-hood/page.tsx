import type { Metadata } from 'next';

import { OptionalAuth } from '@/components/RouteAuthBoundary';
import InTheHoodClient from '@/components/templates/InTheHoodClient';
import { createMetadata } from '@/lib/seo';
import { loadShownStudioTemplates } from '@/lib/studio-template-switches';
import {
  IN_THE_HOOD_NAME,
  IN_THE_HOOD_TAGLINE,
} from '../../../../ugc-mobile/lib/in-the-hood-policy/in-the-hood-policy';

// Kept ready-made for everyone; the console's switch has it drawn again (`invalidateStudioTemplatePages`).
export const revalidate = 3600;

const isOff = async () => !(await loadShownStudioTemplates()).includes('in-the-hood');

export async function generateMetadata(): Promise<Metadata> {
  return createMetadata({
    title: IN_THE_HOOD_NAME,
    description: IN_THE_HOOD_TAGLINE,
    path: '/templates/in-the-hood',
    keywords: ['in the hood AI video', 'AI character video', 'character in the hood generator'],
    noIndex: await isOff(),
  });
}

export default async function InTheHoodPage() {
  return (
    <OptionalAuth>
      <InTheHoodClient off={await isOff()} />
    </OptionalAuth>
  );
}
