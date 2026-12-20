'use client';

import dynamic from 'next/dynamic';
import { TriangleAlert } from 'lucide-react';

import { Button, StatusCallout } from '@/components/DesignSystem';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';

import { LayoutStudioLoadBoundary } from './LayoutStudioLoadBoundary';
import LayoutStudioPlaceholder from './LayoutStudioPlaceholder';

// The one way into the studio's code. Everything the studio is (its panels, the layout engine, the
// 3D viewport and three.js) is behind this import, so it rides in a chunk of its own that only this
// route fetches, after the page has drawn; no other page's first load holds any of it.
// `ssr: false` is allowed only in a Client Component, which is why this small file exists between
// the server page and the studio (Next's lazy-loading guide). layout-studio-lazy-boundary.test.ts
// holds the boundary.
const LayoutStudioClient = dynamic(() => import('./LayoutStudioClient'), {
  ssr: false,
  loading: () => <LayoutStudioPlaceholder />,
});

function LoadFailed() {
  return (
    <div className="flex h-screen items-center justify-center bg-[var(--ui-bg-page)] p-6">
      <StatusCallout
        tone="danger"
        icon={TriangleAlert}
        title={LAYOUT_STUDIO_WORDS.loadFailed.title}
        body={LAYOUT_STUDIO_WORDS.loadFailed.body}
        action={
          // A reload, not a retry in place: after a deploy the old chunk names are gone.
          <Button variant="primary" onClick={() => window.location.reload()}>
            {LAYOUT_STUDIO_WORDS.loadFailed.retry}
          </Button>
        }
        className="max-w-xl"
      />
    </div>
  );
}

export default function LayoutStudioEntry() {
  return (
    <LayoutStudioLoadBoundary fallback={<LoadFailed />}>
      <LayoutStudioClient />
    </LayoutStudioLoadBoundary>
  );
}
