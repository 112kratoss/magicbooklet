import { describe, expect, it, vi } from 'vitest';

import mobileApiContract from '../../contracts/mobile-api-v1.json';
import mobileApiOperationsV1 from '../../contracts/mobile-api-operations-v1.json';
import {
  ApiError,
  POST_RESOURCE_FILE_URL_BATCH_LIMIT,
  createApiClient,
  type MagicbookletApiClient,
  type SaveShowcasePostOptions,
} from '../lib/api-client';
import { isCreationLibraryMember } from '../lib/creation-library';
import type { ShowcaseMediaItem } from '../lib/types';
import { creationItemLabel } from '../lib/multi-creation-post-policy/multi-creation-post-policy';
import { creationInView, holdsCreations } from '../lib/post-creations';
import { projectOfMedia, type ProjectEditBody } from '../lib/post-project-policy/post-project-policy';
import { buildPostTogetherFormData } from '../lib/post-together-composer';
import { shareCreationByLink } from '../lib/creation-share-link';
import { POST_VISIBILITY_CHOICES, POST_VISIBILITY_WORDS, readPostVisibilityChoice } from '../lib/post-publish-policy/post-visibility';
import {
  SEARCH_FILTER_PARAMS,
  SEARCH_PROBE_PARAM,
  SEARCH_RELATED_PARAM,
  searchCorrectionNotice,
  type SearchFilters,
} from '../lib/public-search-policy/public-search-policy';
import {
  CREATION_RECIPE_REQUIRED,
  CREATION_RECIPE_REQUIRED_CODE,
  recipeCopyableInputs,
  remixRecipeRefusal,
} from '../lib/creation-recipe/creation-recipe';
import { isRecipeTitleTooShortRefusal } from '../lib/post-new-view-model';
import { readUsernameRejection } from '../lib/edit-profile-form';
import { createFeedAttentionTracker, feedAttentionEventDetails } from '../lib/feed-attention-view-model';
import { buildHomeFeedCards } from '../lib/home-feed-view-model';
import { formatGenerationSetupLine } from '../lib/generation-setup/generation-setup';
import { buildImmersiveGenerationItems, buildImmersiveOwnerPostItems, buildImmersiveShowcaseItems } from '../lib/immersive-preview-view-model';
import { buildPostDetailsMeta, shouldReadPostGenerationSetup } from '../lib/post-details-view-model';
import {
  profileArchivedGenerationsQueryOptions,
  profileFailedGenerationsQueryOptions,
  selectFailedCreations,
} from '../lib/profile-media-query';
import { applyProfileStatsDelta } from '../lib/profile-stats';
import { getOwnerCreationScopeCounts, getProfileScopeTotal, ownerPostToProfileMediaCard } from '../lib/profile-view-model';
import { postViewCountLabels, viewCountLabels, VIEW_COUNT_TOTAL_LABEL } from '../lib/view-count/view-count';
import { buildShowcaseFeedEventRequest } from '../lib/showcase-feed-events';
import { getShowcaseRemixAccess } from '../lib/showcase-remix-access';
import type {
  CreatePostResponse,
  InsufficientCreditsResponse,
  ShowcaseFeedEventRequest,
  ShowcaseFeedEventType,
  UndoFeedFeedbackRequest,
} from '../lib/types';
import { getShowcaseViewerImageUrl } from '../lib/showcase-media';
import { generationStartRefusalCode, isAmbiguousGenerationStartFailure } from '../lib/generation-attempts';
import type { CatalogGenerationRequest } from '../lib/generation-model-catalog';
import { remixSourcePostField } from '../lib/remix-source-link';
import { describeRestoreOutcome, restoreLandedPurchase } from '../lib/pricing-view-model';
import { capturePendingReferral, readReferralProgram } from '../lib/referral-attribution';
import { animeStudioStartBody, readAnimeStudioRunView } from '../lib/anime-studio-policy/anime-studio-policy';

// referral-attribution keeps its invite in the keychain; only its reader runs here.
vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => undefined),
  deleteItemAsync: vi.fn(async () => undefined),
}));

type ContractEndpointKey = keyof typeof mobileApiContract.endpoints;
type ContractEndpoint = {
  method: string;
  path: string;
  auth: string;
  cacheControl: string;
  status?: number;
  request?: unknown;
  query?: Record<string, string>;
  response: unknown;
};
const contract = mobileApiContract as { endpoints: Record<ContractEndpointKey, ContractEndpoint> };

it('exposes the shared invalid diagnostics timestamp as a typed API error', async () => {
  const operation = mobileApiOperationsV1.operations.reportMediaDiagnostics;
  const fixture = operation.invalidTimestamp;
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    expect(new Headers(init?.headers).get('Authorization')).toBeNull();
    expect(JSON.parse(String(init?.body))).toEqual(fixture.request);
    return new Response(JSON.stringify(fixture.response), {
      status: fixture.status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': fixture.cacheControl },
    });
  });
  const api = createApiClient({
    baseUrl: 'https://magicbooklet.test',
    getAccessToken: async () => 'token-1',
    fetcher: fetcher as unknown as typeof fetch,
  });
  await expect(api.reportMediaDiagnostics(fixture.request as Parameters<MagicbookletApiClient['reportMediaDiagnostics']>[0]))
    .rejects.toMatchObject({ status: fixture.status, message: fixture.response.error });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each(['windowReport', 'reportWithoutWindow', 'failureReport'] as const)(
  'sends the shared playback metrics %s unchanged, with no session token',
  async (fixtureName) => {
    const operation = mobileApiOperationsV1.operations.reportPlaybackMetrics;
    const fixture = operation[fixtureName];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://magicbooklet.test' + operation.path);
      expect(init?.method).toBe(operation.method);
      expect(new Headers(init?.headers).get('Authorization')).toBeNull();
      expect(JSON.parse(String(init?.body))).toEqual(fixture.request);
      return new Response(null, { status: fixture.status });
    });
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token-1',
      fetcher: fetcher as unknown as typeof fetch,
    });

    await api.reportPlaybackMetrics(fixture.request as Parameters<MagicbookletApiClient['reportPlaybackMetrics']>[0]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  },
);

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
    },
  });
}

function matchesPathTemplate(template: string, actualPath: string) {
  const templateParts = template.split('/').filter(Boolean);
  const actualParts = actualPath.split('/').filter(Boolean);
  return templateParts.length === actualParts.length
    && templateParts.every((part, index) => part.startsWith(':') || part === actualParts[index]);
}

function clientForEndpoint(endpointKey: ContractEndpointKey) {
  const endpoint = contract.endpoints[endpointKey];
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const actualMethod = (init?.method ?? 'GET').toUpperCase();
    expect(actualMethod).toBe(endpoint.method);
    expect(matchesPathTemplate(endpoint.path, url.pathname)).toBe(true);
    for (const [key, value] of Object.entries(endpoint.query ?? {})) {
      expect(url.searchParams.get(key)).toBe(value);
    }
    if (endpoint.request) {
      expect(JSON.parse(String(init?.body))).toEqual(endpoint.request);
    }
    return jsonResponse(endpoint.response, endpoint.status ?? 200);
  });

  return createApiClient({
    baseUrl: 'https://magicbooklet.test',
    getAccessToken: async () => 'token-1',
    fetcher: fetcher as unknown as typeof fetch,
  });
}

function withAbsoluteMediaRoutes(value: unknown, base: string): unknown {
  if (typeof value === 'string') return value.startsWith('/api/media?') ? `${base}${value}` : value;
  if (Array.isArray(value)) return value.map((item) => withAbsoluteMediaRoutes(item, base));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, withAbsoluteMediaRoutes(v, base)]));
  }
  return value;
}

// Owner, 2026-12-02: "Share link" on a creation with no post. The web's half
// sends and reads the same (`src/lib/creation-share-link-client.ts`).
it('shares a creation by link with the request and the answer the contract documents', async () => {
  const documented = mobileApiContract.endpoints.publishGeneration.sharedByLink;
  const publishGeneration = vi.fn(async () => documented.response as unknown as CreatePostResponse);

  const made = await shareCreationByLink({
    api: { publishGeneration },
    generationId: documented.request.generationId,
    titleSource: { title: documented.request.title, prompt: null, model: null, category: null, creationMode: null },
  });

  expect(publishGeneration).toHaveBeenCalledWith(documented.request);
  expect(made).toEqual({ postId: documented.response.postId, showcasePath: documented.response.showcasePath });
  // The answer is one the app's own client reads: a link is handed out for `unlisted` alone.
  expect(documented.response.visibility).toBe('unlisted');
});

// Review finding 15 (PR 1020): the answers a post shared by link gets, as the app reads them.
it('reads a post shared by link as the contract pins it: no comments, no new save, no views, Remix on', async () => {
  const { item } = await clientForEndpoint('getShowcasePost').getShowcasePost('post-1');
  const shared = mobileApiContract.endpoints.getShowcasePost.responseVariants.sharedByLink.item;
  const [reelItem] = buildImmersiveShowcaseItems('showcase-feed', [{ ...item, ...shared } as typeof item]);

  expect(reelItem.canComment).toBe(false);
  expect(reelItem.canSave).toBe(false);
  expect(reelItem.availableActions).not.toContain('save');
  expect(reelItem.availableActions).not.toContain('comment');
  expect(reelItem.viewLabels).toBeNull();
  expect(shared).toMatchObject({ canRemix: true, remixCapability: 'public' });
});

it('names the visibility a create, an update and the owner reads answer for a post shared by link', () => {
  const { createPost, updatePost, listOwnerPosts, getOwnerPost } = mobileApiContract.endpoints;
  for (const answer of [createPost.sharedByLink.response, updatePost.sharedByLink.response]) {
    expect(readPostVisibilityChoice(answer.visibility)).toBe('unlisted');
    expect(answer.showcasePath).toBe(`/showcase/${answer.postId}`);
  }
  expect(listOwnerPosts.visibilityValues).toEqual([...POST_VISIBILITY_CHOICES]);
  expect(getOwnerPost.visibilityValues).toEqual([...POST_VISIBILITY_CHOICES]);
  // Each has words of its own, and the stored one is never among them.
  const names = POST_VISIBILITY_CHOICES.map((choice) => POST_VISIBILITY_WORDS[choice].shortLabel);
  expect(names).toEqual(['Public', 'Link only', 'Private']);
  const post = listOwnerPosts.response.posts[0] as unknown as Parameters<typeof ownerPostToProfileMediaCard>[0];
  expect(ownerPostToProfileMediaCard({ ...post, visibility: 'unlisted' }).visibilityLabel).toBe('Link only');
});

// #677's review: the composers learn what a creation's save put into its
// recipe beside what they sent, and offer only the saved inputs its copy takes.
it('hands the composer what a creation’s save added to its recipe, and the inputs the copy takes', async () => {
  const published = await clientForEndpoint('publishGeneration').publishGeneration({ generationId: 'generation-1', visibility: 'public' });
  expect(published.recipeItemsAdded).toEqual(mobileApiContract.endpoints.publishGeneration.response.recipeItemsAdded);
  expect(published.referencesNotCopied).toBe(0);

  const updated = await clientForEndpoint('updatePost').updatePost('post-1', { title: 'Updated post' });
  expect(updated.recipeItemsAdded).toEqual(mobileApiContract.endpoints.updatePost.response.recipeItemsAdded);
  expect(updated.referencesNotCopied).toBe(0);

  const { generations } = await clientForEndpoint('listGenerations').listGenerations(false);
  const offered = recipeCopyableInputs(generations.find((generation) => generation.id === 'generation-1')?.input_media);
  expect(offered.map((input) => [input.id, input.mediaKind])).toEqual([['input-1', 'image']]);
});

// Owner, 2026-11-03: a title shorter than a recipe needs is refused in plain
// words on all three routes, and the composer answers with "Post without
// recipe", which it finds by the refusal's code.
it('hands the composer the code it offers Post without recipe on, from every route that saves a post', async () => {
  const calls = {
    createPost: (api: MagicbookletApiClient) => api.createPost(new FormData()),
    publishGeneration: (api: MagicbookletApiClient) => api.publishGeneration({ generationId: 'generation-1', visibility: 'public' }),
    updatePost: (api: MagicbookletApiClient) => api.updatePost('post-1', { title: 'Cat' }),
  } as const;
  for (const [key, call] of Object.entries(calls) as Array<[keyof typeof calls, (api: MagicbookletApiClient) => Promise<unknown>]>) {
    const refusal = mobileApiContract.endpoints[key].errors.recipeTitleTooShort;
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token-1',
      fetcher: vi.fn(async () => jsonResponse(refusal.response, refusal.status)) as unknown as typeof fetch,
    });
    const error = await call(api).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 400, message: refusal.response.error, code: 'RECIPE_TITLE_TOO_SHORT' });
    expect(isRecipeTitleTooShortRefusal(error)).toBe(true);
  }
});

