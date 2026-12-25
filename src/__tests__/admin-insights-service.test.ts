import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import { ADMIN_FEATURES, collectAdminInsights, indiaDaysBetween } from '@/lib/admin-insights-service';

// 10:50 in India on Friday 25 December.
const NOW = new Date('2026-12-25T05:20:00.000Z');
const WEEK_AGO = '2026-12-18T05:20:00.000Z';
const TWO_WEEKS_AGO = '2026-12-11T05:20:00.000Z';

type Answers = {
  figures?: Array<Record<string, unknown>>;
  steps?: Array<Record<string, unknown>>;
  models?: Array<Record<string, unknown>>;
  features?: Array<Record<string, unknown>>;
  foundNothing?: Array<Record<string, unknown>>;
  openedNothing?: Array<Record<string, unknown>>;
  ownAccounts?: Array<Record<string, unknown>>;
  /** When the app was first opened. */
  firstOpen?: string | null;
  /** The read that fails: a function's name, or the table's. */
  broken?: string;
};

function clientWith(answers: Answers = {}) {
  const answer = (name: string, data: unknown) => (
    name === answers.broken ? { data: null, error: new Error(`${name} is down`) } : { data, error: null }
  );
  const rpc = vi.fn(async (name: string, args?: Record<string, unknown>) => answer(name, {
    admin_insights: answers.figures,
    admin_new_account_steps: answers.steps,
    admin_model_usage: answers.models,
    admin_feature_usage: answers.features,
    admin_list_own_accounts: answers.ownAccounts,
    search_query_report: args?.p_order === 'unopened' ? answers.openedNothing : answers.foundNothing,
  }[name] ?? []));
  const events: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const step of ['select', 'eq', 'order', 'limit']) events[step] = vi.fn(() => events);
  events.maybeSingle = vi.fn(async () => answer(
    'onboarding_events',
    answers.firstOpen === null ? null : { created_at: answers.firstOpen ?? TWO_WEEKS_AGO },
  ));
  return { client: { rpc, from: vi.fn(() => events) } as unknown as SupabaseClient, rpc, events };
}

const collect = (answers: Answers = {}, options: Parameters<typeof collectAdminInsights>[1] = {}) => (
  collectAdminInsights(clientWith(answers).client, { now: NOW, ...options })
);

const search = (query: string, counts: Record<string, unknown> = {}) => ({
  query, total_searches: '120', total_zero_result_searches: '30', total_reporting_searches: '60', total_unopened_searches: '18', ...counts,
});

describe('the days a period touches', () => {
  // The period is counted back from this moment, so it opens and closes inside a day.
  it.each([
    [7, 8, '2026-12-18'],
    [30, 31, '2026-11-25'],
    [90, 91, '2026-09-26'],
  ])('are, over %i days, %i of them, the first and the last in part', (length, count, first) => {
    const days = indiaDaysBetween(new Date(NOW.getTime() - length * 86_400_000), NOW);
    expect(days).toHaveLength(count);
    expect(days[0]).toEqual({ day: first, inPart: true });
    expect(days[count - 1]).toEqual({ day: '2026-12-25', inPart: true });
    expect(days.slice(1, -1).filter((day) => day.inPart)).toEqual([]);
  });

  it('are India’s: half past six in the evening in UTC is the next day already', () => {
    const midnight = '2026-12-24T18:30:00.000Z';
    expect(indiaDaysBetween(new Date('2026-12-23T18:30:00.000Z'), new Date(midnight))).toEqual([{ day: '2026-12-24', inPart: false }]);
    expect(indiaDaysBetween(new Date('2026-12-23T18:30:00.000Z'), new Date(Date.parse(midnight) + 1))).toEqual([
      { day: '2026-12-24', inPart: false },
      { day: '2026-12-25', inPart: true },
    ]);
  });
});

