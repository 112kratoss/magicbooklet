// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import {
  addressWithoutLayoutHandOff,
  layoutHandOffReadAddress,
  readLayoutHandOff,
} from '@/lib/layout-handoff-client';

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
const ids = { exportId: 'export-1', layoutId: 'layout-1' };

describe("the video creator's read of a layout hand-off", () => {
  it('reads the export of its layout, then the clip through a fresh link, as a file', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json(200, { export: record }))
      .mockResolvedValueOnce(new Response('clipbytes', { status: 200, headers: { 'Content-Type': 'video/mp4' } }));
    const readUrl = vi.fn(async (storagePath: string) => `https://storage.test/${storagePath}?token=t`);
    const answer = await readLayoutHandOff(ids, { fetchImpl, readUrl });

    expect(fetchImpl.mock.calls[0][0]).toBe('/api/layouts/layout-1/exports?export=export-1');
    expect(readUrl).toHaveBeenCalledWith('uploads/user-1/street-crossing-layout.mp4');
    expect(fetchImpl.mock.calls[1][0]).toBe('https://storage.test/uploads/user-1/street-crossing-layout.mp4?token=t');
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
    expect(addressWithoutLayoutHandOff('/create-video?prompt=a%20b#top')).toBe('/create-video?prompt=a+b#top');
  });
});