// Owner, 2026-11-05: a version of a paid recipe can't be taken free, and the app reads the
// refusal by its code. (A start a buyer can no longer make from a post they can't remix,
// `remixSourceNoLongerRemixable`, is read with the start's other refusals below.)
it('hands the app the refusal of a free claim on a version of a paid recipe', async () => {
  const refusal = mobileApiContract.endpoints.unlockFreeBundle.errors.paidVersionNotFree;
  const api = createApiClient({
    baseUrl: 'https://magicbooklet.test',
    getAccessToken: async () => 'token-1',
    fetcher: vi.fn(async () => jsonResponse(refusal.response, refusal.status)) as unknown as typeof fetch,
  });
  const error = await api.unlockFreeBundle('post-1').catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({ status: refusal.status, message: refusal.response.error, code: refusal.response.code });
});

// Owner, 2026-11-05: a remix of a paid recipe goes public only with a paid
// recipe, and a remix of a free one only with a free one or none. Both saves
// refuse in the shared module's words, under codes the composers can read.
it('hands the composer the remix terms refusals, in the shared words', async () => {
  const calls = {
    publishGeneration: (api: MagicbookletApiClient) => api.publishGeneration({ generationId: 'generation-1', visibility: 'public' }),
    updatePost: (api: MagicbookletApiClient) => api.updatePost('post-1', { visibility: 'public' }),
  } as const;
  const shared = {
    remixRecipeMustBePaid: remixRecipeRefusal('paid', 'free'),
    remixRecipeStaysFree: remixRecipeRefusal('free', 'paid'),
  } as const;
  for (const [key, call] of Object.entries(calls) as Array<[keyof typeof calls, (api: MagicbookletApiClient) => Promise<unknown>]>) {
    for (const name of ['remixRecipeMustBePaid', 'remixRecipeStaysFree'] as const) {
      const refusal = mobileApiContract.endpoints[key].errors[name];
      expect(refusal.response).toMatchObject({ ...shared[name], field: 'resourceBundle' });
      const api = createApiClient({
        baseUrl: 'https://magicbooklet.test',
        getAccessToken: async () => 'token-1',
        fetcher: vi.fn(async () => jsonResponse(refusal.response, refusal.status)) as unknown as typeof fetch,
      });
      const error = await call(api).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ status: 400, message: refusal.response.error, code: refusal.response.code });
    }
  }
});

// Remix plan, phase 2 (owner, 2026-11-05): a creation's post always carries its recipe. The
// composer offers no "No recipe" for one, and the server refuses it under a code the app reads,
// in the shared module's words.
it('hands the composer the refusal of a creation’s post with no recipe, in the shared words', async () => {
  const refusal = mobileApiContract.endpoints.publishGeneration.errors.creationRecipeRequired;
  expect(refusal.response).toEqual({ error: CREATION_RECIPE_REQUIRED, code: CREATION_RECIPE_REQUIRED_CODE, field: 'resourceBundle' });
  const api = createApiClient({
    baseUrl: 'https://magicbooklet.test',
    getAccessToken: async () => 'token-1',
    fetcher: vi.fn(async () => jsonResponse(refusal.response, refusal.status)) as unknown as typeof fetch,
  });
  const error = await api.publishGeneration({ generationId: 'generation-1', visibility: 'public' }).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({ status: 400, message: CREATION_RECIPE_REQUIRED, code: CREATION_RECIPE_REQUIRED_CODE });
});

it('reads the owner post’s "Allow remixes" and remix terms as the fixture documents them', async () => {
  const { post } = await clientForEndpoint('getOwnerPost').getOwnerPost('post-1');
  expect(post).toMatchObject({ remixesAllowed: true, remixRecipeMode: null });
});

it('preserves private generation playback without replacing the original download URL', async () => {
  const payload = await clientForEndpoint('listGenerations').listGenerations(false);
  const video = payload.generations.find(generation => generation.id === 'private-video-1');
  // A relative authenticated-route URL is absolutized against the API root.
  expect(video?.media?.renditionUrl).toBe('https://magicbooklet.test/api/media?bucket=generated_videos&path=owner-1%2Fplayback%2Fprivate-video-1%2Fabc123.mp4');
  expect(video?.media?.url).toBe(video?.output_url);
  expect(video?.output_url).toBe('https://storage.example.test/private-video-original.mp4');
});

it('opens an owner image on its display rendition and keeps the original for downloads', async () => {
  // The whole path, contract payload to viewer source: the adapter that dropped
  // `displayUrl` passed while the helper was only ever handed a hand-built item.
  const payload = await clientForEndpoint('listGenerations').listGenerations(false);
  const image = payload.generations.find(generation => generation.id === 'generation-1');
  const [item] = buildImmersiveGenerationItems('profile-creations', image ? [image] : [], { creatorLabel: '@owner' });
  expect(getShowcaseViewerImageUrl(item.mediaItems[0])).toBe('https://cdn.example.test/generation-1-display.webp');
  expect(item.mediaItems[0].url).toBe('https://cdn.example.test/generation-1.png');
});

it('shows the caption a post read by id carries as its story when it has no body', async () => {
  // Contract payload to details page: the by-id read is where the web
  // composer's description reaches the app at all.
  const { item } = await clientForEndpoint('getShowcasePost').getShowcasePost('post-1');
  expect(item.description).toBe('A clean launch visual.');

  const [withBody] = buildImmersiveShowcaseItems('showcase-feed', [item]);
  expect(withBody.details?.body).toBe('Reusable launch notes.');
  const [withoutBody] = buildImmersiveShowcaseItems('showcase-feed', [{ ...item, body: '' }]);
  expect(withoutBody.details?.body).toBe('A clean launch visual.');
});

// Owner, 2026-11-03: a creation's settings are a standard detail of its post. The
// read by id carries them; Details draws them under Made with in the web's words.
it("draws the settings a post read by id carries under its Made with, and none for a template result", async () => {
  const { item } = await clientForEndpoint('getShowcasePost').getShowcasePost('post-1');
  // Grounding is named only where it was on, which no image model offers any more.
  expect(item.generationSetup).toEqual([
    { label: 'Aspect ratio', value: '16:9' },
    { label: 'Resolution', value: '1K' },
    { label: 'Output format', value: 'JPG' },
  ]);

  const [reelItem] = buildImmersiveShowcaseItems('showcase-feed', [item]);
  expect(reelItem.details?.generationSetup).toEqual(item.generationSetup);
  expect(formatGenerationSetupLine(reelItem.details?.generationSetup ?? [])).toBe('16:9 · 1K · JPG');
  // It brought them, so Details reads nothing more.
  expect(shouldReadPostGenerationSetup(reelItem)).toBe(false);

  const template = mobileApiContract.endpoints.getShowcasePost.responseVariants.templateResult.item;
  const [templateItem] = buildImmersiveShowcaseItems('showcase-feed', [template as typeof item]);
  expect(templateItem.details?.generationSetup).toEqual([]);
  expect(shouldReadPostGenerationSetup(templateItem)).toBe(false);
  // A card without them (kept from before, or one whose settings the server could not read) is
  // read for them.
  const [keptItem] = buildImmersiveShowcaseItems('showcase-feed', [{ ...item, generationSetup: undefined }]);
  expect(keptItem.details).not.toHaveProperty('generationSetup');
  expect(shouldReadPostGenerationSetup(keptItem)).toBe(true);
});

// #675's review: every feed card carries its post's settings from the read that hydrates it, so
// Details opened from Home, a profile or Saved reads nothing more for them.
it('draws the settings a feed card carries, from the feed and Saved alike, with nothing more read', async () => {
  const { items } = await clientForEndpoint('getShowcaseFeed').getShowcaseFeed(
    { limit: 10, ...mobileApiContract.endpoints.getShowcaseFeed.query },
    { auth: false },
  );
  const [card] = buildImmersiveShowcaseItems('showcase-feed', items);
  expect(formatGenerationSetupLine(card.details?.generationSetup ?? [])).toBe('16:9 · 1K · JPG');
  expect(shouldReadPostGenerationSetup(card)).toBe(false);

  const saved = await clientForEndpoint('getSavedMedia').getSavedMedia();
  const [savedCard] = buildImmersiveShowcaseItems('showcase-feed', saved.items);
  expect(savedCard.details?.generationSetup).toEqual(card.details?.generationSetup);
  expect(shouldReadPostGenerationSetup(savedCard)).toBe(false);
});

// Post view counts (step 3): the app draws each post's views from the `viewCount`
// its read carries, through the shared rule (`lib/view-count`), and the creator
// header's Views from `totalViews`.
it('draws the views the feed, the read by id and the owner list carry, in the reel and on a profile tile', async () => {
  const { items } = await clientForEndpoint('getShowcaseFeed').getShowcaseFeed(
    { limit: 10, ...mobileApiContract.endpoints.getShowcaseFeed.query },
    { auth: false },
  );
  expect(items[0].viewCount).toBe(128);
  expect(buildImmersiveShowcaseItems('showcase-feed', items)[0].viewLabels)
    .toEqual({ count: 128, compact: '128', visible: '128 views', spoken: '128 views' });
  // A Home card draws the same figure at its action row's far end.
  expect(buildHomeFeedCards(items)[0].viewLabels?.spoken).toBe('128 views');

  const { item } = await clientForEndpoint('getShowcasePost').getShowcasePost('post-1');
  expect(item.viewCount).toBe(128);
  expect(buildImmersiveShowcaseItems('showcase-feed', [item])[0].viewLabels?.spoken).toBe('128 views');
  // Nothing at 0, and nothing for a post that is not public.
  expect(buildImmersiveShowcaseItems('showcase-feed', [{ ...item, viewCount: 0 }])[0].viewLabels).toBeNull();
  expect(buildImmersiveShowcaseItems('showcase-feed', [{ ...item, visibility: 'unlisted' }])[0].viewLabels).toBeNull();

  const { posts } = await clientForEndpoint('listOwnerPosts').listOwnerPosts({ limit: 10, listingsOnly: true, includeSummary: true });
  expect(posts[0].viewCount).toBe(128);
  expect(ownerPostToProfileMediaCard(posts[0]).viewLabels?.compact).toBe('128');
  const [ownerItem] = buildImmersiveOwnerPostItems('profile-posts', posts, { creatorLabel: '@creator' });
  expect(ownerItem.viewLabels?.spoken).toBe('128 views');
  // A post the server keeps the count of from everyone (hidden by review,
  // flagged, tombstoned) arrives without one and draws none; nor does a
  // private or archived one.
  expect(ownerPostToProfileMediaCard({ ...posts[0], viewCount: undefined }).viewLabels).toBeNull();
  expect(ownerPostToProfileMediaCard({ ...posts[0], visibility: 'private' }).viewLabels).toBeNull();
  expect(ownerPostToProfileMediaCard({ ...posts[0], archivedAt: '2026-11-20T00:00:00.000Z' }).viewLabels).toBeNull();
});

it("draws a creator page's views: each tile's, and the header's total beside its posts", async () => {
  const page = await clientForEndpoint('getCreatorProfile').getCreatorProfile('luna');
  expect(page.stats?.totalViews).toBe(1290);
  expect(VIEW_COUNT_TOTAL_LABEL).toBe('Views');
  expect(viewCountLabels(page.stats?.totalViews)).toMatchObject({ compact: '1.3K', spoken: '1,290 views' });
  expect(page.items.map((post) => postViewCountLabels(post)?.compact ?? null)).toEqual(['1.2K', null]);
  expect(postViewCountLabels(page.items[0])?.spoken).toBe('1,234 views');
  // The reel opened on the page reads the same list.
  expect(buildImmersiveShowcaseItems('creator-profile', page.items).map((post) => post.viewLabels?.compact ?? null))
    .toEqual(['1.2K', null]);
});

