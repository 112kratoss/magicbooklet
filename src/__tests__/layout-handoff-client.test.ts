// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import {
  addressNamesLayoutHandOff,
  forgetLayoutHandOffWaiting,
  keepLayoutHandOffWaiting,
  layoutHandOffStillWaiting,
  readLayoutHandOffWaiting,
  addressWithoutLayoutHandOff,
  LAYOUT_HAND_OFF_WORDS,
  layoutHandOffOpening,
  layoutHandOffReadAddress,
  layoutHandOffStanding,
  readLayoutHandOff,
} from '@/lib/layout-handoff-client';

const uploads = vi.hoisted(() => ({ refreshTemporaryMediaUrl: vi.fn(async () => 'https://storage.test/clip') }));
vi.mock('@/lib/temporary-media-upload', () => uploads);

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const record = {
  id: 'export-1',
  projectId: 'layout-1',
  docVersion: 4,
  durationS: 7,
  fps: 24,
  aspect: '16:9',
  width: 1280,
  height: 720,
  frameCount: 168,
  clipPath: 'uploads/user-1/street-crossing-layout.mp4',
  clipContentType: 'video/mp4',
  clipBytes: 9,
  clipAvailable: true,
};
const ids = { exportId: 'export-1', layoutId: 'layout-1', session: { access_token: 'session-token', user: { id: 'user-1' } } };

