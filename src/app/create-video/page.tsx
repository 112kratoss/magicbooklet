import type { StartPostsSource } from '@/components/CreatorStartPosts';
import { RequestHintedOptionalAuth, RequireAuth } from '@/components/RouteAuthBoundary';
import type { CreatorOpening } from '@/lib/creator-opening';
import {
  loadCreatorOpening,
  loadCreatorStartPostsForRequest,
  loadVisitorWelcomeCredits,
  readCreatorReturn,
  startPostsWithin,
} from '@/lib/creator-page-server';
import { loadTemplatesLive } from '@/lib/live-media-templates';

import CreateVideoClient, { type CreateVideoPrefill } from './CreateVideoClient';

type CreateVideoPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function getFirstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function CreateVideoPage({
  searchParams,
}: CreateVideoPageProps) {
  const resolvedSearchParams = searchParams ? await searchParams : {};
  const prefill: CreateVideoPrefill = {
    remixId: getFirstValue(resolvedSearchParams.remix),
    remixPostId: getFirstValue(resolvedSearchParams.remixPost),
    prompt: getFirstValue(resolvedSearchParams.prompt),
    model: getFirstValue(resolvedSearchParams.model),
    aspectRatio: getFirstValue(resolvedSearchParams.aspectRatio),
    duration: getFirstValue(resolvedSearchParams.duration),
    // Layout Studio's hand-off: a clip exported there, and the layout it is of.
    layoutExportId: getFirstValue(resolvedSearchParams.layout),
    layoutId: getFirstValue(resolvedSearchParams.layoutOf),
  };
  const returnParams = new URLSearchParams();
  if (prefill.remixId) returnParams.set('remix', prefill.remixId);
  if (prefill.remixPostId) returnParams.set('remixPost', prefill.remixPostId);
  if (prefill.prompt) returnParams.set('prompt', prefill.prompt);
  if (prefill.model) returnParams.set('model', prefill.model);
  if (prefill.aspectRatio) returnParams.set('aspectRatio', prefill.aspectRatio);
  if (prefill.duration) returnParams.set('duration', prefill.duration);
  if (prefill.layoutExportId) returnParams.set('layout', prefill.layoutExportId);
  if (prefill.layoutId) returnParams.set('layoutOf', prefill.layoutId);
  const returnTo = returnParams.size > 0
    ? `/create-video?${returnParams.toString()}`
    : '/create-video';
  const { welcome, handoverNonce } = readCreatorReturn(resolvedSearchParams);
  // The shelf's posts, for the empty canvas (owner, 2026-10-28), read beside the rest and waited
  // for only briefly (`startPostsWithin`). A remix opens on its own post instead.
  const startPostsRead = prefill.remixId ? null : loadCreatorStartPostsForRequest('video');
  // Whether /templates lists anything, from the creators' shared cache: the ways into it are drawn
  // only then, so a reader is never sent to an empty catalog.
  const templatesLiveRead = loadTemplatesLive();
  const client = (
    visitorWelcomeCredits: number | null,
    opening: CreatorOpening | null,
    templatesLive: boolean,
    startPosts: StartPostsSource,
  ) => (
    <CreateVideoClient
      // A Remix from this page lands on the same route, which keeps the client: a
      // new remix starts a new one, so it loads as a remix opened anywhere else does.
      key={`${prefill.remixId ?? ''}|${prefill.remixPostId ?? ''}|${prefill.layoutExportId ?? ''}`}
      prefill={prefill}
      welcome={welcome}
      handoverNonce={handoverNonce}
      visitorWelcomeCredits={visitorWelcomeCredits}
      opening={opening}
      startPosts={startPosts}
      templatesLive={templatesLive}
    />
  );

  // Remixing someone's post takes an account (the remix source answers no one
  // else), so a signed-out remix signs in first and comes back to it. Everything
  // else works signed out up to Generate, which asks for an account. A remix
  // opens on its own run, which the page reads once it is in.
  if (prefill.remixId) return <RequireAuth returnTo={returnTo}>{client(null, null, await templatesLiveRead, null)}</RequireAuth>;
  // A layout clip is read from its owner's account, so the hand-off signs in first and comes back
  // to it, as a remix does. It opens on the model and the shape the studio named, not on a draft.
  if (prefill.layoutExportId && prefill.layoutId) {
    return <RequireAuth returnTo={returnTo}>{client(null, await loadCreatorOpening('video', prefill), await templatesLiveRead, null)}</RequireAuth>;
  }
  const [visitorWelcomeCredits, opening, templatesLive] = await Promise.all([
    loadVisitorWelcomeCredits(),
    loadCreatorOpening('video', prefill),
    templatesLiveRead,
  ]);
  // In by then, the posts are drawn in the page's first part; else they follow it.
  const startPosts = startPostsRead && ((await startPostsWithin(startPostsRead)) ?? startPostsRead);
  return <RequestHintedOptionalAuth>{client(visitorWelcomeCredits, opening, templatesLive, startPosts)}</RequestHintedOptionalAuth>;
}
