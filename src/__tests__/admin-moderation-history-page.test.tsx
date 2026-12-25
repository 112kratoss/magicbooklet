import { PassThrough } from 'node:stream';

import type { ComponentPropsWithoutRef, ReactElement } from 'react';
import { renderToPipeableStream } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const collectAdminModerationHistoryMock = vi.fn();

vi.mock('@/lib/admin-auth', () => ({ requireAdminIdentity: vi.fn(async () => ({ subject: 'master', username: 'admin', reviewerUserId: '10000000-0000-4000-8000-000000000001' })) }));

vi.mock('@/lib/admin-moderation-service', () => ({
  ADMIN_MODERATION_HISTORY_PAGE_SIZE: 25,
  collectAdminModerationHistory: (client: unknown, options: unknown) => (
    collectAdminModerationHistoryMock(client, options)
  ),
}));

vi.mock('@/lib/server-helpers', () => ({
  createServiceClient: () => ({ from: vi.fn() }),
}));

vi.mock('next/link', () => ({
  default: (props: ComponentPropsWithoutRef<'a'>) => <a {...props} />,
}));

import AdminModerationHistoryPage from '@/app/admin/(console)/moderation/history/page';

const POST_ID = '20000000-0000-4000-8000-000000000002';
const REVIEWER_ID = '30000000-0000-4000-8000-000000000003';
const UNKNOWN_REVIEWER_ID = '60000000-0000-4000-8000-000000000006';

/**
 * React SSR separates adjacent interpolated text nodes with `<!-- -->` hydration
 * markers, so rendered copy is never contiguous in the raw HTML. Strip them so
 * assertions can be written the way the sentence actually reads on screen.
 */
function visibleText(html: string): string {
  return html.replace(/<!-- -->/g, '');
}

/** Streams the server tree the way production does; see anonymous-home-page-cache.test.tsx. */
function renderPageToHtml(element: ReactElement): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const sink = new PassThrough();
    sink.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    sink.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    sink.on('error', reject);

    const { pipe } = renderToPipeableStream(element, {
      onAllReady() { pipe(sink); },
      onError(error) { reject(error); },
    });
  });
}

function history(overrides: Record<string, unknown> = {}) {
  return {
    postReports: [{
      id: '10000000-0000-4000-8000-000000000001',
      postId: POST_ID,
      bundleId: null,
      reporterUserId: null,
      reason: 'nudity',
      details: null,
      status: 'reviewed',
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-02T00:00:00.000Z',
      reviewedAt: '2026-08-02T09:30:00.000Z',
      reviewedBy: REVIEWER_ID,
      resolutionAction: 'take_down',
      resolutionNote: 'Violates policy section 4.2.',
      post: {
        id: POST_ID,
        userId: '50000000-0000-4000-8000-000000000005',
        title: 'A reported post',
        visibility: 'public',
        reviewStatus: 'hidden',
        reportCount: 2,
        createdAt: '2026-07-30T00:00:00.000Z',
      },
    }],
    subjectReports: [{
      id: '40000000-0000-4000-8000-000000000004',
      reporterUserId: null,
      targetType: 'user' as const,
      reportedUserId: '50000000-0000-4000-8000-000000000005',
      generationId: null,
      commentId: null,
      reason: 'harassment',
      details: null,
      sourceSurface: 'profile',
      status: 'dismissed' as const,
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-03T00:00:00.000Z',
      reviewedAt: '2026-08-03T11:00:00.000Z',
      reviewedBy: UNKNOWN_REVIEWER_ID,
      resolutionNote: null,
      comment: null,
    }],
    reviewers: { [REVIEWER_ID]: { username: 'operator', displayName: 'Ops One' } },
    postTitles: new Map([[POST_ID, { title: 'A reported post', titleCovered: false, visibility: 'public', archivedAt: null }]]),
    totals: { postReports: 120, subjectReports: 1 },
    pageSize: 25,
    postOffset: 0,
    subjectOffset: 0,
    ...overrides,
  };
}

