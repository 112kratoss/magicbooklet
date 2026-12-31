'use client';

import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { TriangleAlert } from 'lucide-react';

import { Button, StatusCallout } from '@/components/DesignSystem';
import { PageCodeBoundary } from '@/components/PageCodeBoundary';
import { readVideoEditAddress, readVideoEditClipsAsked } from '@/lib/video-edit-address';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';

import EditList from './EditList';
import EditPlaceholder from './EditPlaceholder';

// The one way into the editor's code: the player, the row and every panel ride in a chunk of their
// own that only this page fetches, and only once an edit is opened (video-edit-lazy-boundary.test.ts).
const EditEditor = dynamic(() => import('./EditEditor'), { ssr: false, loading: () => <EditPlaceholder /> });

function LoadFailed() {
  const words = VIDEO_EDIT_WORDS.loadFailed;
  return (
    <div className="flex h-screen items-center justify-center bg-[var(--ui-bg-page)] p-6">
      <StatusCallout
        tone="danger"
        icon={TriangleAlert}
        title={words.title}
        body={words.body}
        // A reload, not a retry in place: after a deploy the old chunk names are gone.
        action={<Button variant="primary" onClick={() => window.location.reload()}>{words.retry}</Button>}
        className="max-w-xl"
      />
    </div>
  );
}

/** The list of the creator's edits, or the edit its address names. Each edit is an editor of its own. */
export default function EditEntry() {
  const params = useSearchParams();
  const open = readVideoEditAddress(params);
  if ('id' in open) {
    return (
      <PageCodeBoundary what="The video editor" fallback={<LoadFailed />}>
        <EditEditor key={open.id} id={open.id} />
      </PageCodeBoundary>
    );
  }
  // One list for each link: what one asked for, and what it said of it, is not another's.
  return <EditList key={params.get('clips') ?? ''} asked={readVideoEditClipsAsked(params)} />;
}
