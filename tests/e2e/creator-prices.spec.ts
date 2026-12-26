import { expect, test, type Page } from '@playwright/test';

/**
 * Prices and affordability on the video creator (PR 2 of the redesign, owner 2026-10-28),
 * for the E2E account, which holds 25 credits:
 * - every option of the settings is priced, its total alone (in amber past the balance), and Top up takes
 *   Generate's place for a run past it;
 * - the model list prices every model at this run's settings, in the catalog's places whatever the balance;
 * - a picked model opens on this run's settings where it offers them;
 * - a remix the balance cannot cover stays on its original's model and settings, with
 *   Top up in Generate's place (owner, 2026-11-01);
 * - a balance short of every video is sold credits on the page, as any short balance is
 *   (owner, 2026-11-02), never offered an image instead.
 *
 * Offline nothing can be priced, so both quote routes are answered here, at production's
 * prices for Seedance 2 Mini (release mini-default-video-20261028).
 */

const COLD_PAGE = { timeout: 45_000 };
const PROMPT = 'A paper boat drifting across a sunlit pond, gentle ripples, soft morning light, slow push-in.';
const MINI_PER_LENGTH: Record<number, number> = { 4: 16, 5: 19, 6: 23, 7: 27, 8: 31, 9: 35, 10: 38, 11: 42, 12: 46, 13: 50, 14: 54, 15: 57 };

type Run = { kind?: string; modelId?: string; catalogRevision?: string; settings?: Record<string, unknown> };
type Prices = (run: Run) => number;

/** Production's Mini; Grok Imagine Video at 7; Seedance 2.5 at 28 a second; every other video at 14 a second. */
const pricesNearProduction: Prices = (run) => {
  const seconds = Number(run.settings?.duration ?? 5);
  if (run.kind === 'image') return run.modelId === 'z-image' ? 1 : 8;
  if (run.modelId === 'seedance-2-mini') return run.settings?.resolution === '720p' ? 41 : MINI_PER_LENGTH[seconds] ?? 4 * seconds;
  if (run.modelId === 'grok-imagine-video') return 7;
  if (run.modelId === 'seedance-2-5') return 28 * seconds;
  return 14 * seconds;
};

/** Both quote routes, answered by `prices`: the run's own price, and a price list's. */
async function answerQuotes(page: Page, prices: Prices) {
  const quote = (run: Run) => ({
    modelId: run.modelId ?? 'unknown',
    catalogRevision: run.catalogRevision ?? 'unknown',
    normalizedSettings: run.settings ?? {},
    costCredits: prices(run),
  });
  await page.route('**/api/generation-models/quote', (route) => route.fulfill({ json: quote(route.request().postDataJSON() as Run) }));
  await page.route('**/api/generation-models/quotes', (route) => {
    const { quotes } = route.request().postDataJSON() as { quotes: Run[] };
    return route.fulfill({ json: { quotes: quotes.map((run) => ({ ok: true, quote: quote(run) })) } });
  });
}

async function signIn(page: Page) {
  await page.context().addCookies([{ name: 'e2e-auth', value: 'workflow-user', url: 'http://127.0.0.1:3100' }]);
}

/** "intense": a Seedance 2.5 run of 140 credits at 5 s, past the account's 25. */
const INTENSE_REMIX_PATH = '/create-video?remix=gen-intense&remixPost=post-intense';
/** The pricing page its packs offer: Pricing, told the remix to come back to. */
const INTENSE_TOP_UP_PATH = `/pricing?returnTo=${encodeURIComponent(INTENSE_REMIX_PATH)}`;

async function answerIntenseRemix(page: Page) {
  await page.route('**/api/remix-source**', (route) => route.fulfill({
    json: {
      generation: { id: 'gen-intense', title: 'intense', prompt: PROMPT, category: 'video', model: 'seedance-2-5' },
      result: { mediaType: 'video', url: 'https://example.com/intense.mp4' },
      inputs: { video: { referenceMode: 'frames', startFrame: null, endFrame: null, elements: [], referenceVideos: [], referenceAudios: [] } },
      workflowSettings: { model: 'seedance-2-5', aspectRatio: '9:16', resolution: '480p', duration: 5, sound: false },
      restoreIssues: [],
    },
  }));
}