describe("the video creator's read of a layout hand-off", () => {
  it('reads the export of its layout, then the clip through a fresh link, as a file', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json(200, { export: record }))
      .mockResolvedValueOnce(new Response('clipbytes', { status: 200, headers: { 'Content-Type': 'video/mp4' } }));
    const readUrl = vi.fn(async (storagePath: string) => `https://storage.test/${storagePath}?token=t`);
    const answer = await readLayoutHandOff(ids, { fetchImpl, readUrl });

    expect(fetchImpl.mock.calls[0][0]).toBe('/api/layouts/layout-1/exports?export=export-1');
    expect(new Headers(fetchImpl.mock.calls[0][1].headers).get('Authorization')).toBe('Bearer session-token');
    expect(readUrl).toHaveBeenCalledWith('uploads/user-1/street-crossing-layout.mp4');
    expect(fetchImpl.mock.calls[1][0]).toBe('https://storage.test/uploads/user-1/street-crossing-layout.mp4?token=t');
    // The link is signed, and to the store: the session's token is not sent there.
    expect(new Headers(fetchImpl.mock.calls[1][1].headers).has('Authorization')).toBe(false);
    expect(answer.ok).toBe(true);
    if (!answer.ok) return;
    expect(answer.export).toEqual({ id: 'export-1', clipPath: record.clipPath, clipContentType: 'video/mp4', durationS: 7, aspect: '16:9' });
    expect(answer.file.name).toBe('layout-clip.mp4');
    expect(answer.file.type).toBe('video/mp4');
    expect(await answer.file.text()).toBe('clipbytes');
  });

  it('tells a clip that is gone from an export that is not there, and both from a failure', async () => {
    const readUrl = vi.fn(async () => 'https://storage.test/clip');
    const gone = vi.fn().mockResolvedValueOnce(json(410, { error: 'gone', code: 'LAYOUT_EXPORT_CLIP_GONE', export: { ...record, clipAvailable: false } }));
    expect(await readLayoutHandOff(ids, { fetchImpl: gone, readUrl })).toEqual({ ok: false, reason: 'gone' });
    // Nothing is fetched for a clip the server says is gone.
    expect(readUrl).not.toHaveBeenCalled();

    const missing = vi.fn().mockResolvedValueOnce(json(404, { error: 'Export not found.', code: 'LAYOUT_EXPORT_NOT_FOUND' }));
    expect(await readLayoutHandOff(ids, { fetchImpl: missing, readUrl })).toEqual({ ok: false, reason: 'missing' });

    const crashed = vi.fn().mockResolvedValueOnce(new Response('<html>502</html>', { status: 502 }));
    expect(await readLayoutHandOff(ids, { fetchImpl: crashed, readUrl })).toEqual({ ok: false, reason: 'failed' });

    const offline = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await readLayoutHandOff(ids, { fetchImpl: offline, readUrl })).toEqual({ ok: false, reason: 'failed' });

    // The record says the clip is there and the store says it is not: the bookkeeping ran behind.
    const cleared = vi.fn().mockResolvedValueOnce(json(200, { export: record })).mockResolvedValueOnce(json(404, { error: 'Object not found' }));
    expect(await readLayoutHandOff(ids, { fetchImpl: cleared, readUrl })).toEqual({ ok: false, reason: 'gone' });

    const signedOut = vi.fn().mockResolvedValueOnce(json(200, { export: record }));
    const noLink = vi.fn(async () => {
      throw new Error('Please log in to upload files.');
    });
    expect(await readLayoutHandOff(ids, { fetchImpl: signedOut, readUrl: noLink })).toEqual({ ok: false, reason: 'failed' });
  });

  it('does not take an answer with no clip in it for one', async () => {
    const readUrl = vi.fn(async () => 'https://storage.test/clip');
    for (const body of [{}, { export: null }, { export: { ...record, clipPath: 7 } }, { export: { ...record, durationS: 0 } }]) {
      const fetchImpl = vi.fn().mockResolvedValueOnce(json(200, body));
      expect(await readLayoutHandOff(ids, { fetchImpl, readUrl })).toEqual({ ok: false, reason: 'failed' });
    }
    const empty = vi.fn().mockResolvedValueOnce(json(200, { export: record })).mockResolvedValueOnce(new Response('', { status: 200 }));
    expect(await readLayoutHandOff(ids, { fetchImpl: empty, readUrl })).toEqual({ ok: false, reason: 'failed' });
  });

  it('asks for the clip’s link as the account that opened the hand-off', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(json(200, { export: record })).mockResolvedValueOnce(new Response('clip', { status: 200 }));
    expect(await readLayoutHandOff(ids, { fetchImpl })).toMatchObject({ ok: true });
    expect(uploads.refreshTemporaryMediaUrl).toHaveBeenCalledWith(record.clipPath, { userId: 'user-1' });
  });

  it('names a WebM clip as one', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json(200, { export: { ...record, clipContentType: 'video/webm' } }))
      .mockResolvedValueOnce(new Response('webm', { status: 200 }));
    const answer = await readLayoutHandOff(ids, { fetchImpl, readUrl: async () => 'https://storage.test/clip' });
    expect(answer.ok && answer.file.name).toBe('layout-clip.webm');
  });

  it('writes the addresses it reads and leaves', () => {
    expect(layoutHandOffReadAddress({ exportId: 'a b', layoutId: 'c/d' })).toBe('/api/layouts/c%2Fd/exports?export=a%20b');
    expect(addressWithoutLayoutHandOff('/create-video?layout=e1&layoutOf=l1&model=seedance-2-5&aspectRatio=16%3A9')).toBe(
      '/create-video?model=seedance-2-5&aspectRatio=16%3A9',
    );
    expect(addressWithoutLayoutHandOff('/create-video?layout=e1&layoutOf=l1')).toBe('/create-video');
    expect(addressWithoutLayoutHandOff('/create-video?layout=e1&layoutOf=l1&layoutFilm=1')).toBe('/create-video');
    expect(addressWithoutLayoutHandOff('/create-video?prompt=a%20b#top')).toBe('/create-video?prompt=a+b#top');
  });
});

