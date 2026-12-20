'use client';

import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { TriangleAlert } from 'lucide-react';

import { Button, StatusCallout } from '@/components/DesignSystem';
import { readLayoutStudioOpen } from '@/lib/layout-list';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';

import LayoutList from './LayoutList';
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

/**
 * The page's two faces. An address that names a layout (`?id=`) or asks for a new one (`?new=`)
 * is the studio; any other is the list of the creator's layouts, which needs none of the studio's
 * code. The address is read from the router, not from `window.location`: on a navigation inside
 * the app the page is drawn before the browser's own address has changed. The studio is handed
 * what it opens once, as it mounts: the id it puts in the address when a new layout is first
 * stored changes nothing it holds.
 */
export default function LayoutStudioEntry() {
  const open = readLayoutStudioOpen(useSearchParams());
  if (!open) return <LayoutList />;
  return (
    <LayoutStudioLoadBoundary fallback={<LoadFailed />}>
      <LayoutStudioClient open={open} />
    </LayoutStudioLoadBoundary>
  );
}