function settingsChip(page: Page) {
  return page.getByRole('button', { name: /^Generation settings: / });
}

test('every setting and every model is priced against the balance, and a picked model keeps the run\'s settings', async ({ page }) => {
  await signIn(page);
  await answerQuotes(page, pricesNearProduction);

  await page.goto('/create-video', COLD_PAGE);
  // The prompt box takes in what was typed before the page's script ran. Generate shows the server's
  // price from the first paint, held: only the page's script enables it, once the page has hydrated and
  // its own quote is in, which is all it proves here (this creator refuses an empty prompt only when
  // Generate is pressed), and by then the prompt box has taken in what was typed. Pressed before that,
  // the settings chip did nothing.
  await page.getByRole('textbox', { name: 'Prompt' }).fill(PROMPT);
  await expect(page.getByRole('button', { name: 'Generate · 19 credits' })).toBeEnabled(COLD_PAGE);
  const note = page.locator('[data-creator-bar-note]');
  await expect(note).toContainText('Balance 25');
  await expect(note).toContainText('Leaves 6');
  await expect(settingsChip(page)).toHaveAccessibleName('Generation settings: 480P · 16:9 · 5s · Sound off');

  await settingsChip(page).click();
  const settings = page.getByRole('dialog', { name: 'Generation settings' });
  await expect(settings.getByRole('radio', { name: '6s, 23 credits' })).toBeVisible();
  await expect(settings.getByRole('radio', { name: '8s, 31 credits, 6 more than your balance' })).toHaveText(/31$/);
  await expect(settings).toContainText('This run 19 credits · leaves 6');
  await expect(settings).toContainText('Same price for each');

  // A run past the balance can still be set up; Top up stands in Generate's place.
  await settings.getByRole('radio', { name: /^8s/ }).click();
  await expect(page.getByRole('button', { name: /Top Up Credits/ })).toBeVisible();
  await expect(settings).toContainText('This run 31 credits · 6 more than your balance');
  await settings.getByRole('radio', { name: /^5s/ }).click();
  await settings.getByRole('radio', { name: '9:16' }).click();
  await settings.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('button', { name: 'Generate · 19 credits' })).toBeEnabled();

  await page.locator('button[aria-haspopup="listbox"]').click();
  const recommended = page.getByRole('group', { name: 'Recommended' });
  await expect(recommended.getByRole('option', { name: /^Seedance 2 Mini/ })).toContainText('19 credits480P · 5s');
  await expect(recommended.getByRole('option', { name: /^Seedance 2\.5(?! Flash)/ })).toContainText('140 credits480P · 5s', COLD_PAGE);

  // Grok Imagine Video has a newer version, so it is folded away until the creator asks.
  const grok = page.getByRole('listbox', { name: 'Older versions' }).getByRole('option', { name: /^Grok Imagine Video/ });
  await expect(grok).toHaveCount(0);
  await page.getByRole('button', { name: /^Older versions/ }).click();
  await expect(grok).toContainText('7 credits480P · 6s', COLD_PAGE);
  await grok.click();
  // The ratio carries over; the length becomes the nearest the model makes (Grok's start at 6s).
  await expect(settingsChip(page)).toHaveAccessibleName(/^Generation settings: 480P · 9:16 · 6s/);
  await expect(page.getByRole('button', { name: 'Generate · 7 credits' })).toBeEnabled();
  await expect(page.getByRole('textbox', { name: 'Prompt' })).toHaveValue(PROMPT);
});

