import { beforeEach, describe, expect, it, vi } from 'vitest';

const loggerMocks = vi.hoisted(() => ({
  logBackendError: vi.fn(),
  logBackendInfo: vi.fn(),
  logBackendWarning: vi.fn(),
}));
const logBackendErrorMock = loggerMocks.logBackendError;
vi.mock('@/lib/backend-logger', () => loggerMocks);

import { BACKEND_JOBS_BY_NAME, MEDIA_PREVIEW_REPAIR_WAKE_TRIGGER } from '@/lib/backend-jobs';
import {
  wakeMediaPreviewRepair,
  wakeMediaRepairForNewVideoCover,
} from '@/lib/media-repair-wake';

beforeEach(() => {
  Object.values(loggerMocks).forEach((mock) => mock.mockReset());
});

// The sweep that makes a video's feed copy runs in its own function, with its
// own 300 s and its own memory (F14). A publish wakes it by calling that route
// as the cron does, not by running it in the publish's leftover time beside
// live requests (review of #1106).
describe('waking the media repair route', () => {
  it('calls the route as the cron does, labelled as a wake', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }));

    await expect(wakeMediaPreviewRepair({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      siteUrl: 'https://magicbooklet.example',
      cronSecret: 'cron-secret',
    })).resolves.toBe('answered');

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe(
      `https://magicbooklet.example${BACKEND_JOBS_BY_NAME['media-preview-repair'].route}?trigger=${MEDIA_PREVIEW_REPAIR_WAKE_TRIGGER}`,
    );
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer cron-secret');
    expect(init.cache).toBe('no-store');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('hangs up once the hand-off window passes, leaving the route to run on', async () => {
    const fetchImpl = vi.fn((_url: URL, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
    }));

    await expect(wakeMediaPreviewRepair({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      siteUrl: 'https://magicbooklet.example',
      cronSecret: 'cron-secret',
      handoffMs: 5,
    })).resolves.toBe('handed_off');
  });

  it('wakes nothing where the site or the cron secret is not configured', async () => {
    const fetchImpl = vi.fn();

    await expect(wakeMediaPreviewRepair({ fetchImpl, siteUrl: ' ', cronSecret: 'cron-secret' })).resolves.toBe('not_configured');
    await expect(wakeMediaPreviewRepair({ fetchImpl, siteUrl: 'https://magicbooklet.example', cronSecret: '' })).resolves.toBe('not_configured');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reports a refused wake and a failed connection', async () => {
    await expect(wakeMediaPreviewRepair({
      fetchImpl: vi.fn(async () => new Response('{"error":"Unauthorized"}', { status: 401 })) as unknown as typeof fetch,
      siteUrl: 'https://magicbooklet.example',
      cronSecret: 'stale-secret',
    })).rejects.toThrow('401');

    await expect(wakeMediaPreviewRepair({
      fetchImpl: vi.fn(async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch,
      siteUrl: 'https://magicbooklet.example',
      cronSecret: 'cron-secret',
    })).rejects.toThrow('fetch failed');
  });
});

describe('waking it for a creation’s new video row', () => {
  function schedule(overrides: Partial<Parameters<typeof wakeMediaRepairForNewVideoCover>[0]> = {}) {
    const tasks: Array<() => Promise<unknown>> = [];
    const wake = vi.fn(async () => 'answered' as const);
    const scheduled = wakeMediaRepairForNewVideoCover({
      coverOutcome: 'created',
      mediaKind: 'video',
      postId: 'post-fight',
      runAfterResponse: (task) => { tasks.push(task); },
      wake,
      ...overrides,
    });
    return { scheduled, tasks, wake };
  }

  it.each(['created', 'repointed'] as const)('wakes behind the answer when the video row is %s', async (coverOutcome) => {
    const { scheduled, tasks, wake } = schedule({ coverOutcome });

    expect(scheduled).toBe(true);
    expect(wake).not.toHaveBeenCalled();
    await Promise.all(tasks.map((task) => task()));
    expect(wake).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a picture', { mediaKind: 'image' as const }],
    ['no media row', { mediaKind: null }],
    ['an unchanged row', { coverOutcome: 'unchanged' as const }],
    ['a skipped row', { coverOutcome: 'skipped' as const }],
    ['a failed row', { coverOutcome: 'failed' as const }],
    ['no after-response queue', { runAfterResponse: undefined }],
  ])('wakes nothing for %s', async (_label, overrides) => {
    const { scheduled, tasks, wake } = schedule(overrides);

    expect(scheduled).toBe(false);
    expect(tasks).toHaveLength(0);
    expect(wake).not.toHaveBeenCalled();
  });

  // A wake that did nothing must leave a trace: a missing site address in
  // production, or a hand-off dropped before the route started, would
  // otherwise only show as videos waiting for the cron (re-review of #1106).
  it.each([
    ['answered', 'logBackendInfo'],
    ['handed_off', 'logBackendInfo'],
    ['not_configured', 'logBackendWarning'],
  ] as const)('logs a wake that was %s', async (outcome, logger) => {
    const { tasks } = schedule({ wake: vi.fn(async () => outcome) });

    await Promise.all(tasks.map((task) => task()));
    expect(loggerMocks[logger]).toHaveBeenCalledWith('media_preview_repair_wake', { outcome, postId: 'post-fight' });
    expect(logBackendErrorMock).not.toHaveBeenCalled();
  });

  it('keeps a failed wake, or a scheduler that refuses, to a log line', async () => {
    const failing = schedule({ wake: vi.fn(async () => { throw new Error('fetch failed'); }) });
    await expect(Promise.all(failing.tasks.map((task) => task()))).resolves.toEqual([undefined]);
    expect(logBackendErrorMock).toHaveBeenCalledWith('failed_to_wake_media_preview_repair', {
      error: expect.any(Error),
      postId: 'post-fight',
    });

    logBackendErrorMock.mockReset();
    const refused = schedule({ runAfterResponse: () => { throw new Error('after() outside a request'); } });
    expect(refused.scheduled).toBe(false);
    expect(logBackendErrorMock).toHaveBeenCalledWith('failed_to_wake_media_preview_repair', {
      error: expect.any(Error),
      postId: 'post-fight',
    });
  });
});