describe('admin moderation history page', () => {
  it('renders the decision, the reviewer name and the reason an appeal needs', async () => {
    collectAdminModerationHistoryMock.mockResolvedValue(history());

    const html = await renderPageToHtml(
      await AdminModerationHistoryPage({ searchParams: Promise.resolve({}) }),
    );

    expect(html).toContain('Take down');
    expect(html).toContain('Violates policy section 4.2.');
    expect(html).toContain('Ops One');
    expect(html).toContain('A reported post');
    // The decision timestamp, not the report timestamp.
    expect(html).toContain('2 Aug 2026');
  });

  // One row says why someone reported it, the next why the operator decided as they did: two things under one word read as one.
  it('tells the operator’s reason apart from what the report was for', async () => {
    collectAdminModerationHistoryMock.mockResolvedValue(history());

    const page = new DOMParser().parseFromString(await renderPageToHtml(
      await AdminModerationHistoryPage({ searchParams: Promise.resolve({}) }),
    ), 'text/html');

    for (const [table, reportedFor, reason] of [
      [0, 'Nudity', 'Reason Violates policy section 4.2.'],
      [1, 'Harassment', 'Reason No note recorded'],
    ] as const) {
      const { rows } = page.querySelectorAll('table')[table];
      const column = [...rows[0].cells].findIndex((cell) => cell.textContent === 'Reported for');
      expect(rows[1].cells[column].textContent).toBe(reportedFor);
      expect(rows[2].textContent).toBe(reason);
    }
    expect(page.body.textContent).not.toMatch(/rationale/i);
  });

  it('links a decided post to its page, which lives at /showcase/<id>', async () => {
    // /post/<id> is only the editor's folder: every post link here answered 404.
    const base = history();
    collectAdminModerationHistoryMock.mockResolvedValue(history({
      postReports: [{
        ...base.postReports[0],
        resolutionAction: 'dismiss',
        post: { ...base.postReports[0].post, reviewStatus: 'visible' },
      }],
    }));

    const html = await renderPageToHtml(
      await AdminModerationHistoryPage({ searchParams: Promise.resolve({}) }),
    );

    expect(html).toContain(`href="/showcase/${POST_ID}"`);
    expect(html).not.toContain('href="/post/');
  });

  it('does not link a post moderation hid, which has no public page', async () => {
    collectAdminModerationHistoryMock.mockResolvedValue(history());

    const html = await renderPageToHtml(
      await AdminModerationHistoryPage({ searchParams: Promise.resolve({}) }),
    );

    expect(html).not.toContain(`href="/showcase/${POST_ID}"`);
    expect(html).toContain('title="Not on show: private, link only, hidden by moderation or awaiting review."');
    expect(html).toContain('A reported post');
  });

  // The decision's own record reads the title whatever became of the post; the page prints the Posts page's.
  it('names a post its creator took down or made private by what it is, linked to where it can be opened', async () => {
    const covered = async (state: Record<string, unknown>) => {
      const base = history();
      collectAdminModerationHistoryMock.mockResolvedValue(history({
        postReports: [{ ...base.postReports[0], post: { ...base.postReports[0].post, reviewStatus: 'visible', visibility: state.visibility } }],
        postTitles: new Map([[POST_ID, { title: null, titleCovered: true, archivedAt: null, ...state }]]),
      }));
      return renderPageToHtml(await AdminModerationHistoryPage({ searchParams: Promise.resolve({}) }));
    };

    for (const [state, name] of [
      [{ visibility: 'private' }, 'Private post'],
      [{ visibility: 'unlisted' }, 'Link-only post'],
      [{ visibility: 'public', archivedAt: '2026-08-03T00:00:00.000Z' }, 'Archived post'],
    ] as const) {
      const html = await covered(state);
      expect(html).toContain(`href="/admin/posts?q=${POST_ID}" class="underline">${name}<`);
      expect(html).not.toContain('A reported post');
    }

    collectAdminModerationHistoryMock.mockResolvedValue(history({ postTitles: new Map() }));
    expect(await renderPageToHtml(await AdminModerationHistoryPage({ searchParams: Promise.resolve({}) }))).toContain('Deleted post');
  });

  // A reviewer with no profile row must not drop the decision from the record.
  it('still lists a decision whose reviewer has no profile, and says a note is missing', async () => {
    collectAdminModerationHistoryMock.mockResolvedValue(history());

    const html = await renderPageToHtml(
      await AdminModerationHistoryPage({ searchParams: Promise.resolve({}) }),
    );

    expect(html).toContain('Harassment');
    expect(html).toContain('No note recorded');
  });

  it('pages each family independently, preserving the other family\'s place', async () => {
    collectAdminModerationHistoryMock.mockResolvedValue(history({ postOffset: 25, subjectOffset: 0 }));

    const html = await renderPageToHtml(
      await AdminModerationHistoryPage({
        searchParams: Promise.resolve({ posts: '25' }),
      }),
    );

    expect(visibleText(html)).toContain('Showing 26–50 of 120 post decisions');
    // Advancing posts must carry the post cursor, not reset it.
    expect(html).toContain('href="/admin/moderation/history?posts=50"');
    // The single-page subject list renders a count, not controls.
    expect(visibleText(html)).toContain('1 subject decision');
    expect(visibleText(html)).not.toContain('1 subject decisions');
  });

  it('asks the service for the offsets parsed from the URL', async () => {
    collectAdminModerationHistoryMock.mockResolvedValue(history());

    await renderPageToHtml(
      await AdminModerationHistoryPage({
        searchParams: Promise.resolve({ posts: '50', subjects: '25' }),
      }),
    );

    expect(collectAdminModerationHistoryMock).toHaveBeenLastCalledWith(
      expect.anything(),
      { postOffset: 50, subjectOffset: 25 },
    );
  });

  it('names a template decision and links the template it took down', async () => {
    const templateId = '70000000-0000-4000-8000-000000000007';
    collectAdminModerationHistoryMock.mockResolvedValue(history({
      subjectReports: [{
        id: '80000000-0000-4000-8000-000000000008',
        reporterUserId: null,
        targetType: 'template' as const,
        reportedUserId: null,
        generationId: null,
        commentId: null,
        templateId,
        reason: 'stolen_content',
        details: null,
        sourceSurface: 'template-detail',
        status: 'resolved' as const,
        createdAt: '2026-10-15T00:00:00.000Z',
        updatedAt: '2026-10-15T01:00:00.000Z',
        reviewedAt: '2026-10-15T01:00:00.000Z',
        reviewedBy: REVIEWER_ID,
        resolutionNote: 'Stolen demo media under policy 3.1.',
        comment: null,
        template: {
          id: templateId,
          name: 'Neon portrait',
          slug: 'neon-portrait',
          description: null,
          status: 'disabled',
          creatorUserId: '90000000-0000-4000-8000-000000000009',
        },
      }],
    }));

    const html = visibleText(await renderPageToHtml(
      await AdminModerationHistoryPage({ searchParams: Promise.resolve({}) }),
    ));

    expect(html).toContain('User, generation, comment &amp; template decisions');
    expect(html).toContain('href="/templates/neon-portrait"');
    expect(html).toContain('Neon portrait');
    expect(html).toContain('Stolen demo media under policy 3.1.');
  });
});
