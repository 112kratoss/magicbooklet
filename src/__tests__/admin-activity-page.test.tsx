import { PassThrough } from 'node:stream';

import type { ComponentPropsWithoutRef, ReactElement } from 'react';
import { renderToPipeableStream } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ activity: vi.fn(), people: vi.fn() }));

vi.mock('@/lib/admin-auth', () => ({
  requireAdminIdentity: vi.fn(async () => ({
    subject: 'master', username: 'admin', reviewerUserId: '10000000-0000-4000-8000-000000000001',
  })),
}));
vi.mock('@/lib/server-helpers', () => ({ createServiceClient: () => ({ from: vi.fn() }) }));
vi.mock('next/link', () => ({ default: (props: ComponentPropsWithoutRef<'a'>) => <a {...props} /> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/lib/admin-activity-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/admin-activity-service')>()),
  collectAdminActivity: mocks.activity,
}));
vi.mock('@/lib/admin-people', () => ({ loadAdminPeople: mocks.people }));

import AdminActivityPage from '@/app/admin/(console)/activity/page';

const OPERATOR = { id: '10000000-0000-4000-8000-000000000001', displayName: 'Ops One', username: 'ops' };
const PERSON = { id: '20000000-0000-4000-8000-000000000001', displayName: 'Mira', username: 'mira' };
const NAMELESS_ID = '30000000-0000-4000-8000-000000000001';

function entry(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id, kind: 'user-sanction', at: '2026-12-20T20:00:00.000Z', reviewerId: OPERATOR.id, action: 'suspended',
    subjectUserId: PERSON.id, summary: 'until', summaryUntil: '2026-12-31T18:30:00.000Z', rationale: 'Spam in comments.',
    ...overrides,
  };
}

function toHtml(element: ReactElement): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const sink = new PassThrough();
    sink.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    sink.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    sink.on('error', reject);
    const { pipe } = renderToPipeableStream(element, { onAllReady() { pipe(sink); }, onError: reject });
  });
}

const draw = async (entries: unknown[], searchParams: Record<string, string> = {}) => {
  mocks.activity.mockResolvedValue({ entries, total: entries.length, offset: 0, pageSize: 50, truncated: false });
  return new DOMParser().parseFromString(
    await toHtml(await AdminActivityPage({ searchParams: Promise.resolve(searchParams) })),
    'text/html',
  );
};

/** Each entry is two rows: what was done, and why. */
const rows = (page: Document) => [...page.querySelectorAll('tbody tr')];
const operatorOf = (row: Element) => row.querySelector('td:last-child')!;

describe('operator activity', () => {
  beforeEach(() => {
    mocks.people.mockReset();
    mocks.people.mockImplementation(async (_client: unknown, ids: Array<string | null>) => new Map(
      [OPERATOR, PERSON].filter((person) => ids.includes(person.id)).map((person) => [person.id, person]),
    ));
  });

  it('names who acted and whom it was about, each leading to their account', async () => {
    const [done] = rows(await draw([entry('a')]));

    const operator = operatorOf(done).querySelector('a');
    expect(operator?.textContent).toBe('Ops One');
    expect(operator?.getAttribute('href')).toBe(`/admin/users/${OPERATOR.id}`);
    expect(done.querySelector(`a[href="/admin/users/${PERSON.id}"]`)?.textContent).toBe('Mira');
  });

  // An operator's account can be deleted, and one may never have set a name; what they did stays on the record.
  it('keeps an entry whose operator has no name, or no account any more', async () => {
    const [nameless, , gone] = rows(await draw([entry('a', { reviewerId: NAMELESS_ID }), entry('b', { reviewerId: null })]));

    expect(operatorOf(nameless).querySelector('a')?.getAttribute('href')).toBe(`/admin/users/${NAMELESS_ID}`);
    expect(operatorOf(nameless).textContent).toBe('30000000…');
    expect(operatorOf(gone).textContent).toBe('—');
  });

  it('gives the reason under every decision, says when none was written, and asks none for a look at something private', async () => {
    const page = await draw([entry('a'), entry('b', { rationale: null }), entry('c', { kind: 'media-view', rationale: null })]);

    expect(rows(page).filter((_row, index) => index % 2 === 1).map((row) => row.textContent)).toEqual([
      'Reason Spam in comments.', 'Reason No note recorded', '',
    ]);
    expect(page.body.textContent).not.toMatch(/rationale/i);
  });
});