it("names no model and offers no Remix for a template result's post, on its card, in the reel and in its details", async () => {
  // A template's model is its author's: the server sends Studio's
  // `template-workflow` in its place and no Remix, which the app reads as no
  // model's name and nothing to remix.
  const api = createApiClient({
    baseUrl: 'https://example.test',
    getAccessToken: async () => null,
    fetcher: vi.fn(async () => jsonResponse(mobileApiContract.endpoints.getShowcasePost.responseVariants.templateResult)),
  });
  const { item } = await api.getShowcasePost('post-template');
  expect(item.model).toBe('template-workflow');

  expect(getShowcaseRemixAccess(item)).toBeNull();
  expect(buildHomeFeedCards([item])[0]).toMatchObject({ modelLabel: null, remixAccess: null });
  const [reelItem] = buildImmersiveShowcaseItems('showcase-feed', [item]);
  expect(reelItem.availableActions).not.toContain('recreate');
  expect(buildPostDetailsMeta(reelItem).metaParts.join(' · ')).not.toMatch(/Made with|template-workflow/i);
});

it.each(['templateResult', 'editedFilm'] as const)("hands on the server's words when it refuses to remix what has no recipe (%s), from either remix route", async (kind) => {
  // The owner's own Recreate still reaches these routes; the creator shows the
  // refusal's message, and the code says it is final.
  const refusal = mobileApiContract.endpoints.remixShowcasePost.errors[kind];
  const api = createApiClient({
    baseUrl: 'https://example.test',
    getAccessToken: async () => 'test-token',
    fetcher: vi.fn(async () => jsonResponse(refusal.response, refusal.status)),
  });

  for (const call of [() => api.remixShowcasePost('post-template'), () => api.getRemixSourceBundle('generation-template')]) {
    const error = await call().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 400, message: refusal.response.error, code: refusal.response.code });
  }
});

it('plays an audio creation from the owner library as sound, never as a picture', async () => {
  // The whole path again, contract payload to reel item. The server sends an
  // audio creation with no `media` descriptor, and the app once read that as
  // an image whose file could not be drawn.
  const payload = await clientForEndpoint('listGenerations').listGenerations(false);
  const voiceover = payload.generations.find(generation => generation.id === 'voiceover-1');
  const [item] = buildImmersiveGenerationItems('studio-creations', voiceover ? [voiceover] : [], { creatorLabel: '@owner' });
  expect(item).toMatchObject({
    previewKind: 'audio',
    badge: 'Voiceover',
    mediaKind: null,
    mediaUrl: null,
    mediaItems: [],
    audio: { url: 'https://storage.example.test/generated_audio/owner-1/generated_task.mp3', kind: 'voiceover' },
  });
});

const successCases: Array<{
  key: Exclude<ContractEndpointKey, 'mobileUpdateRequired' | 'getPostResourceBundle'>;
  call: (api: MagicbookletApiClient) => Promise<unknown>;
}> = [
  { key: 'appVersion', call: (api) => api.getAppVersion() },
  { key: 'getProfile', call: (api) => api.getProfile() },
  { key: 'updateProfile', call: (api) => api.updateProfile({ displayName: 'Creator One' }) },
  {
    key: 'deleteAccount',
    call: (api) => api.deleteAccount('DELETE', {
      appleAuthorizationCode: 'fresh-one-time-apple-code',
    }),
  },
  { key: 'listGenerations', call: (api) => api.listGenerations(false) },
  { key: 'archiveGeneration', call: (api) => api.archiveGeneration('generation-1') },
  { key: 'restoreGeneration', call: (api) => api.restoreGeneration('generation-1') },
  { key: 'startImageGeneration', call: (api) => api.startImageGeneration({ model: 'nano-banana', prompt: 'A clean product shot.' }) },
  { key: 'getImageGeneration', call: (api) => api.getImageGeneration('prediction-1') },
  { key: 'startVideoGeneration', call: (api) => api.startVideoGeneration({ model: 'seedance-lite', prompt: 'A short reveal.' }) },
  { key: 'getVideoGeneration', call: (api) => api.getVideoGeneration('prediction-2') },
  {
    key: 'startMotionGeneration',
    call: (api) => api.startMotionGeneration({
      model: 'motion-basic',
      prompt: 'Animate the product rotation.',
      referenceVideoUrl: 'https://cdn.example.test/reference.mp4',
      characterImageUrl: 'https://cdn.example.test/character.png',
      duration: 5,
    }),
  },
  { key: 'getMotionGeneration', call: (api) => api.getMotionGeneration('prediction-3') },
  { key: 'enhancePrompt', call: (api) => api.enhancePrompt({ medium: 'image', selectedModel: 'nano-banana', prompt: 'Make it premium.' }) },
  { key: 'getShowcaseFeed', call: (api) => api.getShowcaseFeed({ limit: 10, ...mobileApiContract.endpoints.getShowcaseFeed.query }, { auth: false }) },
  { key: 'getSavedMedia', call: (api) => api.getSavedMedia({ limit: 10 }) },
  { key: 'getShowcasePost', call: (api) => api.getShowcasePost('post-1') },
  { key: 'resolveShowcasePost', call: (api) => api.resolveShowcasePost('generation-1') },
  { key: 'listPostRemixes', call: (api) => api.listPostRemixes('post-1', { offset: 0, limit: 24 }) },
  { key: 'listPostComments', call: (api) => api.listPostComments('post-1', { sort: 'top', limit: 20 }) },
  {
    key: 'createPostComment',
    call: (api) => api.createPostComment('post-1', { body: 'Saving this for later.', parentId: null, deliveryId: '9001' }),
  },
  { key: 'updatePostComment', call: (api) => api.updatePostComment('post-1', 'comment-1', { reaction: 'like' }) },
  { key: 'deletePostComment', call: (api) => api.deletePostComment('post-1', 'comment-1') },
  { key: 'getCreatorProfile', call: (api) => api.getCreatorProfile('luna') },
  {
    key: 'setCreatorFollowing',
    call: (api) => api.setCreatorFollowing('creator-1', true, {
      postId: '5f0c6a52-8d1e-4b7a-9c3f-1a2b3c4d5e6f',
      deliveryId: '9001',
    }),
  },
  {
    key: 'recordShowcaseFeedEvents',
    call: (api) => api.recordShowcaseFeedEvents(
      mobileApiContract.endpoints.recordShowcaseFeedEvents.request.events as Array<ShowcaseFeedEventRequest & { occurredAt: string }>,
      { accessToken: 'captured-token' },
    ),
  },
  {
    key: 'prepareShowcaseFeedReadAhead',
    call: (api) => api.prepareShowcaseFeedReadAhead({ sort: 'for-you', category: 'media', offset: 0 }),
  },
  { key: 'getShowcaseFeedNewest', call: (api) => api.getShowcaseFeedNewest({ category: 'media' }) },
  { key: 'getHomeShelf', call: (api) => api.getHomeShelf() },
  {
    key: 'undoFeedFeedback',
    call: (api) => api.undoFeedFeedback(mobileApiContract.endpoints.undoFeedFeedback.request as UndoFeedFeedbackRequest),
  },
  // The app sends the flag only through lib/saver-notice.ts; here the client alone.
  { key: 'saveShowcasePost', call: (api) => api.saveShowcasePost('post-1', { shouldSave: true, creatorSeesSaver: true }) },
  { key: 'recordSaverNotice', call: (api) => api.recordSaverNotice() },
  { key: 'remixShowcasePost', call: (api) => api.remixShowcasePost('post-1') },
  { key: 'shareShowcasePost', call: (api) => api.shareShowcasePost('post-1', { sourceSurface: 'showcase-reel' }) },
  { key: 'recordShareVisit', call: (api) => api.recordShareVisit('post-1', 'feed') },
  { key: 'shareCreatorProfile', call: (api) => api.shareCreatorProfile('nova', { sourceSurface: 'creator-profile' }) },
  { key: 'publishGeneration', call: (api) => api.publishGeneration({ generationId: 'generation-1', visibility: 'public' }) },
  { key: 'createPost', call: (api) => api.createPost(new FormData()) },
  { key: 'getPostCreationDraft', call: (api) => api.getPostCreationDraft(['gen-1', 'gen-2']) },
  { key: 'listSourceTools', call: (api) => api.listSourceTools() },
  { key: 'listGenerationModels', call: (api) => api.listGenerationModels() },
  {
    key: 'quoteGenerationModel',
    call: (api) => api.quoteGenerationModel({
      kind: 'image',
      modelId: 'nano-banana',
      settings: { aspectRatio: '1:1', resolution: '1K' },
      inputCounts: { images: 0, videos: 0, audios: 0 },
      catalogRevision: 'catalog-rev-1',
    }),
  },
  {
    key: 'quoteGenerationModels',
    call: (api) => api.quoteGenerationModels(
      mobileApiContract.endpoints.quoteGenerationModels.request.quotes as Parameters<MagicbookletApiClient['quoteGenerationModels']>[0],
    ),
  },
  {
    key: 'signPostResourceFileUpload',
    call: (api) => api.signPostResourceFileUpload({
      fileName: 'prompt.txt',
      contentType: 'text/plain',
      sizeBytes: 256,
    }),
  },
  {
    key: 'finalizePostResourceFileUpload',
    call: (api) => api.finalizePostResourceFileUpload({
      path: 'user-1/11111111-1111-4111-8111-111111111111-prompt.txt',
      fileName: 'prompt.txt',
      contentType: 'text/plain',
      sizeBytes: 256,
    }),
  },
  {
    key: 'mediaUploadIntent',
    call: (api) => api.createMediaUpload({
      fileName: 'reference.png',
      mimeType: 'image/png',
      kind: 'image',
      sizeBytes: 1234,
    }),
  },
  {
    key: 'finalizeUpload',
    call: (api) => api.finalizeUpload({
      uploadId: '11111111-1111-4111-8111-111111111111',
    }),
  },
  {
    key: 'mediaReadUrl',
    call: (api) => api.createMediaReadUrl({
      storagePath: 'uploads/user-1/reference.png',
    }),
  },
  {
    key: 'createProfileMediaUpload',
    call: (api) => api.createProfileMediaUpload({
      role: 'avatar',
      fileName: 'avatar.png',
      mimeType: 'image/png',
      sizeBytes: 1234,
    }),
  },
  { key: 'listPosts', call: (api) => api.listPosts({ limit: 10 }) },
  // Your Sales' first page: listings only, with the seller totals (audit 03-7).
  { key: 'listOwnerPosts', call: (api) => api.listOwnerPosts({ limit: 10, listingsOnly: true, includeSummary: true }) },
  { key: 'getOwnerPost', call: (api) => api.getOwnerPost('post-1') },
  { key: 'updatePost', call: (api) => api.updatePost('post-1', { title: 'Updated post' }) },
  { key: 'archivePost', call: (api) => api.archivePost('post-1') },
  { key: 'restorePost', call: (api) => api.restorePost('post-1') },
  { key: 'deletePost', call: (api) => api.deletePost('post-1') },
  { key: 'listMarketplaceResources', call: (api) => api.listMarketplaceResources({ limit: 10 }) },
  { key: 'getMarketplaceResourceDetail', call: (api) => api.getMarketplaceResourceDetail('resource-1') },
  { key: 'unlockFreeBundle', call: (api) => api.unlockFreeBundle('post-1') },
  { key: 'unlockBundleWithCredits', call: (api) => api.unlockBundleWithCredits('post-1') },
  { key: 'getPostResourceFileUrl', call: (api) => api.getPostResourceFileUrl('post-1', 'bundles/post-1/prompt.txt') },
  {
    key: 'mobileCommerceSync',
    call: (api) => api.syncMobilePurchase({
      productId: 'credits-1',
      provider: 'app_store',
      transactionId: 'tx-1',
      receiptToken: 'receipt-1',
    }),
  },
  { key: 'mobileCommerceRestore', call: (api) => api.restoreMobilePurchases() },
  // The Credit History screen's page, guest or account (D6, contract C4).
  { key: 'getCreditHistory', call: (api) => api.getCreditHistory({ limit: 6 }) },
  // The landing reads the program's terms from this answer (03-7).
  { key: 'recordReferralVisit', call: (api) => api.recordReferralVisit({ code: 'CREATOR1', source: 'mobile' }) },
  {
    key: 'registerMobilePushToken',
    call: (api) => api.registerMobilePushToken({
      expoPushToken: 'ExponentPushToken[test]',
      platform: 'ios',
      deviceId: 'device-1',
      appVersion: '1.0.0',
    }),
  },
  { key: 'unregisterMobilePushToken', call: (api) => api.unregisterMobilePushToken({ deviceId: 'device-1' }) },
  { key: 'mobileNotifications', call: (api) => api.listMobileNotifications({ limit: 10 }) },
  { key: 'markMobileNotificationsRead', call: (api) => api.markMobileNotificationsRead(['notification-1']) },
  { key: 'markAllMobileNotificationsRead', call: (api) => api.markAllMobileNotificationsRead() },
  { key: 'getMobileNotificationPreferences', call: (api) => api.getMobileNotificationPreferences() },
  { key: 'updateMobileNotificationPreferences', call: (api) => api.updateMobileNotificationPreferences({ pushEnabled: false }) },
  // Anime Studio: requests as the screen sends them, answers read through the shared run view.
  { key: 'quoteAnimeStudio', call: (api) => api.quoteAnimeStudio({ settings: { durationSeconds: 10, quality: '480p' }, hasStartFrame: false }) },
  { key: 'listAnimeStudioRuns', call: (api) => api.listAnimeStudioRuns() },
  {
    key: 'startAnimeStudioRun',
    call: (api) => api.startAnimeStudioRun(
      animeStudioStartBody({
        idempotencyKey: '11111111-1111-4111-8111-111111111111',
        idea: 'one punch man vs luffy, rooftop at sunset',
        settings: { durationSeconds: 10, quality: '480p' },
        editIfRefused: true,
        startFrame: { url: 'https://project.supabase.co/storage/v1/object/sign/uploads/user-1/frame.jpg?token=signed', storagePath: 'user-1/frame.jpg' },
        endFrame: { url: 'https://project.supabase.co/storage/v1/object/sign/uploads/user-1/end.jpg?token=signed', storagePath: 'user-1/end.jpg' },
        expectedCostCredits: 100,
      }),
      '11111111-1111-4111-8111-111111111111',
    ),
  },
  { key: 'getAnimeStudioRun', call: (api) => api.getAnimeStudioRun('44444444-4444-4444-8444-444444444444') },
  { key: 'resumeAnimeStudioRun', call: (api) => api.resumeAnimeStudioRun('77777777-7777-4777-8777-777777777777') },
];