// Seen in a browser (2026-12-24): the creator, left and come back to by Back, is drawn again
// with what it was first opened with, the hand-off included, while the address it is on lost the
// hand-off when the clip was taken. Only the address says whether there is still one to take.
describe('whether the address the page is on still names a hand-off', () => {
  it('does while it names the export or its layout, and not once the hand-off was taken out of it', () => {
    const opened = '?layout=export-1&layoutOf=layout-1&model=seedance-2-5&aspectRatio=16%3A9';
    expect(addressNamesLayoutHandOff(opened)).toBe(true);
    expect(addressNamesLayoutHandOff('?layout=export-1&model=seedance-2-5')).toBe(true);
    expect(addressNamesLayoutHandOff('?layoutOf=layout-1')).toBe(true);
    expect(addressNamesLayoutHandOff(addressWithoutLayoutHandOff(`/create-video${opened}`).replace('/create-video', ''))).toBe(false);
    expect(addressNamesLayoutHandOff('')).toBe(false);
    expect(addressNamesLayoutHandOff('?model=seedance-2-5&layout=')).toBe(false);
  });
});

describe('a handed-over clip that waits to be marked, kept past the page that took it', () => {
  // What says a clip waits was the page's own memory, which Back to the creator draws afresh.
  // Back takes no hand-off again, so the tab keeps, by the hand-off's export, which clip waits.
  const tab = () => {
    const kept = new Map<string, string>();
    return {
      getItem: (name: string) => kept.get(name) ?? null,
      setItem: (name: string, value: string) => void kept.set(name, value),
      removeItem: (name: string) => void kept.delete(name),
    };
  };

  it('is the clip of that hand-off, until it is marked', () => {
    const storage = tab();
    expect(readLayoutHandOffWaiting(storage, 'export-1')).toBeNull();
    keepLayoutHandOffWaiting(storage, 'export-1', 'clip-7');
    expect(readLayoutHandOffWaiting(storage, 'export-1')).toBe('clip-7');
    // Another hand-off's clip is another's.
    expect(readLayoutHandOffWaiting(storage, 'export-2')).toBeNull();
    forgetLayoutHandOffWaiting(storage, 'export-1');
    expect(readLayoutHandOffWaiting(storage, 'export-1')).toBeNull();
  });

  it('is nothing, and breaks nothing, where the tab has no storage or may not use it', () => {
    expect(() => keepLayoutHandOffWaiting(null, 'export-1', 'clip-7')).not.toThrow();
    expect(readLayoutHandOffWaiting(null, 'export-1')).toBeNull();
    const denied = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    expect(() => keepLayoutHandOffWaiting(denied, 'export-1', 'clip-7')).not.toThrow();
    expect(readLayoutHandOffWaiting(denied, 'export-1')).toBeNull();
    expect(() => forgetLayoutHandOffWaiting(denied, 'export-1')).not.toThrow();
  });
});

describe('a hand-off as the page opens on it', () => {
  it('is taken when the address names the export and its layout, and is nothing when it names neither', () => {
    expect(layoutHandOffOpening({ layoutExportId: 'export-1', layoutId: 'layout-1' })).toEqual({ kind: 'take', exportId: 'export-1', layoutId: 'layout-1' });
    expect(layoutHandOffOpening({})).toEqual({ kind: 'none' });
    expect(layoutHandOffOpening({ layoutExportId: '', layoutId: undefined, remixId: 'generation-1' })).toEqual({ kind: 'none' });
  });

  it('is turned down, with a reason to say, when half of it is missing', () => {
    expect(layoutHandOffOpening({ layoutExportId: 'export-1' })).toEqual({ kind: 'refused', why: 'incomplete' });
    expect(layoutHandOffOpening({ layoutId: 'layout-1' })).toEqual({ kind: 'refused', why: 'incomplete' });
    expect(layoutHandOffOpening({ layoutExportId: 'export-1', layoutId: '' })).toEqual({ kind: 'refused', why: 'incomplete' });
    expect(LAYOUT_HAND_OFF_WORDS.incomplete).toBe('That layout link is incomplete. Open the clip from Layout Studio again.');
  });

  it('gives way to a remix in the same address, and says so', () => {
    // A remix opens on its own run's inputs: the page never reads a draft's files, which the clip waits for.
    expect(layoutHandOffOpening({ layoutExportId: 'export-1', layoutId: 'layout-1', remixId: 'generation-1' })).toEqual({ kind: 'refused', why: 'withRemix' });
    expect(layoutHandOffOpening({ layoutExportId: 'export-1', remixId: 'generation-1' })).toEqual({ kind: 'refused', why: 'withRemix' });
    expect(LAYOUT_HAND_OFF_WORDS.withRemix).toBe('This link opens a remix, so the layout clip was left out. Open the clip from Layout Studio again.');
  });
});

