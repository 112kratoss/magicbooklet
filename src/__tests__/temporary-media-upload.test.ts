import { beforeEach, describe, expect, it, vi } from 'vitest';

import { STORAGE_MEDIA_MIME_TYPES, type StorageMediaKind } from '@/lib/storage-upload-mime-policy';
import { MEDIA_OBJECT_NOT_FOUND_CODE } from '@/lib/temporary-media-read-url';
import { MAX_TEMPORARY_UPLOAD_SURFACE_BYTES, MAX_UPLOAD_BYTES_BY_KIND, createTemporaryMediaUploadIntent } from '@/lib/temporary-media-upload-sign';
import { UPLOAD_BYTE_ADMISSION_POLICY } from '@/lib/upload-byte-admission';

/** Whether the sign step itself takes this kind and type: it judges the type before any database work. */
async function signStepTakes(kind: StorageMediaKind, mimeType: string): Promise<boolean> {
  const accepted = new Error('the sign step took the type');
  try {
    const result = await createTemporaryMediaUploadIntent({
      body: { kind, mimeType, fileName: 'reference', sizeBytes: 1 },
      userId: 'user-1',
      client: () => {
        throw accepted;
      },
    });
    return result.ok;
  } catch (error) {
    if (error === accepted) return true;
    throw error;
  }
}

/** What the sign step answers in these tests. */
const SIGNED_INTENT = {
  success: true,
  uploadId: '11111111-1111-4111-8111-111111111111',
  bucket: 'uploads',
  path: 'user-1/reference.png',
  storagePath: 'uploads/user-1/reference.png',
  token: 'upload-token',
  signedUploadUrl: 'https://storage.example.test/upload',
  expiresInSeconds: 7200,
};

const supabaseMocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  from: vi.fn(),
  upload: vi.fn(),
  uploadToSignedUrl: vi.fn(),
  createSignedUrl: vi.fn(),
}));

/**
 * Captures the raw PUT the helper now issues. supabase-js is no longer the
 * transport: it posts through fetch, which cannot report upload progress or be
 * cancelled, so the upload goes out over XHR instead.
 */
function stubXhr() {
  const sent: Array<{
    method: string;
    url: string;
    headers: Record<string, string>;
    body: unknown;
  }> = [];

  class FakeXhr {
    status = 200;
    responseText = '';
    upload = { onprogress: null as ((event: ProgressEvent) => void) | null };
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onabort: (() => void) | null = null;
    private request = { method: '', url: '', headers: {} as Record<string, string> };

    open(method: string, url: string) {
      this.request.method = method;
      this.request.url = url;
    }

    setRequestHeader(key: string, value: string) {
      this.request.headers[key] = value;
    }

    send(body: unknown) {
      sent.push({ ...this.request, body });
      this.upload.onprogress?.({ lengthComputable: true, loaded: 5, total: 10 } as ProgressEvent);
      this.onload?.();
    }

    abort() {
      this.onabort?.();
    }
  }

  vi.stubGlobal('XMLHttpRequest', FakeXhr as unknown as typeof XMLHttpRequest);
  return sent;
}

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: supabaseMocks.getSession,
    },
    storage: {
      from: supabaseMocks.from,
    },
  },
}));

