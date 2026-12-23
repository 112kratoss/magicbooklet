import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

import type { ProjectShotsProps } from '@/app/showcase/[id]/ProjectShots';
import type { PostResourceBundlePanelProps } from '@/app/showcase/[id]/PostResourceBundlePanel';
import NsfwPostReveal from '@/components/NsfwPostReveal';

/**
 * A mature project once it is revealed (owner, 2026-12-23): its shots offer the recipe and a Remix,
 * and show their prompts, as they do on any other project's page. Each part has a suite of its own:
 * here they say what they were given, and take the recipe.
 */

const taken = { viewerCanAccess: true, viewerIsOwner: false, resources: { items: [{ id: 'prompt-1' }], allowRemix: true } };
vi.mock('@/app/showcase/ShowcaseMediaCarousel', () => ({ default: () => null }));
vi.mock('next/dynamic', () => ({
  default: () => function Shots({ recipeItems, canRemix, recipeRemix, onRecipeTaken }: ProjectShotsProps) {
    return (
      <button type="button" data-testid="shots" onClick={() => onRecipeTaken(taken as never)}>
        {JSON.stringify({ prompts: recipeItems?.length ?? null, canRemix, offer: recipeRemix?.access ?? null })}
      </button>
    );
  },
}));
vi.mock('@/app/showcase/[id]/PostResourceBundlePanel', () => ({
  default: function Panel({ viewerCanAccess, remixIncluded, onAccessChange }: PostResourceBundlePanelProps) {
    const [startedWith] = useState(viewerCanAccess);
    return (
      <button type="button" data-testid="panel" onClick={() => onAccessChange?.(taken as never)}>
        {JSON.stringify({ startedWith, remixIncluded, tellsThePage: Boolean(onAccessChange) })}
      </button>
    );
  },
}));

const creation = { generationId: 'gen-2', model: 'kling-4.0', modelLabel: 'Kling 4.0' };
const DETAIL = {
  id: 'post-1',
  title: 'KING OF ANIME',
  body: '',
  mediaItems: [],
  generationSetup: [],
  generationId: null,
  canRemix: false,
  remixCapability: 'unlock_required',
  remixTarget: 'video',
  projectShots: [{ id: 'row-1', creationDeleted: true }, { id: 'row-2', creation }],
  resourceBundle: {
    title: 'KING OF ANIME', accessMode: 'free', priceUsdCents: 0, allowRemix: true, viewerCanAccess: false, viewerIsOwner: false,
    priceQuote: { formatted: 'Free', note: null }, resources: null,
  },
};
const shots = () => JSON.parse(screen.getByTestId('shots').textContent!);
const panel = () => JSON.parse(screen.getByTestId('panel').textContent!);
async function reveal(detail: Record<string, unknown> = DETAIL) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => new Response(JSON.stringify(
    String(input) === '/api/content-preferences' ? { showMature: true } : { success: true, detail },
  ))));
  await act(async () => { render(<NsfwPostReveal postId="post-1" />); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Reveal post' })); });
}

beforeEach(() => vi.unstubAllGlobals());

// Max review of PR 1165, finding 24: the offer was asked for the post's own creation, which a
// project has none of, and a recipe taken under the shots never reached them.
it('offers its shots the free recipe, and shows them their prompts once it is taken below them', async () => {
  await reveal();
  expect(shots()).toEqual({ prompts: null, canRemix: false, offer: 'free' });
  expect(panel()).toEqual({ startedWith: false, remixIncluded: true, tellsThePage: true });
  fireEvent.click(screen.getByTestId('panel'));
  expect(shots()).toEqual({ prompts: 1, canRemix: true, offer: null });
  // The panel goes on as it was: it drew its own unlock.
  expect(panel()).toMatchObject({ startedWith: false });
});

it('starts the recipe under them again when a shot takes it', async () => {
  await reveal();
  fireEvent.click(screen.getByTestId('shots'));
  expect(shots()).toEqual({ prompts: 1, canRemix: true, offer: null });
  expect(panel()).toMatchObject({ startedWith: true });
});

it('leaves the recipe of any other mature post to its own panel', async () => {
  await reveal({ ...DETAIL, projectShots: undefined, generationId: 'gen-2' });
  expect(screen.queryByTestId('shots')).toBeNull();
  expect(panel()).toMatchObject({ remixIncluded: true, tellsThePage: false });
});