describe('a handed-off clip that is on the page', () => {
  const held = { held: true, modelRead: true, canMark: true, clipSlots: 3 };

  it('is marked once the page knows the model and the model can be told to follow it', () => {
    expect(layoutHandOffStanding(held)).toBe('mark');
  });

  it('waits, with nothing to say, until the clip is drawn and the model is read', () => {
    expect(layoutHandOffStanding({ ...held, held: false })).toBe('waiting');
    expect(layoutHandOffStanding({ ...held, modelRead: false })).toBe('waiting');
  });

  it('says why it is not marked, whichever the reason', () => {
    // No clip slot at all.
    expect(layoutHandOffStanding({ ...held, canMark: false, clipSlots: 0 })).toBe('noSlot');
    // A clip slot, and nothing that marks one in it as the layout for this run.
    expect(layoutHandOffStanding({ ...held, canMark: false })).toBe('notMarked');
    expect(LAYOUT_HAND_OFF_WORDS.noSlot('Veo 3.1')).toBe('Veo 3.1 takes no reference clip. Pick a model that does to use your layout clip.');
    expect(LAYOUT_HAND_OFF_WORDS.notMarked('Kling 3.0')).toBe(
      'Your layout clip is in the reference videos, but this run on Kling 3.0 cannot be told to follow it. Pick a model that follows a layout and it is marked for you.',
    );
  });
});

describe('a waiting hand-off clip, after a later hand-off', () => {
  // Check of the gap fixes (R10). The record was kept per export and cleared only when its own
  // clip was marked: Back to the entry of an older hand-off marked its clip at once, and the
  // newer clip, which the run was to follow, lost the mark.
  const tab = () => {
    const kept = new Map<string, string>();
    return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) };
  };

  it('gives way: a tab has one hand-off waiting, the last one taken', () => {
    const storage = tab();
    keepLayoutHandOffWaiting(storage, 'export-1', 'clip-1');
    keepLayoutHandOffWaiting(storage, 'export-2', 'clip-2');
    expect(readLayoutHandOffWaiting(storage, 'export-1')).toBeNull();
    expect(readLayoutHandOffWaiting(storage, 'export-2')).toBe('clip-2');
    // Forgetting the older one, late, does not take the newer one's.
    forgetLayoutHandOffWaiting(storage, 'export-1');
    expect(readLayoutHandOffWaiting(storage, 'export-2')).toBe('clip-2');
    forgetLayoutHandOffWaiting(storage, 'export-2');
    expect(readLayoutHandOffWaiting(storage, 'export-2')).toBeNull();
  });

  it('waits on only while it is in the draft and no clip is the layout', () => {
    const waits = [{ id: 'clip-1' }, { id: 'clip-9', role: 'reference' }];
    expect(layoutHandOffStillWaiting('clip-1', waits)).toBe('clip-1');
    // Another clip is the layout now: this one is an ordinary clip, to be marked by hand.
    expect(layoutHandOffStillWaiting('clip-1', [{ id: 'clip-1' }, { id: 'clip-2', role: 'layout' }])).toBeNull();
    // It was marked itself, or taken out of the draft, or nothing was kept.
    expect(layoutHandOffStillWaiting('clip-1', [{ id: 'clip-1', role: 'layout' }])).toBeNull();
    expect(layoutHandOffStillWaiting('clip-1', [{ id: 'clip-9' }])).toBeNull();
    expect(layoutHandOffStillWaiting(null, waits)).toBeNull();
  });
});