type RegisteredOperationKey = keyof typeof mobileApiOperationsV1.operations;

const extendedOperationCases: Array<{
  key: RegisteredOperationKey;
  call: (api: MagicbookletApiClient) => Promise<unknown>;
}> = [
  { key: 'getContentPreferences', call: (api) => api.getContentPreferences() },
  { key: 'getCreatorPayoutState', call: (api) => api.getCreatorPayoutState() },
  {
    key: 'requestCreatorPayout',
    call: (api) => api.requestCreatorPayout({ payoutMethod: 'upi', payoutDetails: 'creator@okbank' }),
  },
  { key: 'getSupportConversation', call: (api) => api.getSupportConversation() },
  {
    key: 'sendSupportMessage',
    call: (api) => api.sendSupportMessage({ body: 'My video failed.', clientMessageId: 'msg:client-1', replyToMessageId: null }),
  },
  { key: 'markSupportConversationRead', call: (api) => api.markSupportConversationRead() },
  { key: 'setSupportTyping', call: (api) => api.setSupportTyping(true) },
  { key: 'editSupportMessage', call: (api) => api.editSupportMessage('message-1', 'My video failed twice.') },
  { key: 'deleteSupportMessage', call: (api) => api.deleteSupportMessage('message-1') },
  { key: 'reactToSupportMessage', call: (api) => api.reactToSupportMessage('message-1', '👍') },
  // Help & Support's Updates and Roadmap (owner, 2026-11-26).
  { key: 'getSupportUpdates', call: (api) => api.getSupportUpdates({ cursor: 'cursor-1', limit: 20 }) },
  { key: 'reactToSupportUpdate', call: (api) => api.reactToSupportUpdate('post-1', '👍') },
  { key: 'getSupportRoadmap', call: (api) => api.getSupportRoadmap() },
  { key: 'reactToSupportRoadmapItem', call: (api) => api.reactToSupportRoadmapItem('item-1', '🙏') },
  { key: 'revealNsfwPost', call: (api) => api.revealNsfwPost('post-1') },
  { key: 'saveProject', call: (api) => api.saveProject('post-1', mobileApiContract.endpoints.createPost.project.edit.request as ProjectEditBody) },
  { key: 'getGenerationDetails', call: (api) => api.getGenerationDetails('generation-1') },
  { key: 'deleteGeneration', call: (api) => api.deleteGeneration('generation-1') },
  { key: 'getSeedancePreviewFinish', call: (api) => api.getSeedancePreviewFinish('generation-1') },
  {
    key: 'startSeedancePreviewFinish',
    call: (api) => api.startSeedancePreviewFinish('generation-1', { resolution: '4k', expectedCostCredits: 1255 }),
  },
  { key: 'createSeedanceAsset', call: (api) => api.createSeedanceAsset({ url: 'uploads/user/reference.mp4', assetType: 'Video' }) },
  { key: 'getSeedanceAsset', call: (api) => api.getSeedanceAsset('asset-1') },
  {
    key: 'startGeneration',
    call: (api) => api.startGeneration?.({
      kind: 'video',
      modelId: 'seedance-2',
      catalogRevision: 'catalog-v2-revision',
      settings: { resolution: '1080p', duration: 7 },
      prompt: 'Create a cinematic reveal.',
      inputs: [],
    }) ?? Promise.reject(new Error('Catalog v2 start operation is unavailable.')),
  },
  // One-tap templates: the list, one template, the price of a clip and the run.
  { key: 'listPresets', call: (api) => api.listPresets() },
  { key: 'getPreset', call: (api) => api.getPreset('cosplay-transition', { version: 4 }) },
  { key: 'quotePreset', call: (api) => api.quotePreset('cosplay-transition', { version: 3, inputs: [{ box: 'clip', durationSeconds: 12.4 }] }) },
  {
    key: 'startPresetRun',
    call: (api) => api.startPresetRun('cosplay-transition', { version: 3, inputs: [{ box: 'photo', url: 'uploads/user/photo.jpg' }] }, 'preset-key-1'),
  },
  { key: 'validateProfile', call: (api) => api.validateProfile({ displayName: 'Creator One' }) },
  { key: 'prepareGuestAccountMerge', call: (api) => api.prepareGuestAccountMerge() },
  {
    key: 'mergeGuestAccount',
    call: (api) => api.mergeGuestAccount('a'.repeat(64)),
  },
  { key: 'listViewerUnlocks', call: (api) => api.listViewerUnlocks({ limit: 24, offset: 0 }) },
  { key: 'getViewerUnlock', call: (api) => api.getViewerUnlock('unlock-1') },
  { key: 'getViewerUnlockFileUrl', call: (api) => api.getViewerUnlockFileUrl('unlock-1', 'retained/file.zip') },
  {
    key: 'getViewerUnlockFileUrls',
    call: (api) => api.getViewerUnlockFileUrls('unlock-1', ['retained/a.png', 'retained/b.png'], { disposition: 'inline' }),
  },
  { key: 'resolveViewerUnlockFileUrl', call: (api) => api.resolveViewerUnlockFileUrl('unlock-1', 'retained/file.zip') },
  { key: 'getOnboardingState', call: (api) => api.getOnboardingState() },
  { key: 'updateOnboardingState', call: (api) => api.updateOnboardingState({ status: 'in_progress' }) },
  { key: 'getWelcomeCredits', call: (api) => api.getWelcomeCredits() },
  { key: 'getWelcomeOffer', call: (api) => api.getWelcomeOffer() },
  { key: 'claimWelcomeCredits', call: (api) => api.claimWelcomeCredits() },
  {
    key: 'recordOnboardingEvent',
    call: (api) => api.recordOnboardingEvent({
      clientEventId: 'event-1',
      eventName: 'started',
      platform: 'ios',
      occurredAt: '2026-07-14T12:00:00.000Z',
    }),
  },
  { key: 'getReferralOverview', call: (api) => api.getReferralOverview() },
  { key: 'createReferralLink', call: (api) => api.createReferralLink() },
  { key: 'claimReferral', call: (api) => api.claimReferral({ code: 'CREATOR1' }) },
  {
    key: 'reportClientError',
    call: (api) => api.reportClientError(
      mobileApiContract.endpoints.reportClientError.request as Parameters<MagicbookletApiClient['reportClientError']>[0],
    ),
  },
  {
    key: 'reportMediaDiagnostics',
    call: (api) => api.reportMediaDiagnostics({
      sessionId: 'session-1234',
      app: { version: '0.1.4', build: '71', update: '0558882d' },
      events: [{ at: 1, kind: 'image', event: 'stall', surface: 'profile-grid', subject: '8a1f09c2', attempt: 0 }],
    }),
  },
  {
    key: 'reportPlaybackMetrics',
    call: (api) => api.reportPlaybackMetrics({
      sessionId: 'session-1234',
      app: { version: '0.1.4', build: '72', update: '0558882d' },
      device: { platform: 'android', os: '15', model: 'samsung SM-S928B', network: 'wifi' },
      spanMs: 65000,
      buckets: [{
        surface: 'viewer', kind: 'warm', starts: 1, startTotalMs: 40, startMaxMs: 40, samples: [40], stalls: 0, stallTotalMs: 0, stallMaxMs: 0,
        failures: { timeout: 0, network: 0, response: 0, deadline: 0, other: 0, recovered: 0, shown: 0 },
      }],
    }),
  },
  {
    key: 'recordShowcaseFeedEvent',
    call: (api) => api.recordShowcaseFeedEvent({
      clientEventId: 'feed-event-1',
      postId: 'post-1',
      eventType: 'impression',
      sourceSurface: 'showcase',
    }),
  },
  { key: 'searchPublicContent', call: (api) => api.searchPublicContent({ query: 'product', type: 'top' }) },
  { key: 'suggestSearch', call: (api) => api.suggestSearch({ query: 'lu' }) },
  { key: 'searchStarter', call: (api) => api.searchStarter() },
  {
    key: 'recordPostViews',
    call: (api) => api.recordPostViews(
      mobileApiContract.endpoints.recordPostViews.request as {
        views: Array<{ postId: string; surface: 'feed' | 'post-page' | 'reel' }>;
      },
      { accessToken: 'token-1' },
    ),
  },
  {
    key: 'recordSearchOpen',
    call: (api) => api.recordSearchOpen({
      q: 'product', type: 'top', sort: 'top', kind: 'post', id: '0b9e1000-0000-4000-8000-000000000011', position: 1,
    }),
  },
  { key: 'reportPost', call: (api) => api.reportPost('post-1', { reason: 'unsafe_content' }) },
  {
    key: 'reportUser',
    call: (api) => api.reportUser('creator-1', { reason: 'harassment', sourceSurface: 'creator-profile' }),
  },
  {
    key: 'reportComment',
    call: (api) => api.reportComment('comment-1', { reason: 'harassment' }),
  },
  {
    key: 'reportGeneration',
    call: (api) => api.reportGeneration('generation-1', {
      reason: 'offensive_ai_output',
      sourceSurface: 'generation-viewer',
    }),
  },
  {
    key: 'reportTemplate',
    call: (api) => api.reportTemplate('template-1', { reason: 'unsafe_content' }),
  },
  { key: 'listBlockedUsers', call: (api) => api.listBlockedUsers() },
  { key: 'blockUser', call: (api) => api.blockUser('creator-1') },
  { key: 'unblockUser', call: (api) => api.unblockUser('creator-1') },
  { key: 'getCreatorFollowState', call: (api) => api.getCreatorFollowState('creator-1') },
  { key: 'getRemixSourceBundle', call: (api) => api.getRemixSourceBundle('generation-1') },
  { key: 'fetchModelCatalogCurrent', call: (api) => api.fetchModelCatalogCurrent('platform=mobile') },
  { key: 'fetchModelCatalogPage', call: (api) => api.fetchModelCatalogPage('platform=mobile&revision=test&kind=image') },
  { key: 'fetchModelCatalogDetails', call: (api) => api.fetchModelCatalogDetails('platform=mobile&revision=test&ids=model-1') },
  { key: 'fetchModelCatalogModel', call: (api) => api.fetchModelCatalogModel('model-1', 'platform=mobile&revision=test') },
  { key: 'fetchGenerationModels', call: (api) => api.fetchGenerationModels() },
  { key: 'listMediaTemplates', call: (api) => api.listMediaTemplates({ limit: 10 }) },
  { key: 'getMediaTemplate', call: (api) => api.getMediaTemplate('product-reveal') },
  { key: 'createMediaTemplateRun', call: (api) => api.createMediaTemplateRun('template-1') },
  { key: 'getTemplateRun', call: (api) => api.getTemplateRun('run-1') },
  {
    key: 'signTemplateRunInput',
    call: (api) => api.signTemplateRunInput('run-1', {
      slotKey: 'product',
      fileName: 'product.png',
      mimeType: 'image/png',
      sizeBytes: 1234,
    }),
  },
  {
    key: 'finalizeTemplateRunInput',
    call: (api) => api.finalizeTemplateRunInput('run-1', {
      inputs: [{ slotKey: 'product', storagePath: 'template_inputs/user-1/product.png' }],
    }),
  },
  { key: 'startTemplateRun', call: (api) => api.startTemplateRun('run-1') },
  { key: 'retryTemplateRunStep', call: (api) => api.retryTemplateRunStep('run-1', 'step-1') },
  { key: 'approveTemplateRunStep', call: (api) => api.approveTemplateRunStep('run-1', 'step-1') },
  { key: 'cancelTemplateRun', call: (api) => api.cancelTemplateRun('run-1') },
  {
    key: 'getPostResourceFileUrls',
    call: (api) => api.getPostResourceFileUrls('post-1', ['bundles/post-1/a.png', 'bundles/post-1/b.png'], { disposition: 'inline' }),
  },
  { key: 'resolvePostResourceFileUrl', call: (api) => api.resolvePostResourceFileUrl('post-1', 'bundles/post-1/prompt.txt') },
];