test('a remix the balance cannot cover stays on its original, with Top up in Generate\'s place', async ({ page }) => {
  await signIn(page);
  await answerQuotes(page, pricesNearProduction);
  await answerIntenseRemix(page);

  // Every run the page asks a price list for: a remix weighed against other models asks for theirs.
  const listed: Run[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/generation-models/quotes') {
      listed.push(...(request.postDataJSON() as { quotes: Run[] }).quotes);
    }
  });

  await page.goto(INTENSE_REMIX_PATH, COLD_PAGE);

  await expect(page.getByText('Settings pre-filled from "intense".')).toBeVisible(COLD_PAGE);
  await expect(page.getByRole('button', { name: /Top Up Credits/ })).toBeVisible(COLD_PAGE);
  await expect(page.locator('[data-creator-bar-status]')).toContainText('This run costs 140 credits but you only have 25.');
  // The settings' options are priced by a price list, so once one is read as past the balance, a
  // list has been asked and answered. The fitting this replaced moved a short remix within a second of
  // its price: by the end of this wait it would have asked for other models and moved.
  await settingsChip(page).click();
  await expect(page.getByRole('dialog', { name: 'Generation settings' }).getByRole('radio', { name: /more than your balance$/ }).first()).toBeVisible(COLD_PAGE);
  await page.waitForTimeout(3_000);
  expect([...new Set(listed.filter((run) => run.kind === 'video').map((run) => run.modelId))]).toEqual(['seedance-2-5']);
  await expect(settingsChip(page)).toHaveAccessibleName('Generation settings: 480P · 9:16 · 5s · Sound off');
  await expect(page.locator('button[aria-haspopup="listbox"]')).toContainText('Seedance 2.5');
  await expect(page.getByRole('button', { name: /Top Up Credits/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Generate · / })).toHaveCount(0);
  await expect(page.getByText(/Fitted to your/)).toHaveCount(0);
});

// Kie's draft mode (owner, 2026-12-16; ugc-mobile/lib/seedance-preview): Seedance 2.5 offers Preview after its
// final resolutions, priced as 480p, and says what it is once chosen.
test('Seedance 2.5 offers Preview last, priced as 480p, and says what it is', async ({ page }) => {
  await signIn(page);
  await answerQuotes(page, pricesNearProduction);
  await answerIntenseRemix(page);

  await page.goto(INTENSE_REMIX_PATH, COLD_PAGE);
  await expect(page.getByText('Settings pre-filled from "intense".')).toBeVisible(COLD_PAGE);
  await settingsChip(page).click();
  const settings = page.getByRole('dialog', { name: 'Generation settings' });
  const preview = settings.getByRole('radio', { name: /^Preview, 140 credits/ });
  await expect(preview).toBeVisible(COLD_PAGE);
  const resolutions = await settings.getByRole('radio', { name: /^(480p|720p|1080p|4k|Preview), / }).evaluateAll(
    (radios) => radios.map((radio) => (radio.getAttribute('aria-label') ?? radio.textContent ?? '').split(',')[0]),
  );
  expect(resolutions).toEqual(['480p', '720p', '1080p', '4k', 'Preview']);
  await expect(settings).not.toContainText('A quick 480p take');

  await preview.click();
  await expect(settings).toContainText('A quick 480p take you can finish in 1080p or 4K within 7 days.');
  await settings.getByRole('button', { name: 'Done' }).click();
  await expect(settingsChip(page)).toHaveAccessibleName('Generation settings: Preview · 9:16 · 5s · Sound off');
});

