import type { Metadata } from 'next';

import { OptionalAuth } from '@/components/RouteAuthBoundary';
import InTheHoodClient from '@/components/templates/InTheHoodClient';
import { createMetadata } from '@/lib/seo';
import {
  IN_THE_HOOD_NAME,
  IN_THE_HOOD_TAGLINE,
} from '../../../../ugc-mobile/lib/in-the-hood-policy/in-the-hood-policy';

export const metadata: Metadata = createMetadata({
  title: IN_THE_HOOD_NAME,
  description: IN_THE_HOOD_TAGLINE,
  path: '/templates/in-the-hood',
  keywords: ['in the hood AI video', 'AI character video', 'character in the hood generator'],
});

export default function InTheHoodPage() {
  return (
    <OptionalAuth>
      <InTheHoodClient />
    </OptionalAuth>
  );
}