const legacyOperationAliases: Partial<Record<ContractEndpointKey, RegisteredOperationKey>> = {
  appVersion: 'getAppVersion',
  mediaUploadIntent: 'createMediaUpload',
  mediaReadUrl: 'createMediaReadUrl',
  mobileCommerceSync: 'syncMobilePurchase',
  mobileCommerceRestore: 'restoreMobilePurchases',
  mobileNotifications: 'listMobileNotifications',
};

describe('mobile shared API v1 contract fixture', () => {
  it('preserves the owner library dimensions for layout', async () => {
    const result = await clientForEndpoint('listGenerations').listGenerations(true);
    expect(result.generations[0].media).toMatchObject({ width: 720, height: 405 });
  });

  it('registers every public API client operation in the shared route contract', () => {
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token-1',
      clientInfo: {
        appVersion: '1.0.0',
        apiVersion: 1,
        catalogSchemaVersion: 2,
      },
      fetcher: vi.fn() as unknown as typeof fetch,
    });
    // A retired operation stays in the registry so shipped builds that still
    // call it keep getting CORS and version headers on the route's 410, but
    // this client no longer has a method for it. Media redirects are consumed
    // by native players/images, not the JSON client.
    const liveOperations = Object.entries(mobileApiOperationsV1.operations)
      .filter(([, operation]) => !('retired' in operation) && !('transport' in operation && operation.transport === 'native-media'))
      .map(([key]) => key)
      .sort();

    const clientOperations = Object.keys(api).filter((key) => key !== 'request').sort();
    expect(clientOperations).toEqual(liveOperations);

    const exercisedOperations = [
      ...successCases.map(({ key }) => legacyOperationAliases[key] ?? key),
      ...extendedOperationCases.map(({ key }) => key),
    ].sort();
    expect(exercisedOperations).toEqual(liveOperations);
  });

  it.each(extendedOperationCases)('keeps $key aligned with its registered method and route', async ({ key, call }) => {
    const operation = mobileApiOperationsV1.operations[key];
    // What the client asked for is kept and checked after the call: an
    // expectation that fails in here is thrown into the client, and the catch
    // below, which is there for an empty answer, swallowed it. A call to the
    // wrong address or with the wrong method passed.
    const asked: Array<{ method: string; path: string }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      asked.push({ method: (init?.method ?? 'GET').toUpperCase(), path: new URL(String(input)).pathname });
      return jsonResponse({});
    });
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token-1',
      getInstallationId: async () => 'installation-1',
      clientInfo: {
        appVersion: '1.0.0',
        apiVersion: 1,
        catalogSchemaVersion: 2,
      },
      fetcher: fetcher as unknown as typeof fetch,
    });

    await call(api).catch(() => undefined);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(asked[0].method).toBe(operation.method);
    expect(matchesPathTemplate(operation.path, asked[0].path), `${key} asked for ${asked[0].path}`).toBe(true);
  });

  // `none` is a request sent without the session token: no identity check runs
  // for it at the server, and a public answer may be kept at the edge. A
  // `required` one always carries the token; `optional` is the caller's to choose.
  it.each([
    ...successCases.map(({ key, call }) => ({ key: (legacyOperationAliases[key] ?? key) as RegisteredOperationKey, call })),
    ...extendedOperationCases,
  ])('sends the session token for $key as the operations contract says', async ({ key, call }) => {
    const { auth } = mobileApiOperationsV1.operations[key];
    const sent: Array<string | null> = [];
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      sent.push(new Headers(init?.headers).get('Authorization'));
      return jsonResponse({});
    });
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token-1',
      getInstallationId: async () => 'installation-1',
      clientInfo: { appVersion: '1.0.0', apiVersion: 1, catalogSchemaVersion: 2 },
      fetcher: fetcher as unknown as typeof fetch,
    });

    await call(api).catch(() => undefined);
    expect(sent.length).toBeGreaterThan(0);
    if (auth === 'none') expect(sent).toEqual(sent.map(() => null));
    if (auth === 'required') expect(sent).toEqual(sent.map(() => 'Bearer token-1'));
  });

  it('reads every Anime Studio run the contract pins through the shared run view, losing nothing', () => {
    type PinnedRoute = {
      response: { run?: unknown; runs?: unknown[] };
      responseVariants?: { replay?: { run: unknown } };
      errors: Record<string, { status: number; body: Record<string, unknown> }>;
    };
    const endpoints = contract.endpoints as unknown as Record<string, PinnedRoute>;
    for (const run of [
      endpoints.getAnimeStudioRun.response.run,
      endpoints.startAnimeStudioRun.response.run,
      endpoints.startAnimeStudioRun.responseVariants?.replay?.run,
      endpoints.resumeAnimeStudioRun.response.run,
      ...(endpoints.listAnimeStudioRuns.response.runs ?? []),
    ]) {
      expect(readAnimeStudioRunView(run)).toEqual(run);
    }
    // A template's start: its pages, and the look and the language chosen on its screen.
    const template = mobileApiContract.endpoints.startAnimeStudioRun.requestVariants.template;
    expect(animeStudioStartBody({
      idempotencyKey: template.idempotencyKey, idea: '', settings: { durationSeconds: 10, quality: '480p' }, editIfRefused: true, startFrame: null, endFrame: null,
      pictures: template.pictures, look: template.look, language: template.language, expectedCostCredits: 182,
    })).toEqual(template);
    // The screen keys its refusals on these codes and reads the new price from cost_changed.
    expect(endpoints.startAnimeStudioRun.errors.costChanged.body).toMatchObject({ code: 'cost_changed', costCredits: 120 });
    expect(endpoints.startAnimeStudioRun.errors.insufficientCredits.body.code).toBe('INSUFFICIENT_CREDITS');
    expect(endpoints.quoteAnimeStudio.errors.paused.body.code).toBe('ANIME_STUDIO_DISABLED');
  });

  it.each(successCases)('consumes the $key response example through the mobile API client', async ({ key, call }) => {
    const api = clientForEndpoint(key);
    // The wire carries private playback as a relative authenticated-route URL;
    // the client absolutizes it against its base, so the expectation does too.
    await expect(call(api)).resolves.toEqual(withAbsoluteMediaRoutes(contract.endpoints[key].response, 'https://magicbooklet.test'));
  });

  // The Creations Failed scope pages failed runs alone: the request it makes is
  // the variant's query, word for word, and its page reaches the scope whole.
  it("asks for the Failed scope's pages as the contract pins, and reads them as sent", async () => {
    const variant = mobileApiContract.endpoints.listGenerations.responseVariants.failedOnly;
    const asked: URL[] = [];
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token-1',
      fetcher: vi.fn(async (input: RequestInfo | URL) => {
        asked.push(new URL(String(input)));
        return jsonResponse(variant.response);
      }) as unknown as typeof fetch,
    });

    const page = await profileFailedGenerationsQueryOptions(api, 'user-1').queryFn({ pageParam: null });

    expect(asked).toHaveLength(1);
    expect(asked[0].pathname).toBe(mobileApiContract.endpoints.listGenerations.path);
    expect(Object.fromEntries(asked[0].searchParams)).toEqual(variant.query);
    expect(page).toEqual(variant.response);
    expect(selectFailedCreations(page.generations).map((item) => item.id)).toEqual(['failed-video-1']);
  });

  it('reads a refused status filter as a typed API error with the server\'s words', async () => {
    const refusal = mobileApiContract.endpoints.listGenerations.errors.invalidStatusFilter;
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token-1',
      fetcher: vi.fn(async () => jsonResponse(refusal.response, refusal.status)) as unknown as typeof fetch,
    });

    const error = await api.listGenerations(false, { status: 'failed' }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: refusal.status, message: refusal.response.error });
  });

  // The Creations Archived scope pages archived runs alone, the same way.
  it("asks for the Archived scope's pages as the contract pins, and reads them as sent", async () => {
    const variant = mobileApiContract.endpoints.listGenerations.responseVariants.archivedOnly;
    const asked: URL[] = [];
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token-1',
      fetcher: vi.fn(async (input: RequestInfo | URL) => {
        asked.push(new URL(String(input)));
        return jsonResponse(variant.response);
      }) as unknown as typeof fetch,
    });

    const page = await profileArchivedGenerationsQueryOptions(api, 'user-1').queryFn({ pageParam: null });

    expect(asked).toHaveLength(1);
    expect(asked[0].pathname).toBe(mobileApiContract.endpoints.listGenerations.path);
    expect(Object.fromEntries(asked[0].searchParams)).toEqual(variant.query);
    expect(page).toEqual(variant.response);
    expect(page.generations.filter((item) => isCreationLibraryMember(item, 'archived')).map((item) => item.id))
      .toEqual(['archived-image-1']);
  });

  it("reads a refused archive filter as a typed API error with the server's words", async () => {
    const refusal = mobileApiContract.endpoints.listGenerations.errors.invalidArchivedFilter;
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token-1',
      fetcher: vi.fn(async () => jsonResponse(refusal.response, refusal.status)) as unknown as typeof fetch,
    });

    const error = await api.listGenerations(true, { archived: 'only' }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: refusal.status, message: refusal.response.error });
  });

  it("counts the Creations scope chips from the profile read's totals", () => {
    const stats = mobileApiContract.endpoints.getProfile.response.stats;

    expect(getOwnerCreationScopeCounts(stats, { active: 0, failed: 0, archived: 0 })).toEqual({
      active: stats.creations,
      failed: stats.failedCreations,
      archived: stats.archivedCreations,
    });
  });

  // The profile read also carries the web Studio's splits of two totals (`creationsByKind`,
  // `postsByVisibility`, 20261117192621), which the app does not draw: its header, its scope
  // chips and the totals it moves read the totals alone, and a move leaves the splits as sent.
  it("reads the profile read's totals the same with the web Studio's splits beside them", () => {
    const profile = mobileApiContract.endpoints.getProfile.response;

    expect(getProfileScopeTotal(profile.stats, 'Creations')).toBe(profile.stats.creations);
    expect(getProfileScopeTotal(profile.stats, 'Posts')).toBe(profile.stats.posts);
    expect(applyProfileStatsDelta(profile, { creations: -1, posts: 1 }).stats).toEqual({
      ...profile.stats,
      creations: profile.stats.creations - 1,
      posts: profile.stats.posts + 1,
    });
  });

  it('parses the shared update-required response as a typed API error', async () => {
    const endpoint = contract.endpoints.mobileUpdateRequired;
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token-1',
      clientInfo: {
        appVersion: '0.9.0',
        apiVersion: 1,
        catalogSchemaVersion: 1,
      },
      fetcher: vi.fn(async () => new Response(JSON.stringify(endpoint.response), {
        status: endpoint.status,
        headers: { 'Content-Type': 'application/json' },
      })) as unknown as typeof fetch,
    });

    const error = await api.getProfile().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      name: 'UpgradeRequiredError',
      status: 426,
      code: 'MOBILE_UPDATE_REQUIRED',
      details: endpoint.response,
    });
  });

  // A total that covers the price can still be refused: welcome and referral
  // credits cannot buy creator resources. The refusal reaches the caller with
  // its code and the figure that could be spent.
  it('surfaces the credit unlock refusal with its code and the spendable figure', async () => {
    const endpoint = mobileApiContract.endpoints.unlockBundleWithCredits;
    const refused = endpoint.errors.insufficientCredits;
    const body: InsufficientCreditsResponse = {
      ...refused.response,
      code: 'INSUFFICIENT_CREDITS',
    };
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token-1',
      fetcher: vi.fn(async () => jsonResponse(refused.response, refused.status)) as unknown as typeof fetch,
    });

    const error = await api.unlockBundleWithCredits('post-1').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 402,
      code: 'INSUFFICIENT_CREDITS',
      message: body.error,
      details: body,
    });
    expect((error as ApiError).details).toMatchObject({ remainingCredits: 1200, marketplaceSpendableCredits: 0 });
  });

  it("signs a bundle's files in the shared batch shapes, within the shared limit", async () => {
    const endpoint = contract.endpoints.getPostResourceFileUrl as unknown as ContractEndpoint & {
      batchLimit: number;
      requestVariants: { batch: { storagePaths: string[]; disposition: 'inline' | 'attachment' } };
      responseVariants: { batch: { files: Array<{ storagePath: string; url: string }> } };
    };
    const batch = endpoint.requestVariants.batch;
    expect(POST_RESOURCE_FILE_URL_BATCH_LIMIT).toBe(endpoint.batchLimit);

    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(matchesPathTemplate(endpoint.path, new URL(String(input)).pathname)).toBe(true);
      expect((init?.method ?? 'GET').toUpperCase()).toBe(endpoint.method);
      return jsonResponse(endpoint.responseVariants.batch);
    });
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token-1',
      fetcher: fetcher as unknown as typeof fetch,
    });

    const urls = await Promise.all(batch.storagePaths.map((storagePath) => (
      api.resolvePostResourceFileUrl('post-1', storagePath, { disposition: batch.disposition })
    )));

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String((fetcher.mock.calls[0]?.[1] as RequestInit).body))).toEqual(batch);
    expect(urls).toEqual(endpoint.responseVariants.batch.files.map((file) => file.url));
  });

  it('treats a path the batch answer leaves out as not found, without asking again', async () => {
    const endpoint = contract.endpoints.getPostResourceFileUrl as unknown as ContractEndpoint & {
      requestVariants: { batch: { storagePaths: string[]; disposition: 'inline' | 'attachment' } };
      responseVariants: { batch: { files: Array<{ storagePath: string; url: string }> } };
    };
    const [kept, ...rest] = endpoint.responseVariants.batch.files;
    expect(rest.length).toBeGreaterThan(0);
    // The route leaves out a path that is not on the unlock rather than
    // failing the paths beside it.
    const fetcher = vi.fn(async () => jsonResponse({ files: [kept] }));
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token-1',
      fetcher: fetcher as unknown as typeof fetch,
    });

    const results = await Promise.allSettled(endpoint.requestVariants.batch.storagePaths.map((storagePath) => (
      api.resolvePostResourceFileUrl('post-1', storagePath, { disposition: endpoint.requestVariants.batch.disposition })
    )));

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(results[0]).toEqual({ status: 'fulfilled', value: kept!.url });
    for (const missing of results.slice(1)) {
      expect(missing.status).toBe('rejected');
      expect((missing as PromiseRejectedResult).reason).toBeInstanceOf(ApiError);
      expect(((missing as PromiseRejectedResult).reason as ApiError).status).toBe(404);
    }
  });

  it('consumes the marketplace bundle fallback response through the mobile API client', async () => {
    const detailEndpoint = contract.endpoints.getMarketplaceResourceDetail;
    const fallbackEndpoint = contract.endpoints.getPostResourceBundle;
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = (init?.method ?? 'GET').toUpperCase();
      expect(method).toBe('GET');
      if (matchesPathTemplate(detailEndpoint.path, url.pathname)) {
        return jsonResponse({ error: 'Not found' }, 404);
      }
      expect(matchesPathTemplate(fallbackEndpoint.path, url.pathname)).toBe(true);
      return jsonResponse(fallbackEndpoint.response);
    });
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token-1',
      fetcher: fetcher as unknown as typeof fetch,
    });

    await expect(api.getMarketplaceResourceDetail('missing-resource', { postId: 'post-1' })).resolves.toEqual(
      fallbackEndpoint.response
    );
  });

  // Decision D5 (owner, 2026-12-02 and 2026-12-04): a recipe on a post shared by link is in no
  // list, so the read by its recipe id answers not found, and the app reaches it as it reaches any
  // recipe with no listing: by its post's id, which the link holder's screen has.
  it('reads a link-only post\u2019s recipe by its post id, locked, after the read by recipe id finds none', async () => {
    const detailEndpoint = contract.endpoints.getMarketplaceResourceDetail;
    const postEndpoint = mobileApiContract.endpoints.getPostResourceBundle;
    const documented = postEndpoint.responseVariants.sharedByLink;
    const answer = { success: true, bundle: { ...postEndpoint.response.bundle, ...documented.bundle } };
    const asked: string[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      asked.push(url.pathname);
      if (matchesPathTemplate(detailEndpoint.path, url.pathname)) {
        return jsonResponse({ error: 'Not found' }, 404);
      }
      expect(matchesPathTemplate(postEndpoint.path, url.pathname)).toBe(true);
      return jsonResponse(answer);
    });
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token-1',
      fetcher: fetcher as unknown as typeof fetch,
    });

    const read = await api.getMarketplaceResourceDetail('resource-link', { postId: 'post-link' });

    expect(asked).toEqual(['/api/marketplace/resources/resource-link', '/api/posts/post-link/resource-bundle']);
    expect(read.bundle).toMatchObject({
      accessMode: 'paid',
      priceUsdCents: 900,
      resources: null,
      viewerCanAccess: false,
      viewerHasPurchased: false,
    });
    expect(documented.cacheControl).toBe('private, no-store');
    expect(documented.bundle.post.visibility).toBe('unlisted');
  });

  // Feed ranking v4, §4: what Home now reports, built the way Home builds it,
  // is the batch the contract pins and the server's parser takes
  // (`src/__tests__/mobile-api-contract-fixture.test.ts`).
  it('builds the Home feed attention events the contract pins', () => {
    const pinned = mobileApiContract.endpoints.recordShowcaseFeedEvents.request.events;
    const item = {
      postId: pinned[0].postId,
      recommendation: { deliveryId: pinned[0].deliveryId, position: pinned[0].position, algorithmVersion: 'for-you-rules:4' },
    };
    const tracker = createFeedAttentionTracker<typeof item>((target) => target.recommendation.deliveryId);
    tracker.setActive(true, 0);
    tracker.setVisible([item], 1_000);
    const progress = tracker.recordProgress(item, 0.5, 95_500);
    const dwell = tracker.setVisible([], 5_200);
    const build = (eventType: ShowcaseFeedEventType, details = {}) => buildShowcaseFeedEventRequest(item, eventType, {
      feedSessionId: pinned[0].feedSessionId,
      algorithmVersion: item.recommendation.algorithmVersion,
      sourceSurface: 'feed',
    }, { ...details, metadata: { surface: 'home-feed' } });
    const built = [
      ...dwell.map((event) => build(event.eventType, feedAttentionEventDetails(event))),
      ...progress.map((event) => build(event.eventType, feedAttentionEventDetails(event))),
      build('resource_open'),
    ];

    // The queue stamps `occurredAt`; every event has its own id.
    expect(built.map(({ clientEventId: _id, ...event }) => event))
      .toEqual(pinned.map(({ clientEventId: _id, occurredAt: _at, ...event }) => event));
  });

  it('sends a comment and a follow with the delivery only when there is one', async () => {
    const bodies: unknown[] = [];
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token-1',
      fetcher: vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        return jsonResponse({ success: true, following: false, comment: {}, commentCount: 1 });
      }) as unknown as typeof fetch,
    });

    await api.createPostComment('post-1', { body: 'Plain', parentId: null, deliveryId: null });
    await api.createPostComment('post-1', { body: 'Reply', parentId: 'comment-1' });
    await api.setCreatorFollowing('creator-1', false);
    await api.setCreatorFollowing('creator-1', true, { postId: 'post-1', deliveryId: null });

    expect(bodies).toEqual([
      { body: 'Plain', parentId: null },
      { body: 'Reply', parentId: 'comment-1' },
      { followingId: 'creator-1', following: false },
      { followingId: 'creator-1', following: true, postId: 'post-1' },
    ]);
  });

  // Search's order (2026-11-12): Latest is named in the request, the ranked
  // order is not, and a cursor goes back as it came, with the order it pages.
  describe('search sort', () => {
    const search = mobileApiContract.endpoints.searchPublicContent;
    function clientAnswering(body: unknown, status = 200) {
      const asked: URL[] = [];
      const api = createApiClient({
        baseUrl: 'https://magicbooklet.test',
        getAccessToken: async () => 'token-1',
        fetcher: vi.fn(async (input: RequestInfo | URL) => {
          asked.push(new URL(String(input)));
          return jsonResponse(body, status);
        }) as unknown as typeof fetch,
      });
      return { api, asked };
    }

    it('asks for Latest posts and their next page as the contract pins, and reads the order back', async () => {
      const { latestPosts, latestPostsNextPage } = search.responseVariants;

      const first = clientAnswering(latestPosts.response);
      const page = await first.api.searchPublicContent({ query: latestPosts.query.q, type: 'posts', sort: 'latest' });
      expect(first.asked[0].pathname).toBe(search.path);
      expect(Object.fromEntries(first.asked[0].searchParams)).toEqual(latestPosts.query);
      expect(page).toEqual(latestPosts.response);
      expect(page.sort).toBe('latest');

      const next = clientAnswering(latestPostsNextPage.response);
      await next.api.searchPublicContent({
        query: latestPosts.query.q, type: 'posts', sort: 'latest', cursor: page.posts.nextCursor,
      });
      expect(Object.fromEntries(next.asked[0].searchParams)).toEqual(latestPostsNextPage.query);
    });

    it('names no order for the ranked one, so a server from before sorts reads the same request', async () => {
      const { beforeSorts } = search.responseVariants;
      const { api, asked } = clientAnswering(beforeSorts.response);

      const page = await api.searchPublicContent({ query: beforeSorts.query.q, type: 'posts', sort: 'top' });
      expect(Object.fromEntries(asked[0].searchParams)).toEqual(beforeSorts.query);
      // Such a server says no order: the app offers Latest only once one is said.
      expect(page.sort).toBeUndefined();
      expect(mobileApiContract.endpoints.searchPublicContent.response.sort).toBe('top');
    });

    // Entities, filters and the corrected reading (2026-11-12).
    it('asks for a narrowed Posts search and its next page as the contract pins, and reads what was applied', async () => {
      const { filteredPosts, filteredPostsNextPage } = search.responseVariants;
      const { issuedFor } = search.cursors.filteredTopPosts;

      const first = clientAnswering(filteredPosts.response);
      const page = await first.api.searchPublicContent({
        query: filteredPosts.query.q, type: 'posts', filters: issuedFor.filters as SearchFilters, exact: issuedFor.exact,
      });
      expect(Object.fromEntries(first.asked[0].searchParams)).toEqual(filteredPosts.query);
      expect(page).toEqual(filteredPosts.response);
      expect(page.filters).toEqual({
        madeWith: { kind: 'model', key: 'kling-2.6', label: 'Kling 2.6' }, mediaKind: 'video', hasRecipe: true, following: true,
      });

      // The cursor goes back as it came, with the filters it pages.
      const next = clientAnswering(filteredPostsNextPage.response);
      await next.api.searchPublicContent({
        query: filteredPosts.query.q, type: 'posts', filters: issuedFor.filters as SearchFilters, cursor: page.posts.nextCursor,
      });
      expect(Object.fromEntries(next.asked[0].searchParams)).toEqual(filteredPostsNextPage.query);
    });

    it('names the filter parameters the shared rules name', () => {
      expect(search.filterParameters).toEqual(SEARCH_FILTER_PARAMS);
    });

    it('reads the entities of a Top answer, the corrected reading, and asks for the query as typed', async () => {
      const top = clientAnswering(search.response);
      const answer = await top.api.searchPublicContent({ query: 'Neon product' });
      expect(answer.entities).toEqual([
        { kind: 'tool', key: 'neon-product-studio', label: 'Neon Product Studio', postCount: 14, postCountCapped: false },
      ]);

      const { correctedPosts, exactPosts } = search.responseVariants;
      const corrected = clientAnswering(correctedPosts.response);
      const read = await corrected.api.searchPublicContent({ query: correctedPosts.query.q, type: 'posts' });
      expect(Object.fromEntries(corrected.asked[0].searchParams)).toEqual(correctedPosts.query);
      expect(searchCorrectionNotice(read.correctedQuery, 'posts')).toBe('Showing results for “neon product”');

      const exact = clientAnswering(exactPosts.response);
      const typed = await exact.api.searchPublicContent({ query: exactPosts.query.q, type: 'posts', exact: true });
      expect(Object.fromEntries(exact.asked[0].searchParams)).toEqual(exactPosts.query);
      expect(typed.exact).toBe(true);
      expect(searchCorrectionNotice(typed.correctedQuery, 'posts')).toBeNull();
    });

    // Related posts (search by meaning, 2026-11-13): a client that draws them
    // asks with related=1, for a query a person settled on, and a thin answer
    // then carries posts that mean what the query says, in a field of their
    // own. The server looks for none without the parameter. The app draws
    // them, so it sends the pinned request for a settled search
    // (`related: true`), and the Top search it has always sent otherwise.
    it('asks for related posts with the pinned request, only when told to, and reads the cards beside the answer’s own lists', async () => {
      const { relatedPosts } = search.responseVariants;
      expect(search.relatedParameter).toBe('related');
      expect(SEARCH_RELATED_PARAM).toBe(search.relatedParameter);
      expect(SEARCH_PROBE_PARAM).toBe((search as { probeParameter?: string }).probeParameter);
      expect(relatedPosts.query).toEqual({ q: 'ocean at dusk', type: 'top', related: '1' });
      const { api, asked } = clientAnswering(relatedPosts.response);
      const answer = await api.searchPublicContent({ query: relatedPosts.query.q, related: true });
      expect(Object.fromEntries(asked[0].searchParams)).toEqual(relatedPosts.query);
      // A search still being typed, and any call that does not say so, sends no parameter:
      // the server refuses every value but 1, and looks for none without it.
      const unasked: Record<string, string> = { ...relatedPosts.query };
      delete unasked.related;
      await api.searchPublicContent({ query: relatedPosts.query.q });
      await api.searchPublicContent({ query: relatedPosts.query.q, related: false });
      expect(Object.fromEntries(asked[1].searchParams)).toEqual(unasked);
      expect(Object.fromEntries(asked[2].searchParams)).toEqual(unasked);
      expect(answer.posts).toEqual({ items: [], nextCursor: null });
      expect(answer.creators.items).toEqual([]);
      expect(answer.recipes.items).toEqual([]);
      // The field travels as the server wrote it: feed cards, the keys Home's have.
      const related = (answer as { related?: { posts: Array<Record<string, unknown>> } }).related;
      expect(related).toEqual(relatedPosts.response.related);
      const card = mobileApiContract.endpoints.getShowcaseFeed.response.items[0];
      expect(Object.keys(related!.posts[0]).sort()).toEqual(Object.keys(card).sort());
      // An answer where none were looked for has no such field: nothing to draw.
      expect(search.response).not.toHaveProperty('related');
      for (const [name, variant] of Object.entries(search.responseVariants)) {
        if (name !== 'relatedPosts') expect(variant.response, name).not.toHaveProperty('related');
      }
    });

    it('sends nothing new to a server from before filters, whose answer carries none of the new fields', async () => {
      const { beforeFilters } = search.responseVariants;
      const { api, asked } = clientAnswering(beforeFilters.response);
      const page = await api.searchPublicContent({
        query: beforeFilters.query.q, type: 'posts', sort: 'top',
        filters: { madeWith: null, mediaKind: null, hasRecipe: false, following: false }, exact: false,
      });
      expect(Object.fromEntries(asked[0].searchParams)).toEqual(beforeFilters.query);
      // Nothing to draw entities, switches or a notice from: the app draws none.
      expect(page.entities).toBeUndefined();
      expect(page.filters).toBeUndefined();
      expect(page.correctedQuery).toBeUndefined();
    });

    it.each(['unknownMediaKind', 'unknownMadeWith', 'cursorOfOtherFilters'] as const)(
      'reads the refusal %s as a typed API error with the server\'s words',
      async (name) => {
        const refusal = search.errors[name];
        const { api } = clientAnswering(refusal.response, refusal.status);
        await expect(api.searchPublicContent({ query: refusal.query.q, type: 'posts' }))
          .rejects.toMatchObject({ name: 'ApiError', status: 400, message: refusal.response.error });
      },
    );

    it('reads a refused sort as a typed API error with the server\'s words', async () => {
      const refusal = search.errors.unknownSort;
      const { api } = clientAnswering(refusal.response, refusal.status);
      await expect(api.searchPublicContent({ query: refusal.query.q, type: 'posts', sort: 'latest' }))
        .rejects.toMatchObject({ name: 'ApiError', status: 400, message: refusal.response.error });
    });
  });

  // The "New posts" probe is public and cacheable; the undo deletes the caller's own row (D2, D7).
  it('asks the newest probe without a token and sends an undo with one, in the shared shapes', async () => {
    const newest = mobileApiContract.endpoints.getShowcaseFeedNewest;
    const undo = mobileApiContract.endpoints.undoFeedFeedback;
    expect(newest.auth).toBe('none');
    expect(undo.auth).toBe('required');
    const asked: Array<{ method: string; path: string; query: string; authorization: string | null; body: unknown }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      asked.push({
        method: (init?.method ?? 'GET').toUpperCase(),
        path: url.pathname,
        query: url.search,
        authorization: new Headers(init?.headers).get('Authorization'),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return jsonResponse(url.pathname === newest.path
        ? newest.responseVariants.emptyLane
        : undo.responseVariants.nothingToRemove);
    });
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token-1',
      fetcher: fetcher as unknown as typeof fetch,
    });

    await expect(api.getShowcaseFeedNewest({ category: 'text' })).resolves.toEqual({ newestPostId: null, newestPublishedAt: null });
    await expect(api.undoFeedFeedback(undo.requestVariants.hideCreator as UndoFeedFeedbackRequest))
      .resolves.toEqual({ ok: true, removed: false });

    expect(asked).toEqual([
      { method: 'GET', path: newest.path, query: '?category=text', authorization: null, body: null },
      { method: 'POST', path: undo.path, query: '', authorization: 'Bearer token-1', body: undo.requestVariants.hideCreator },
    ]);
  });

  // Review finding #25: every save body the contract lists is what this
  // client puts on the wire, the one sent while the notice is still telling
  // the saver included, so the web's route and the app read the same fields.
  it('sends each save body the contract lists, exactly as it lists it', async () => {
    const endpoint = contract.endpoints.saveShowcasePost as ContractEndpoint & { requestVariants?: Record<string, unknown> };
    const bodies = Object.entries({ request: endpoint.request, ...endpoint.requestVariants });
    expect(bodies.some(([, body]) => (body as { creatorSeesSaver?: unknown }).creatorSeesSaver === true)).toBe(true);
    expect(bodies.some(([, body]) => (body as { saverNotYetTold?: unknown }).saverNotYetTold === true)).toBe(true);

    for (const [name, body] of bodies) {
      const sent: Array<{ method: string; path: string; body: unknown }> = [];
      const api = createApiClient({
        baseUrl: 'https://magicbooklet.test',
        getAccessToken: async () => 'token-1',
        fetcher: (async (input: RequestInfo | URL, init?: RequestInit) => {
          sent.push({
            method: (init?.method ?? 'GET').toUpperCase(),
            path: new URL(String(input)).pathname,
            body: JSON.parse(String(init?.body)),
          });
          return jsonResponse(endpoint.response);
        }) as typeof fetch,
      });
      const { postId, ...options } = body as { postId: string } & SaveShowcasePostOptions;

      await expect(api.saveShowcasePost(postId, options), name).resolves.toEqual(endpoint.response);
      expect(sent, name).toEqual([{ method: endpoint.method, path: endpoint.path, body }]);
    }
  });

  it('sends auth for mobile showcase share calls so social notifications can identify the actor', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      expect(url.pathname).toBe('/api/showcase/share');
      expect(init?.headers).toBeInstanceOf(Headers);
      expect((init?.headers as Headers).get('Authorization')).toBe('Bearer token-1');
      return jsonResponse(contract.endpoints.shareShowcasePost.response);
    });
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token-1',
      fetcher: fetcher as unknown as typeof fetch,
    });

    await expect(api.shareShowcasePost('post-1', { sourceSurface: 'showcase-reel' }))
      .resolves.toEqual(contract.endpoints.shareShowcasePost.response);
  });

  it('records a share visit with the surface the link carried, and reads the resolver\'s 404 as an API error', async () => {
    const visit = mobileApiContract.endpoints.recordShareVisit;
    const resolve = mobileApiContract.endpoints.resolveShowcasePost;
    const asked: Array<{ method: string; path: string; body: unknown }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      asked.push({ method: (init?.method ?? 'GET').toUpperCase(), path: url.pathname, body: init?.body ? JSON.parse(String(init.body)) : null });
      return url.pathname === visit.path
        ? jsonResponse(visit.response)
        : jsonResponse(resolve.errors.notFound.response, resolve.errors.notFound.status);
    });
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token-1',
      fetcher: fetcher as unknown as typeof fetch,
    });

    // A newer app's surface goes out as the link carried it; the server counts
    // one it does not know as the detail page, so the app never maps it.
    await expect(api.recordShareVisit('post-1', visit.requestVariants.unknownSurface.sourceSurface))
      .resolves.toEqual(visit.response);
    await expect(api.resolveShowcasePost('gen/1')).rejects.toMatchObject({
      status: resolve.errors.notFound.status,
      message: resolve.errors.notFound.response.error,
    });

    expect(asked).toEqual([
      { method: 'POST', path: visit.path, body: visit.requestVariants.unknownSurface },
      { method: 'GET', path: '/api/showcase/posts/gen%2F1/resolve', body: null },
    ]);
  });
});

 it('keeps uploaded-media redirects optional-auth, and lets only a public post\'s be kept, by the device alone', () => {
  const media = mobileApiContract.endpoints.readPostMedia;
  expect(media).toMatchObject({
    path: '/api/media', auth: 'optional', status: 302, cacheControl: 'private, no-store',
  });
  // Media anyone may read right now: the player's own cache may keep the
  // redirect for a while, a shared cache never.
  expect(media.responseVariants.publicPost).toMatchObject({ status: 302, headers: { Vary: media.headers.Vary } });
  expect(media.responseVariants.publicPost.cacheControl).toMatch(/^private, max-age=\d+$/);
});