describe('uploadMediaToTemporaryStorage', () => {
  beforeEach(() => {
    supabaseMocks.getSession.mockReset();
    supabaseMocks.from.mockReset();
    supabaseMocks.upload.mockReset();
    supabaseMocks.uploadToSignedUrl.mockReset();
    supabaseMocks.createSignedUrl.mockReset();

    supabaseMocks.getSession.mockResolvedValue({
      data: {
        session: {
          access_token: 'access-token',
          user: { id: 'user-1' },
        },
      },
      error: null,
    });
    supabaseMocks.uploadToSignedUrl.mockResolvedValue({ error: null });
    supabaseMocks.createSignedUrl.mockResolvedValue({ data: null, error: new Error('client read signing should not run') });
    supabaseMocks.from.mockReturnValue({
      upload: supabaseMocks.upload,
      uploadToSignedUrl: supabaseMocks.uploadToSignedUrl,
      createSignedUrl: supabaseMocks.createSignedUrl,
    });

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/uploads/media/sign') {
        return { ok: true, json: async () => SIGNED_INTENT };
      }

      if (url === '/api/uploads/finalize') {
        return {
          ok: true,
          json: async () => ({
            success: true,
            bucket: 'uploads',
            path: 'user-1/reference.png',
            storagePath: 'uploads/user-1/reference.png',
            contentType: 'image/png',
            sizeBytes: 11,
          }),
        };
      }

      if (url === '/api/uploads/media/read-url') {
        return {
          ok: true,
          json: async () => ({
            success: true,
            signedUrl: 'https://storage.example.test/signed/reference.png',
            expiresInSeconds: 3600,
          }),
        };
      }

      throw new Error(`Unexpected fetch: ${url}`);
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('does not reserve storage for a cancelled upload', async () => {
    const { uploadMediaToTemporaryStorage } = await import('@/lib/temporary-media-upload');
    const signal = AbortSignal.abort();
    await expect(uploadMediaToTemporaryStorage(new File(['image'], 'image.png'), { signal }))
      .rejects.toMatchObject({ name: 'UploadCancelledError' });
    expect(fetch).not.toHaveBeenCalled();
  });

  // A creator's press uploads for the account it was pressed for: another account signing in from
  // another tab meanwhile would have the file staged in that account's folder.
  it('goes up only under the session of the account it is for', async () => {
    stubXhr();
    const { uploadMediaToTemporaryStorage } = await import('@/lib/temporary-media-upload');
    await expect(uploadMediaToTemporaryStorage(new File(['image'], 'image.png', { type: 'image/png' }), { userId: 'user-2' }))
      .rejects.toMatchObject({ name: 'UploadCancelledError' });
    expect(fetch).not.toHaveBeenCalled();

    await expect(uploadMediaToTemporaryStorage(new File(['image'], 'image.png', { type: 'image/png' }), { userId: 'user-1' }))
      .resolves.toMatchObject({ storagePath: 'uploads/user-1/reference.png' });
  });

  it('carries cancellation through preparation, finalization and preview signing', async () => {
    stubXhr();
    const { uploadMediaToTemporaryStorage } = await import('@/lib/temporary-media-upload');
    const signal = new AbortController().signal;
    await uploadMediaToTemporaryStorage(new File(['image'], 'image.png', { type: 'image/png' }), { signal });
    for (const endpoint of ['/api/uploads/media/sign', '/api/uploads/finalize', '/api/uploads/media/read-url']) {
      expect(fetch).toHaveBeenCalledWith(endpoint, expect.objectContaining({ signal }));
    }
  });

  it('uploads temporary media through a backend-issued signed upload intent', async () => {
    const sent = stubXhr();
    const { uploadMediaToTemporaryStorage } = await import('@/lib/temporary-media-upload');
    const file = new File(['image-bytes'], 'Reference Image.PNG', { type: 'image/png' });
    const progress: number[] = [];

    await expect(uploadMediaToTemporaryStorage(file, {
      onProgress: ({ fraction }) => progress.push(fraction),
    })).resolves.toEqual({
      signedUrl: 'https://storage.example.test/signed/reference.png',
      storagePath: 'uploads/user-1/reference.png',
    });

    expect(fetch).toHaveBeenCalledWith('/api/uploads/media/sign', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer access-token',
      },
      body: JSON.stringify({
        fileName: 'Reference Image.PNG',
        mimeType: 'image/png',
        kind: 'image',
        sizeBytes: file.size,
      }),
    });
    // The signed URL from the sign response is used directly; supabase-js is no
    // longer in the upload path at all.
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      method: 'PUT',
      url: 'https://storage.example.test/upload',
      headers: {
        // Publish copies staged objects into the public bucket carrying this
        // header, so it has to match the public 300s policy.
        'cache-control': 'max-age=86400',
        'content-type': 'image/png',
        'x-upsert': 'false',
      },
      body: file,
    });
    expect(supabaseMocks.uploadToSignedUrl).not.toHaveBeenCalled();
    expect(progress).toEqual([0.5, 1]);
    expect(fetch).toHaveBeenCalledWith('/api/uploads/media/read-url', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer access-token',
      },
      body: JSON.stringify({
        storagePath: 'uploads/user-1/reference.png',
      }),
    });
    expect(supabaseMocks.createSignedUrl).not.toHaveBeenCalled();
    expect(supabaseMocks.upload).not.toHaveBeenCalled();
  });

  // Chrome names an .m4a file audio/x-m4a; the sign step keeps it as audio/mp4 and
  // answers with that name, and the file is stored under it.
  it('sends the file under the type the sign step answers with', async () => {
    const sent = stubXhr();
    // The sign request is the first call.
    vi.mocked(fetch).mockImplementationOnce(async () => (
      { ok: true, json: async () => ({ ...SIGNED_INTENT, contentType: 'audio/mp4' }) } as Response
    ));
    const { uploadMediaToTemporaryStorage } = await import('@/lib/temporary-media-upload');
    const file = new File(['voice'], 'Voice Memo.m4a', { type: 'audio/x-m4a' });

    await uploadMediaToTemporaryStorage(file);

    expect(fetch).toHaveBeenCalledWith('/api/uploads/media/sign', expect.objectContaining({
      body: JSON.stringify({
        fileName: 'Voice Memo.m4a',
        mimeType: 'audio/x-m4a',
        kind: 'audio',
        sizeBytes: file.size,
      }),
    }));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.headers['content-type']).toBe('audio/mp4');
  });

  describe('of several files at once', () => {
    /** The server's side of it: every signed upload holds the bucket's largest file until it is finalized. */
    function stubReservingServer(leftOpen = 0) {
      const open = new Set(Array.from({ length: leftOpen }, (_, index) => `left-${index}`));
      const signed: string[] = [];
      let most = 0;
      let nextId = 0;
      const answer = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });
      vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        await new Promise((resolve) => setTimeout(resolve, 1));
        const url = String(input);
        const body = JSON.parse(String(init?.body ?? '{}'));
        if (url === '/api/uploads/media/sign') {
          if ((open.size + 1) * MAX_TEMPORARY_UPLOAD_SURFACE_BYTES > UPLOAD_BYTE_ADMISSION_POLICY.perUserBytes) {
            return answer({ error: 'Too many upload bytes are already reserved. Finish or retry these uploads later.', code: 'UPLOAD_BYTES_LIMIT' }, 429);
          }
          const uploadId = `upload-${nextId += 1}`;
          open.add(uploadId);
          most = Math.max(most, open.size);
          signed.push(body.fileName);
          return answer({ ...SIGNED_INTENT, uploadId, path: `user-1/${uploadId}`, storagePath: `uploads/user-1/${uploadId}` });
        }
        if (url === '/api/uploads/finalize') {
          open.delete(body.uploadId);
          return answer({ success: true, bucket: 'uploads', path: `user-1/${body.uploadId}`, storagePath: `uploads/user-1/${body.uploadId}`, contentType: 'image/png', sizeBytes: 11 });
        }
        return answer({ success: true, signedUrl: `https://signed.example.com/${body.storagePath}`, expiresInSeconds: 3600 });
      }));
      return { signed, most: () => most };
    }
    const pictures = (count: number) => Array.from({ length: count }, (_, index) => new File(['picture'], `${index + 1}.png`, { type: 'image/png' }));

    it('sends as many as a model takes without asking for more room than an account has', async () => {
      stubXhr();
      const server = stubReservingServer();
      const { uploadMediaToTemporaryStorage, UPLOADS_AT_ONCE } = await import('@/lib/temporary-media-upload');

      const landed = await Promise.all(pictures(14).map((file) => uploadMediaToTemporaryStorage(file)));
      expect(new Set(landed.map(({ storagePath }) => storagePath)).size).toBe(14);
      expect(server.signed).toEqual(pictures(14).map(({ name }) => name));
      expect(server.most()).toBe(UPLOADS_AT_ONCE);
    });

    it('has room on the next press when the files of the last one died on their way, their places still held', async () => {
      stubXhr();
      const { uploadMediaToTemporaryStorage, UPLOADS_AT_ONCE } = await import('@/lib/temporary-media-upload');
      stubReservingServer(UPLOADS_AT_ONCE);

      expect(await Promise.all(pictures(9).map((file) => uploadMediaToTemporaryStorage(file)))).toHaveLength(9);
    });

    it('sends a support photo at once, however many of a run\'s files are on their way', async () => {
      stubXhr();
      const server = stubReservingServer();
      let arrive = () => {};
      const arrived = new Promise<void>((resolve) => { arrive = resolve; });
      const answer = vi.mocked(fetch).getMockImplementation()!;
      vi.mocked(fetch).mockImplementation(async (input, init) => {
        // Only the run's own files hang; the photo lands.
        if (String(input) === '/api/uploads/finalize' && !String(init?.body).includes(`upload-${UPLOADS_AT_ONCE + 1}`)) await arrived;
        if (String(input) === '/api/support/conversation') return new Response('{}', { status: 500 });
        return answer(input, init);
      });
      const { uploadMediaToTemporaryStorage, UPLOADS_AT_ONCE } = await import('@/lib/temporary-media-upload');
      const { createAccountSupportTransport } = await import('@/components/support-chat/support-chat-transports');
      const run = pictures(UPLOADS_AT_ONCE + 1).map((file) => uploadMediaToTemporaryStorage(file));
      await vi.waitFor(() => expect(server.signed).toHaveLength(UPLOADS_AT_ONCE));

      void createAccountSupportTransport(async () => ({})).send({
        body: 'It looks like this.', clientMessageId: 'message-1', replyToMessageId: null, photo: new File(['photo'], 'support.png', { type: 'image/png' }),
      });
      await vi.waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input) === '/api/support/conversation')).toBe(true));
      expect(server.signed.at(-1)).toBe('support.png');
      arrive();
      await Promise.all(run);
    });

    it('gives a failed file\'s turn to the next', async () => {
      stubXhr();
      const server = stubReservingServer();
      const answer = vi.mocked(fetch).getMockImplementation()!;
      vi.mocked(fetch).mockImplementation(async (input, init) => {
        if (String(init?.body).includes('"fileName":"2.png"')) throw new Error('offline');
        return answer(input, init);
      });
      const { uploadMediaToTemporaryStorage } = await import('@/lib/temporary-media-upload');

      const results = await Promise.allSettled(pictures(8).map((file) => uploadMediaToTemporaryStorage(file)));
      expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected', ...Array(6).fill('fulfilled')]);
      expect(server.signed).toHaveLength(7);
    });

    it('lets go at once of a file that is called off while it waits, and never asks for its place', async () => {
      stubXhr();
      const server = stubReservingServer();
      const { uploadMediaToTemporaryStorage, UPLOADS_AT_ONCE } = await import('@/lib/temporary-media-upload');
      const controller = new AbortController();
      const files = pictures(UPLOADS_AT_ONCE + 2);
      const ahead = files.slice(0, UPLOADS_AT_ONCE).map((file) => uploadMediaToTemporaryStorage(file));
      const waiting = uploadMediaToTemporaryStorage(files[UPLOADS_AT_ONCE], { signal: controller.signal });
      const behind = uploadMediaToTemporaryStorage(files[UPLOADS_AT_ONCE + 1]);

      controller.abort();
      await expect(waiting).rejects.toMatchObject({ name: 'UploadCancelledError' });
      expect(server.signed).toEqual([]);
      await Promise.all([...ahead, behind]);
      expect(server.signed).not.toContain(files[UPLOADS_AT_ONCE].name);
    });

    it('goes up only under the session of its own account, however long it waited', async () => {
      stubXhr();
      const server = stubReservingServer();
      // The first files stay on their way until the other account has signed in.
      let arrive = () => {};
      const arrived = new Promise<void>((resolve) => { arrive = resolve; });
      const answer = vi.mocked(fetch).getMockImplementation()!;
      vi.mocked(fetch).mockImplementation(async (input, init) => {
        if (String(input) === '/api/uploads/finalize') await arrived;
        return answer(input, init);
      });
      const { uploadMediaToTemporaryStorage, UPLOADS_AT_ONCE } = await import('@/lib/temporary-media-upload');
      const uploads = pictures(UPLOADS_AT_ONCE + 1).map((file) => uploadMediaToTemporaryStorage(file, { userId: 'user-1' }));
      const settled = Promise.allSettled(uploads);
      await vi.waitFor(() => expect(server.signed).toHaveLength(UPLOADS_AT_ONCE));
      supabaseMocks.getSession.mockResolvedValue({ data: { session: { access_token: 'other-token', user: { id: 'user-2' } } }, error: null });
      arrive();

      expect((await settled).map(({ status }) => status)).toEqual([...Array(UPLOADS_AT_ONCE).fill('fulfilled'), 'rejected']);
      expect(server.signed).toHaveLength(UPLOADS_AT_ONCE);
    });
  });

  it('takes its options second, with no owner id it never read', async () => {
    const sent = stubXhr();
    const { uploadMediaToTemporaryStorage } = await import('@/lib/temporary-media-upload');
    const progress: number[] = [];

    await expect(uploadMediaToTemporaryStorage(
      new File(['image-bytes'], 'reference.png', { type: 'image/png' }),
      { onProgress: ({ fraction }) => progress.push(fraction) },
    )).resolves.toMatchObject({ storagePath: 'uploads/user-1/reference.png' });
    expect(sent).toHaveLength(1);
    expect(progress).toEqual([0.5, 1]);

    await expect(uploadMediaToTemporaryStorage(new File(['image'], 'image.png'), { signal: AbortSignal.abort() }))
      .rejects.toMatchObject({ name: 'UploadCancelledError' });
  });
});