// Kling 4.5 Preview's (owner, 2026-12-26) is finished at 1080p alone, for longer, and says so.
test('Kling 4.5 offers Preview last at the 480p price, in its own words', async ({ page }) => {
  await signIn(page);
  await answerQuotes(page, (run) => Math.ceil((run.settings?.resolution === '1080p' ? 44.2 : 11.8) * Number(run.settings?.duration ?? 5)));

  await page.goto('/create-video?model=kling-4.5-preview', COLD_PAGE);
  await page.getByRole('textbox', { name: 'Prompt' }).fill(PROMPT);
  // The page's own quote is in, so its script runs and the chip can be pressed.
  await expect(page.getByRole('button', { name: /^(Top Up Credits|Generate · 59)/ })).toBeEnabled(COLD_PAGE);
  await settingsChip(page).click();
  const settings = page.getByRole('dialog', { name: 'Generation settings' });
  const preview = settings.getByRole('radio', { name: /^Preview, 59 credits/ });
  await expect(preview).toBeVisible(COLD_PAGE);
  const resolutions = await settings.getByRole('radio', { name: /^(480p|1080p|Preview), / }).evaluateAll(
    (radios) => radios.map((radio) => (radio.getAttribute('aria-label') ?? radio.textContent ?? '').split(',')[0]),
  );
  expect(resolutions).toEqual(['480p', '1080p', 'Preview']);

  await preview.click();
  await expect(settings).toContainText('A quick 480p take you can finish in 1080p within 14 days.');
  await settings.getByRole('button', { name: 'Done' }).click();
  await expect(settingsChip(page)).toHaveAccessibleName(/^Generation settings: Preview · 16:9 · 5s/);
});

// A remix keeps no draft, so the pricing page its packs offer is told the remix, and Pricing's way
// back opens it again on its original (2026-11-02). Pricing's first request compiles it.
test('a remix\'s packs lead to Pricing and back to the remix', async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page);
  await answerQuotes(page, pricesNearProduction);
  await answerIntenseRemix(page);

  await page.goto(INTENSE_REMIX_PATH, COLD_PAGE);
  await expect(page.getByText('Settings pre-filled from "intense".')).toBeVisible(COLD_PAGE);
  await page.getByRole('button', { name: /Top Up Credits/ }).click();
  // The packs load the first time they are asked for.
  const sheet = page.getByRole('dialog', { name: 'Top up credits' });
  await expect(sheet).toBeVisible(COLD_PAGE);
  await sheet.getByRole('link', { name: 'See every pack' }).click();

  await expect(page).toHaveURL(INTENSE_TOP_UP_PATH, COLD_PAGE);
  // The exchange rates' line is drawn by the page's script alone: the press below reaches React. Its
  // words since #836 say when the rates were read ("Rates updated Nov 17, 2026, 5:32 AM").
  await expect(page.getByText(/^(Updating FX\.\.\.|FX unavailable|Rates updated .+)$/)).toBeVisible(COLD_PAGE);
  await page.getByRole('link', { name: 'Back to your remix' }).click();

  await expect(page).toHaveURL(INTENSE_REMIX_PATH, COLD_PAGE);
  await expect(page.getByText('Settings pre-filled from "intense".')).toBeVisible(COLD_PAGE);
  await expect(page.locator('button[aria-haspopup="listbox"]')).toContainText('Seedance 2.5', COLD_PAGE);
  await expect(page.getByRole('button', { name: /Top Up Credits/ })).toBeVisible(COLD_PAGE);
});

test('a balance short of every video is sold credits on the page, never an image instead', async ({ page }) => {
  await signIn(page);
  // Every video costs more than the 25 credits; an image costs 1 on Z-Image.
  await answerQuotes(page, (run) => (run.kind === 'image' ? pricesNearProduction(run) : 30 + pricesNearProduction(run)));

  await page.goto('/create-video', COLD_PAGE);
  const topUp = page.getByRole('button', { name: /Top Up Credits/ });
  await expect(topUp).toBeVisible(COLD_PAGE);
  await page.getByRole('textbox', { name: 'Prompt' }).fill(PROMPT);
  await expect(page.getByRole('link', { name: /Make an image instead/ })).toHaveCount(0);
  await expect(page.getByText(/enough for images/)).toHaveCount(0);

  // The packs open over the page, which keeps the prompt; Escape puts them away.
  await topUp.click();
  const sheet = page.getByRole('dialog', { name: 'Top up credits' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('list', { name: 'Credit packs' }).getByRole('button')).toHaveCount(3);
  await expect(sheet.getByRole('button', { name: /covers this run$/ })).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Prompt' })).toHaveValue(PROMPT);
  await expect(page).toHaveURL(/\/create-video/);
});