it.each(['getImageGeneration', 'getVideoGeneration', 'getMotionGeneration'] as const)(
  '%s preserves the retryable output-pending response', async (operation) => {
    const response = mobileApiContract.endpoints[operation].responseVariants.outputPending;
    const api = createApiClient({
      baseUrl: 'https://example.test',
      getAccessToken: async () => 'test-token',
      fetcher: vi.fn(async () => jsonResponse(response)),
    });
    const result = await api[operation]('prediction-pending');
    expect(result).toEqual(response);
    expect(result.status).toBe('processing');
    expect(result.output).toBeNull();
  },
);

it.each(['getVideoGeneration', 'getMotionGeneration'] as const)(
  '%s keeps polling while the durable import is pending', async (operation) => {
    const response = mobileApiContract.endpoints[operation].responseVariants.importPending;
    const api = createApiClient({
      baseUrl: 'https://example.test',
      getAccessToken: async () => 'test-token',
      fetcher: vi.fn(async () => jsonResponse(response)),
    });
    const result = await api[operation]('prediction-importing');
    expect(result).toEqual(response);
    expect(result.status).toBe('processing');
    expect(result.output).toBeNull();
    expect(result.timing).toMatchObject({ appStatus: 'processing' });
  },
);

// An unreadable provider creation receipt uses the existing held-start contract.
it.each(['submissionPending', 'submissionUnconfirmed'] as const)('retains %s for same-key recovery', async (variant) => {
  const pending = mobileApiContract.endpoints.startImageGeneration.errors[variant];
  const api = createApiClient({
    baseUrl: 'https://example.test',
    getAccessToken: async () => 'test-token',
    fetcher: vi.fn(async () => new Response(JSON.stringify(pending.response), {
      status: pending.status, headers: { 'Content-Type': 'application/json' },
    })),
  });
  const error = await api.startImageGeneration({model:'nano-banana-2',prompt:'A ceramic bowl.'}).catch((error:unknown)=>error);
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({status:409,details:pending.response});
  expect(isAmbiguousGenerationStartFailure(error)).toBe(true);
});