describe('refreshTemporaryMediaUrl', () => {
  beforeEach(() => {
    supabaseMocks.getSession.mockReset();
    supabaseMocks.getSession.mockResolvedValue({
      data: { session: { access_token: 'access-token', user: { id: 'user-1' } } },
      error: null,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renews the link of media already staged instead of uploading it again', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      success: true,
      signedUrl: 'https://storage.example.test/signed/again.png',
      expiresInSeconds: 3600,
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { refreshTemporaryMediaUrl } = await import('@/lib/temporary-media-upload');

    await expect(refreshTemporaryMediaUrl('uploads/user-1/reference.png'))
      .resolves.toBe('https://storage.example.test/signed/again.png');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/uploads/media/read-url', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer access-token',
      },
      body: JSON.stringify({ storagePath: 'uploads/user-1/reference.png' }),
    });
  });

  it('says when the staged object is gone, so the creator uploads the file again', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      code: MEDIA_OBJECT_NOT_FOUND_CODE,
      error: 'That upload is no longer available.',
    }), { status: 404 })));
    const { refreshTemporaryMediaUrl, TemporaryMediaReadUrlError } = await import('@/lib/temporary-media-upload');

    const error = await refreshTemporaryMediaUrl('uploads/user-1/old.png').catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(TemporaryMediaReadUrlError);
    expect(error).toMatchObject({
      message: 'That upload is no longer available.',
      status: 404,
      code: 'MEDIA_OBJECT_NOT_FOUND',
    });
  });

  it('keeps the status of a failure whose body is not JSON', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Bad Gateway</html>', { status: 502 })));
    const { refreshTemporaryMediaUrl } = await import('@/lib/temporary-media-upload');

    await expect(refreshTemporaryMediaUrl('uploads/user-1/reference.png'))
      .rejects.toMatchObject({ status: 502, code: null, message: 'Failed to prepare media preview.' });
  });

  it('needs a signed-in session', async () => {
    supabaseMocks.getSession.mockResolvedValue({ data: { session: null }, error: null });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { refreshTemporaryMediaUrl } = await import('@/lib/temporary-media-upload');

    await expect(refreshTemporaryMediaUrl('uploads/user-1/reference.png')).rejects.toThrow('Please log in to upload files.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('signs nothing again under a session another account has taken since the press', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { refreshTemporaryMediaUrl } = await import('@/lib/temporary-media-upload');

    await expect(refreshTemporaryMediaUrl('uploads/user-1/reference.png', { userId: 'user-2' }))
      .rejects.toMatchObject({ name: 'UploadCancelledError' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('TEMPORARY_MEDIA_UPLOAD_LIMITS', () => {
  it('holds the same byte caps as the sign step', async () => {
    const { TEMPORARY_MEDIA_UPLOAD_LIMITS } = await import('@/lib/temporary-media-upload');

    expect(TEMPORARY_MEDIA_UPLOAD_LIMITS.maxBytesByKind).toEqual(MAX_UPLOAD_BYTES_BY_KIND);
  });

  it('allows exactly the types the sign step allows', async () => {
    const { TEMPORARY_MEDIA_UPLOAD_LIMITS } = await import('@/lib/temporary-media-upload');
    const candidates = [
      ...Object.values(STORAGE_MEDIA_MIME_TYPES).flat(),
      'audio/x-m4a',
      'audio/vnd.wave',
      'audio/flac',
      'video/x-matroska',
      'image/bmp',
      'image/svg+xml',
      'IMAGE/PNG',
      '',
    ];

    for (const kind of ['image', 'video', 'audio'] as const) {
      for (const type of candidates) {
        expect(TEMPORARY_MEDIA_UPLOAD_LIMITS.isAllowedMimeType(kind, type), `${kind} ${type}`)
          .toBe(await signStepTakes(kind, type));
      }
    }
    // Chrome names an .m4a file audio/x-m4a, and Apple's type database names a .wav audio/vnd.wave.
    expect(TEMPORARY_MEDIA_UPLOAD_LIMITS.isAllowedMimeType('audio', 'audio/x-m4a')).toBe(true);
    expect(TEMPORARY_MEDIA_UPLOAD_LIMITS.isAllowedMimeType('audio', 'audio/vnd.wave')).toBe(true);
    expect(TEMPORARY_MEDIA_UPLOAD_LIMITS.isAllowedMimeType('video', 'audio/x-m4a')).toBe(false);
    expect(TEMPORARY_MEDIA_UPLOAD_LIMITS.isAllowedMimeType('video', 'video/quicktime')).toBe(true);
  });
});
