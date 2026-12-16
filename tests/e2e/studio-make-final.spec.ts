import { expect, test, type Route } from '@playwright/test';

// Make final on a Seedance 2.5 preview in Studio (owner, 2026-12-16: Kie's draft mode, named
// Preview; ugc-mobile/lib/seedance-preview). The details of a preview offer its finish at 1080p
// and 4K at the server's prices, and a press starts the chosen one at the price it showed. Studio
// reads its data from the browser, so page.route answers each request; nothing here reads Supabase
// on the server, and nothing reaches Kie.

const COLD_PAGE = { timeout: 45_000 };
test.describe.configure({ timeout: 120_000 });

const HOUR = 60 * 60 * 1000;
const PREVIEW = {
  id: 'gen-e2e-seedance-preview',
  output_url: 'https://cdn.example.com/e2e/lighthouse-preview.mp4',
  status: 'succeeded',
  created_at: new Date(Date.now() - 2 * HOUR).toISOString(),
  completed_at: new Date(Date.now() - 2 * HOUR + 90_000).toISOString(),
  duration: 5,
  cost: 140,
  category: 'video',
  model: 'seedance-2-5',
  title: 'Lighthouse in a storm',
  description: '',
  prompt: 'A lighthouse in a storm, the camera circling, waves breaking over the rocks.',
  origin: 'creation',
  input_media: [],
  paywallPrefill: null,
  linked_post_id: null,
  archived_at: null,
  seedance_preview: true,
};

const OFFER = {
  generationId: PREVIEW.id,
  state: 'open',
  closesAt: new Date(Date.now() - 2 * HOUR + 7 * 24 * HOUR - 30 * 60 * 1000).toISOString(),
  catalogRevision: 'catalog-e2e',
  options: [
    { resolution: '1080p', label: '1080p', costCredits: 790 },
    { resolution: '4k', label: '4K', costCredits: 1255 },
  ],
};

const PROFILE = {
  id: 'workflow-user',
  username: 'maya-k',
  suggestedUsername: 'maya-k',
  displayName: 'Maya K',
  bio: null,
  avatarUrl: null,
  coverUrl: null,
  websiteUrl: null,
  twitterHandle: null,
  instagramHandle: null,
  tiktokHandle: null,
  location: null,
};

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

test.beforeEach(async ({ context, page }) => {
  await context.addCookies([
    // The bypass only accepts this exact value (see src/lib/e2e-auth.ts).
    { name: 'e2e-auth', value: 'workflow-user', url: 'http://127.0.0.1:3100' },
  ]);
  await page.route('**/api/source-tools**', (route) => json(route, { tools: [] }));
  await page.route('**/api/profile', (route) => json(route, PROFILE));
  await page.route('**/api/posts?**', (route) => json(route, { posts: [] }));
  await page.route('**/api/generations?**', (route) => json(route, { generations: [PREVIEW] }));
});

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test("a preview's details offer Make final at the server's prices and start the finish at the price shown", async ({ page }, testInfo) => {
  const started: Array<{ body: unknown; key: string | null }> = [];
  await page.route(`**/api/generations/${PREVIEW.id}/finish`, (route) => {
    if (route.request().method() === 'GET') return json(route, OFFER);
    started.push({ body: route.request().postDataJSON(), key: route.request().headers()['idempotency-key'] ?? null });
    return json(route, {
      success: true,
      predictionId: 'prediction-e2e-finish',
      generationId: 'gen-e2e-finish',
      status: 'processing',
      cost: 1255,
      catalogRevision: 'catalog-e2e',
      modelId: 'seedance-2-5',
    });
  });

  await page.goto('/creations', COLD_PAGE);
  const details = page.getByTestId(`creation-card-${PREVIEW.id}`).getByRole('button', { name: 'Details', exact: true });
  await expect(details).toBeEnabled(COLD_PAGE);
  await details.click();
  const preview = page.getByRole('dialog', { name: PREVIEW.title });
  await expect(preview).toBeVisible();

  const makeFinal = preview.getByRole('region', { name: 'Make final' });
  await expect(makeFinal.getByRole('button', { name: '1080p · 790 credits' })).toBeVisible(COLD_PAGE);
  await expect(makeFinal.getByRole('button', { name: '4K · 1,255 credits' })).toBeVisible();
  await expect(makeFinal).toContainText('Finish within 6 days');
  await page.screenshot({ path: testInfo.outputPath('studio-make-final.png') });

  await makeFinal.getByRole('button', { name: '4K · 1,255 credits' }).click();
  // A started finish closes the details as Close does, leaving the preview's entry for Studio's own;
  // the new run joins the list from Studio's next read.
  await expect(preview).toBeHidden(COLD_PAGE);
  await expect(page).toHaveURL(/\/creations$/);
  expect(started).toEqual([{ body: { resolution: '4k', expectedCostCredits: 1255 }, key: expect.any(String) }]);
});

test('a creation that is no preview offers no Make final', async ({ page }) => {
  const asked: string[] = [];
  await page.route('**/api/generations/*/finish', (route) => {
    asked.push(route.request().url());
    return json(route, OFFER);
  });
  await page.route('**/api/generations?**', (route) => json(route, {
    generations: [{ ...PREVIEW, seedance_preview: undefined, title: 'A 1080p run' }],
  }));

  await page.goto('/creations', COLD_PAGE);
  const details = page.getByTestId(`creation-card-${PREVIEW.id}`).getByRole('button', { name: 'Details', exact: true });
  await expect(details).toBeEnabled(COLD_PAGE);
  await details.click();
  const preview = page.getByRole('dialog', { name: 'A 1080p run' });
  await expect(preview).toBeVisible();

  await expect(preview.getByRole('region', { name: 'Make final' })).toHaveCount(0);
  expect(asked).toEqual([]);
});