// A run starts on POST /api/generations with the price its quote showed (`expectedCostCredits`).
// The server charges its own price up to that one and refuses, before anything is held, a start
// it prices above it or a price in no whole credits: both refusals are final, and the creator
// prices the run again.
it('sends the start the fixture documents, with its quote’s price, and reads the answers it pins', async () => {
  const endpoint = mobileApiContract.endpoints.startGeneration;
  expect(endpoint.request.expectedCostCredits).toBe(mobileApiContract.endpoints.quoteGenerationModel.response.costCredits);
  const answering = (status: number, body: unknown) => {
    const asked: Array<{ method: string; path: string; key: string | null; body: unknown }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      asked.push({
        method: (init?.method ?? 'GET').toUpperCase(),
        path: new URL(String(input)).pathname,
        key: new Headers(init?.headers).get('Idempotency-Key'),
        body: JSON.parse(String(init?.body)),
      });
      return jsonResponse(body, status);
    });
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token-1',
      clientInfo: { appVersion: '1.0.0', apiVersion: 1, catalogSchemaVersion: 2 },
      fetcher: fetcher as unknown as typeof fetch,
    });
    return { start: () => api.startGeneration!(endpoint.request as CatalogGenerationRequest, 'image:contract-1'), asked };
  };

  const accepted = answering(200, endpoint.response);
  await expect(accepted.start()).resolves.toEqual(endpoint.response);
  expect(accepted.asked).toEqual([{ method: endpoint.method, path: endpoint.path, key: 'image:contract-1', body: endpoint.request }]);

  for (const refusal of Object.values(endpoint.errors)) {
    const error = await answering(refusal.status, refusal.response).start().catch((caught: unknown) => caught);
    expect(error).toMatchObject({ status: refusal.status, message: refusal.response.error, details: refusal.response });
    expect(isAmbiguousGenerationStartFailure(error)).toBe(false);
    expect(generationStartRefusalCode(error)).toBe(refusal.response.code);
  }
});


