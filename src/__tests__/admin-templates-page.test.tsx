import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), fetch: vi.fn(), list: vi.fn(), requireAdmin: vi.fn(), say: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/lib/admin-auth', () => ({ requireAdminIdentity: mocks.requireAdmin }));
vi.mock('@/lib/server-helpers', () => ({ createServiceClient: () => ({}) }));
vi.mock('@/lib/studio-template-switches', () => ({ listStudioTemplateSwitches: mocks.list }));
vi.mock('@/app/admin/AdminNotice', () => ({ useAdminNotice: () => mocks.say }));

import AdminTemplatesPage from '@/app/admin/(console)/templates/page';

const TEMPLATES = [
  { slug: 'anime-studio', name: 'Anime Studio', isOn: true, changedAt: null },
  { slug: 'in-the-hood', name: 'In the Hood', isOn: false, changedAt: '2026-12-31T04:00:00.000Z' },
  { slug: 'manga-to-anime', name: 'Manga to anime', isOn: true, changedAt: null },
];
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole('switch', { name })); });
const sent = () => mocks.fetch.mock.calls.map(([url, init]) => [url, init.method, JSON.parse(init.body)]);

describe('the console\'s Templates page', () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.list.mockResolvedValue(TEMPLATES);
    mocks.fetch.mockImplementation(async () => new Response('{}'));
    vi.stubGlobal('fetch', mocks.fetch);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('lists every template with its switch, and says which has no card', async () => {
    render(await AdminTemplatesPage());
    expect(mocks.requireAdmin).toHaveBeenCalled();
    expect(screen.getAllByRole('switch').map((each) => [each.getAttribute('aria-label'), each.getAttribute('aria-checked')]))
      .toEqual([['Anime Studio', 'true'], ['In the Hood', 'false'], ['Manga to anime', 'true']]);
    expect(screen.getByText(/^Switched off 31 Dec 2026/)).toBeInTheDocument();
    expect(screen.getAllByText('Not listed on Templates yet. People open it by its link.')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'In the Hood' })).toHaveAttribute('href', '/templates/in-the-hood');
  });

  it.each([['Anime Studio', 'anime-studio', false, 'Anime Studio is off.'], ['In the Hood', 'in-the-hood', true, 'In the Hood is on again.']] as const)(
    'one press on %s sends the other state, says so, and reads the page again',
    async (name, template, isOn, words) => {
      render(await AdminTemplatesPage());
      await press(name);
      expect(sent()).toEqual([['/api/admin/templates', 'POST', { template, isOn }]]);
      expect(mocks.say).toHaveBeenLastCalledWith({ text: words });
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    ['the server\'s reason', async () => new Response('{"error":"Unauthorized"}', { status: 401 }), 'Unauthorized'],
    ['its own words for an answer that is no answer', async () => new Response('<html>', { status: 502 }), 'That could not be saved. Try again.'],
    ['that the connection failed', async () => { throw new TypeError('Failed to fetch'); }, 'That could not be saved. Check your connection and try again.'],
  ])('says %s when it was not saved, and can be pressed again', async (_name, fails, words) => {
    mocks.fetch.mockImplementationOnce(fails);
    render(await AdminTemplatesPage());
    await press('Anime Studio');
    expect(screen.getByRole('alert')).toHaveTextContent(words);
    expect(mocks.refresh).not.toHaveBeenCalled();
    await press('Anime Studio');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });
});