describe('collectAdminInsights', () => {
  it('asks every count about the same moments, and leaves our own accounts out unless told not to', async () => {
    const counts = ['admin_insights', 'admin_new_account_steps', 'admin_model_usage', 'admin_feature_usage'];
    const asked = async (includeOwn?: boolean) => {
      const { client, rpc } = clientWith();
      await collectAdminInsights(client, { now: NOW, includeOwn });
      return counts.map((name) => rpc.mock.calls.find(([called]) => called === name)?.[1]);
    };

    const week = { p_since: WEEK_AGO, p_until: NOW.toISOString() };
    expect(await asked()).toEqual(Array(4).fill({ ...week, p_include_own: false }));
    expect(await asked(true)).toEqual(Array(4).fill({ ...week, p_include_own: true }));
  });

  it('asks the search log about as many days as the rest', async () => {
    const { client, rpc } = clientWith();
    await collectAdminInsights(client, { now: NOW, window: '30d' });
    const searches = rpc.mock.calls.filter(([name]) => name === 'search_query_report').map(([, args]) => args);
    expect(searches).toEqual([
      { p_days: 30, p_limit: 10, p_order: 'zero_result' },
      { p_days: 30, p_limit: 10, p_order: 'unopened' },
    ]);
  });

  it('reads this period, the one before and each day apart, and a day without a row as zeros', async () => {
    const insights = await collect({
      figures: [
        { is_previous: true, day: null, new_accounts: '44', creations: '61' },
        // Counts are bigints, which arrive as text.
        { is_previous: false, day: null, new_accounts: '291', new_accounts_app: '210', new_accounts_web: '80', creations: '104', failed_creations: '25' },
        { is_previous: false, day: '2026-12-20', new_accounts: '12', creations: '9', failed_creations: '2' },
      ],
    });

    expect(insights.now).toMatchObject({ newAccounts: 291, newAccountsApp: 210, newAccountsWeb: 80, creations: 104, failedCreations: 25, publicPosts: 0 });
    expect(insights.before).toMatchObject({ newAccounts: 44, creations: 61, failedCreations: 0 });
    expect(insights.days.map((day) => [day.day, day.newAccounts, day.creations])).toEqual([
      ['2026-12-18', 0, 0], ['2026-12-19', 0, 0], ['2026-12-20', 12, 9], ['2026-12-21', 0, 0],
      ['2026-12-22', 0, 0], ['2026-12-23', 0, 0], ['2026-12-24', 0, 0], ['2026-12-25', 0, 0],
    ]);
  });

  // A period from before opening was recorded counts fewer people as active, so it would always read as growth.
  it('compares active accounts only with a period that recorded who opened the app', async () => {
    const comparable = async (firstOpen: string | null) => (await collect({ firstOpen })).activeIsComparable;
    expect(await comparable('2026-12-06T18:40:00.000Z')).toBe(true);
    expect(await comparable(TWO_WEEKS_AGO)).toBe(true);
    expect(await comparable('2026-12-11T05:20:01.000Z')).toBe(false);
    expect(await comparable(null)).toBe(false);

    expect((await collect({ firstOpen: '2026-12-06T18:40:00.000Z' }, { window: '30d' })).activeIsComparable).toBe(false);
  });

  it('finds when opening was first recorded by the oldest one', async () => {
    const { client, events } = clientWith({ firstOpen: '2026-12-06T18:40:00.000Z' });
    expect((await collectAdminInsights(client, { now: NOW })).opensRecordedSince).toBe('2026-12-06T18:40:00.000Z');
    expect(events.eq).toHaveBeenCalledWith('event_name', 'app_opened');
    expect(events.order).toHaveBeenCalledWith('created_at', { ascending: true });
    expect(events.limit).toHaveBeenCalledWith(1);
  });

  it('keeps a model nobody recorded and a wait nobody finished apart from a name and a zero', async () => {
    const { models } = await collect({
      models: [
        { model: 'a-video-model', runs: '104', runs_before: '61', failed: '25', people: '31', credits_spent: '4120', typical_seconds: 212.4 },
        { model: null, runs: '1', runs_before: '0', failed: '1', people: '1', credits_spent: '0', typical_seconds: null },
      ],
    });
    expect(models).toEqual([
      { model: 'a-video-model', runs: 104, runsBefore: 61, failed: 25, people: 31, creditsSpent: 4120, typicalSeconds: 212.4 },
      { model: null, runs: 1, runsBefore: 0, failed: 1, people: 1, creditsSpent: 0, typicalSeconds: null },
    ]);
  });

  it('keeps the features in the order they came, and leaves out one the page has no name for', async () => {
    const { features } = await collect({
      features: [
        { feature: 'saves', people: '9', uses: '40', uses_before: '12' },
        { feature: 'something else', people: '3', uses: '3', uses_before: '0' },
        ...ADMIN_FEATURES.filter((feature) => feature !== 'saves').map((feature) => ({ feature, people: '0', uses: '0', uses_before: '0' })),
      ],
    });
    expect(features).toHaveLength(ADMIN_FEATURES.length);
    expect(features[0]).toEqual({ feature: 'saves', people: 9, uses: 40, usesBefore: 12 });
  });

  // A share is deleted 90 days on, so the quarter before this one would always read as nobody sharing.
  it('does not count shares from a time whose shares have been deleted', async () => {
    const before = async (window: '7d' | '30d' | '90d') => (await collect({
      features: ['shares', 'saves'].map((feature) => ({ feature, people: '3', uses: '4', uses_before: '0' })),
    }, { window })).features.map((entry) => entry.usesBefore);
    expect(await before('7d')).toEqual([0, 0]);
    expect(await before('30d')).toEqual([0, 0]);
    expect(await before('90d')).toEqual([null, 0]);
  });

  it('takes the searches’ totals from the log, and lists only the ones that went wrong', async () => {
    const { searches } = await collect({
      foundNothing: [search('neon market', { zero_result_searches: '6' }), search('anime', { zero_result_searches: '0' })],
      openedNothing: [search('anime', { unopened_searches: '9' }), search('neon market', { unopened_searches: '0' })],
    });
    expect(searches).toMatchObject({ total: 120, foundNothing: 30, reporting: 60, openedNothing: 18 });
    expect(searches.topFoundNothing.map((row) => [row.query, row.zeroResultSearches])).toEqual([['neon market', 6]]);
    expect(searches.topOpenedNothing.map((row) => [row.query, row.unopenedSearches])).toEqual([['anime', 9]]);
  });

  it('answers a period in which nothing happened with zeros', async () => {
    const insights = await collect();
    expect(Object.values(insights.now)).toEqual(Array(13).fill(0));
    expect(Object.values(insights.steps)).toEqual(Array(8).fill(0));
    expect(insights.searches).toEqual({ total: 0, foundNothing: 0, reporting: 0, openedNothing: 0, topFoundNothing: [], topOpenedNothing: [] });
  });

  // A count that could not be read is not a quiet week.
  it.each([
    'admin_insights',
    'admin_new_account_steps',
    'admin_model_usage',
    'admin_feature_usage',
    'admin_list_own_accounts',
    'search_query_report',
    'onboarding_events',
  ])('fails when %s cannot be read, rather than showing a zero', async (broken) => {
    await expect(collect({ broken })).rejects.toThrow(`${broken} is down`);
  });
});