// Owner, 2026-12-03: a run started from a remix names the post the remix was opened from
// (`sourcePostId`), and an original shared by link starts for that post id alone. A refusal is
// final, never taken for a lost answer, and the app says the server's own sentence.
it('sends the post a remix was opened from with its start, and reads the refusal the fixture pins', async () => {
  const endpoint = mobileApiContract.endpoints.startGeneration;
  const shared = endpoint.sharedByLink;
  const { sourcePostId, ...run } = shared.request;
  // What the creator adds to a remix's run, and what it leaves off any other.
  expect(remixSourcePostField(run.sourceGenerationId, sourcePostId)).toEqual({ sourcePostId });
  expect(remixSourcePostField(endpoint.request.sourceGenerationId, sourcePostId)).toEqual({});

  const asked: unknown[] = [];
  const answering = (status: number, body: unknown) => createApiClient({
    baseUrl: 'https://magicbooklet.test',
    getAccessToken: async () => 'token-1',
    clientInfo: { appVersion: '1.0.0', apiVersion: 1, catalogSchemaVersion: 2 },
    fetcher: vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      asked.push(JSON.parse(String(init?.body)));
      return jsonResponse(body, status);
    }) as unknown as typeof fetch,
  });
  const request = { ...run, ...remixSourcePostField(run.sourceGenerationId, sourcePostId) } as CatalogGenerationRequest;

  await expect(answering(200, endpoint.response).startGeneration!(request, 'image:contract-2')).resolves.toEqual(endpoint.response);
  expect(asked).toEqual([shared.request]);

  const error = await answering(shared.refused.status, shared.refused.response)
    .startGeneration!(request, 'image:contract-3').catch((caught: unknown) => caught);
  expect(error).toMatchObject({ status: shared.refused.status, message: shared.refused.response.error });
  expect(isAmbiguousGenerationStartFailure(error)).toBe(false);
  expect(generationStartRefusalCode(error)).toBe(shared.refused.response.code);

  for (const key of ['startImageGeneration', 'startVideoGeneration', 'startMotionGeneration'] as const) {
    expect(mobileApiContract.endpoints[key].sharedByLink.startsOn).toBe('startGeneration');
  }
});

it.each(['updateProfile', 'validateProfile'] as const)('preserves %s invalid-payload errors', async (operation) => {
  const failure = mobileApiContract.profileInvalidPayload;
  expect(failure.operations).toContain(operation);
  const api = createApiClient({
    baseUrl: 'https://magicbooklet.test',
    getAccessToken: async () => 'token-1',
    fetcher: vi.fn(async () => jsonResponse(failure.response, failure.status)) as unknown as typeof fetch,
  });
  await expect(api[operation]({ displayName: 'Creator One' })).rejects.toMatchObject({
    status: failure.status, message: failure.response.error, details: failure.response,
  });
});

// The app reads a 409 as the handle's only when it names the field.
it.each(['updateProfile', 'validateProfile'] as const)('reads a taken handle from %s on the handle', async (operation) => {
  const failure = mobileApiContract.profileUsernameTaken;
  expect(failure.operations).toContain(operation);
  const api = createApiClient({
    baseUrl: 'https://magicbooklet.test',
    getAccessToken: async () => 'token-1',
    fetcher: vi.fn(async () => jsonResponse(failure.response, failure.status)) as unknown as typeof fetch,
  });
  const error = await api[operation]({ username: 'creator', displayName: 'Creator One' }).catch((caught: unknown) => caught);
  expect(error).toMatchObject({ status: failure.status, message: failure.response.error, details: failure.response });
  expect(readUsernameRejection(error)).toBe(failure.response.fieldErrors.username);
});


it.each(mobileApiContract.socialInputErrors)('preserves $operation input failures as client errors', async (failure) => {
  const operation = [...successCases, ...extendedOperationCases].find(item => item.key === failure.operation);
  expect(operation).toBeDefined();
  const fetcher = vi.fn(async () => jsonResponse(failure.response, failure.status));
  const api = createApiClient({
    baseUrl: 'https://magicbooklet.test', getAccessToken: async () => 'token-1',
    fetcher: fetcher as unknown as typeof fetch,
  });
  await expect(operation!.call(api)).rejects.toMatchObject({
    status: failure.status, message: failure.response.error, details: failure.response,
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each(mobileApiContract.profileRequestTooLarge.operations)('preserves %s request-size errors', async (name) => {
  const failure = mobileApiContract.profileRequestTooLarge;
  const operation = [...successCases, ...extendedOperationCases].find(item => item.key === name);
  expect(operation).toBeDefined();
  const fetcher = vi.fn(async () => jsonResponse(failure.response, failure.status));
  const api = createApiClient({
    baseUrl: 'https://magicbooklet.test', getAccessToken: async () => 'token-1',
    fetcher: fetcher as unknown as typeof fetch,
  });
  await expect(operation!.call(api)).rejects.toMatchObject({
    status: failure.status, message: failure.response.error, details: failure.response,
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

describe('the shared answers the pricing and invite screens read', () => {
  it("reads the program's terms from the visit answer, and none while no program runs (03-7)", async () => {
    const endpoint = contract.endpoints.recordReferralVisit as unknown as ContractEndpoint & {
      response: { program: unknown };
      responseVariants: { programUnavailable: { program: unknown } };
    };
    const visit = await clientForEndpoint('recordReferralVisit').recordReferralVisit({ code: 'CREATOR1', source: 'mobile' });
    expect(readReferralProgram(visit.program)).toEqual(endpoint.response.program);
    expect(readReferralProgram(endpoint.responseVariants.programUnavailable.program)).toBeNull();
  });

  // Owner, 2026-11-11: a code typed at sign-up goes with the visit the phone
  // holds, for the server to tell the same invite from another (#766 review).
  it('sends a typed code in the request the shared fixture pins', async () => {
    const endpoint = contract.endpoints.recordReferralVisit as unknown as ContractEndpoint & {
      requestVariants: { typedCode: { code: string; visitToken: string } };
    };
    const typed = endpoint.requestVariants.typedCode;
    const bodies: unknown[] = [];
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return jsonResponse(endpoint.response);
    });
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => null,
      fetcher: fetcher as unknown as typeof fetch,
    });
    const values = new Map<string, string>([['magicbooklet.referral.pending.v1', JSON.stringify({
      code: 'creator1',
      capturedAt: new Date().toISOString(),
      kind: 'invite',
      visitToken: typed.visitToken,
      expiresAt: '2099-01-01T00:00:00.000Z',
    })]]);
    const storage = {
      getItem: async (key: string) => values.get(key) ?? null,
      setItem: async (key: string, value: string) => { values.set(key, value); },
      removeItem: async (key: string) => { values.delete(key); },
    };

    await capturePendingReferral(api, ` ${typed.code.toLowerCase()} `, { storage, kind: 'code' });
    expect(bodies).toEqual([typed]);
  });

  // The Credit History screen starts over from the newest page on a 400 for an
  // older one, rather than asking again with a cursor the server refused (D6).
  it('surfaces a refused credit history cursor as the 400 the screen starts over on', async () => {
    const refused = mobileApiContract.endpoints.getCreditHistory.errors.invalidCursor;
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      expect(new URL(String(input)).searchParams.get('cursor')).toBe('cursor-from-an-older-deploy');
      return jsonResponse(refused.response, refused.status);
    });
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token-1',
      fetcher: fetcher as unknown as typeof fetch,
    });

    const error = await api.getCreditHistory({ cursor: 'cursor-from-an-older-deploy', limit: 30 }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 400, code: 'INVALID_CURSOR', message: refused.response.error });
  });

  it('reports the restore example: the settled purchase and the one it skipped (03-10)', async () => {
    const restore = await clientForEndpoint('mobileCommerceRestore').restoreMobilePurchases();
    expect(restore.skipped).toEqual([
      { transactionId: 'GPA.3301-2207-4419-55021', productId: 'magicbooklet.credits.starter', reason: 'transaction_conflict' },
    ]);
    expect(restoreLandedPurchase(restore, 0)).toBe(true);
    expect(describeRestoreOutcome(restore)).toEqual({
      tone: 'success',
      title: 'Missing credits added',
      body: '1 purchase was added to your balance. 1 purchase (Starter) is already on file for another '
        + 'Magic Booklet account, so it was not added here.',
    });
  });

  // Max review of PR 1156: neither fixture suite read the entries for a post of several
  // creations, and no read example carried `mediaItems[n].creation`.
  it('reads and sends a post of several creations as the contract has it', async () => {
    const several = mobileApiContract.endpoints.createPost.severalCreations;
    const form = buildPostTogetherFormData({
      generationIds: JSON.parse(several.request.generationIds) as string[],
      title: several.request.title,
      story: '',
      visibility: 'public',
      isNsfw: false,
    });
    expect(Object.fromEntries((form as unknown as { entries(): Iterable<[string, string]> }).entries())).toEqual(several.request);

    // A read: each media item names its creation, and one whose creation is gone names none.
    const media = several.mediaItems as unknown as ShowcaseMediaItem[];
    expect(holdsCreations(media)).toBe(true);
    expect(creationInView(media, 1)).toEqual(several.mediaItems[1].creation);
    expect(creationInView(media, 2)).toBeNull();

    // A project reads as a post of one item, so an app that knows nothing of projects draws an
    // ordinary post, with no rail of creations.
    const project = mobileApiContract.endpoints.createPost.project;
    expect(holdsCreations(project.mediaItems as unknown as ShowcaseMediaItem[])).toBe(false);
    expect(projectOfMedia(project.mediaItems)).toEqual({ shotCount: 2, hasFinalCut: true });

    // The composer's read of the chosen creations.
    const draft = mobileApiContract.endpoints.getPostCreationDraft.response;
    expect(draft.items.map((item) => creationItemLabel(item.creation).name)).toEqual(['Kling 4.0', 'Nano Banana 2.0']);
    expect(draft.isNsfw).toBe(false);

    // Remix names the post and the creation in view.
    const inView = mobileApiContract.endpoints.remixShowcasePost.creationInView;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body))).toEqual(inView.request);
      return jsonResponse(inView.response, 200);
    });
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token-1',
      fetcher: fetcher as unknown as typeof fetch,
    });
    await expect(api.remixShowcasePost(inView.request.postId, inView.request.generationId)).resolves.toMatchObject(inView.response);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
