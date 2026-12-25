'use client';

import { useReducer } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { TriangleAlert } from 'lucide-react';

import { Button, StatusCallout } from '@/components/DesignSystem';
import { layoutEntryShowsFor, type LayoutStudioInstance, layoutStudioInstanceFor, layoutStudioInstanceStored, type LayoutStudioOpen, readLayoutStudioOpen } from '@/lib/layout-list';
import { currentLayoutEntryPlace, readLayoutShownFromEntry } from '@/lib/layout-studio-entry-state';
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

/** The page's memory of its studio: the instance an address asks for, or that studio's new layout stored. */
function nextInstance(mounted: LayoutStudioInstance | null, told: { instance: LayoutStudioInstance | null } | { stored: string }): LayoutStudioInstance | null {
  if ('instance' in told) return told.instance;
  return mounted ? layoutStudioInstanceStored(mounted, told.stored) : mounted;
}

/**
 * The layout the studio of the history entry the page is on shows, where the entry's address says
 * something else. Read only while a studio is mounted, which no server render has. The page's own
 * entry under a leave question keeps its address when a layout's address is written on the
 * question's entry: "new" once a new layout is stored, the original's once a layout is kept as a
 * copy (`layoutStudioInstanceFor`). Back onto it has made it the browser's entry by the time the
 * page is drawn for it. A link is drawn first, with the browser still on the entry being left:
 * that entry's record is not the link's, and is not read as it (`layoutEntryShowsFor`). And a
 * leave chosen at the question for this entry's own address, which the router does nothing for,
 * takes the record away first (`forgetLayoutShownOnLeave`), so the entry is taken at its address.
 */
function shownOnThisEntry(mounted: LayoutStudioInstance | null, open: LayoutStudioOpen): LayoutStudioOpen | null {
  if (!mounted || typeof window === 'undefined') return null;
  return layoutEntryShowsFor(open, window.location.search, readLayoutShownFromEntry(currentLayoutEntryPlace()));
}

/**
 * The page's two faces. An address that names a layout (`?id=`) or asks for a new one (`?new=`)
 * is the studio; any other is the list of the creator's layouts, which needs none of the studio's
 * code. The address is read from the router, not from `window.location`: on a navigation inside
 * the app the page is drawn before the browser's own address has changed.
 *
 * The studio is handed what it opens once, as it mounts, and is keyed by what it shows
 * (`layoutStudioInstanceFor`): this page stays mounted while its address changes, so going through
 * history from one layout straight to another, with no list drawn between, would otherwise leave
 * the first studio open under the second's address, saving to the first. The one change of address
 * that is the studio's own, a new layout first stored and named in the address, keeps its studio:
 * the studio says so (`onStored`) before the address changes.
 */
export default function LayoutStudioEntry({ agentConnected = false }: { agentConnected?: boolean }) {
  const open = readLayoutStudioOpen(useSearchParams());
  const [mounted, tell] = useReducer(nextInstance, null);
  // The instance for this address, kept in state so the next address is judged against it. None
  // while the list is up: the studio is gone then, and what an entry is known to show is judged
  // against a studio that is on the page (`shownOnThisEntry`), never one remembered from before.
  const instance = open ? layoutStudioInstanceFor(mounted, open, shownOnThisEntry(mounted, open)) : null;
  if (instance !== mounted) tell({ instance });
  // Read once by the studio, as it is made: `tell` is the same function for the page's life.
  const stored = (id: string) => tell({ stored: id });
  if (!open || !instance) return <LayoutList />;
  return (
    <LayoutStudioLoadBoundary fallback={<LoadFailed />}>
      <LayoutStudioClient key={instance.key} open={open} agentConnected={agentConnected} onStored={stored} />
    </LayoutStudioLoadBoundary>
  );
}
