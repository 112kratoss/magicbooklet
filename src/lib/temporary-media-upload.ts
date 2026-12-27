import { readJsonResponse } from '@/lib/read-json-response';
import { supabase } from '@/lib/supabase';
import {
  resolveSignedUploadUrl,
  uploadFileToSignedUrl,
  type SignedUrlUploadProgress,
} from '@/lib/signed-url-upload';
import {
  canonicalStorageMediaMimeType,
  isAllowedStorageMediaMimeType,
  type StorageMediaKind,
} from '@/lib/storage-upload-mime-policy';
import { finalizeSignedUpload } from '@/lib/upload-finalize-client';
import { UploadCancelledError } from '@/lib/upload-queue';
import { createUploadTurns } from '@/lib/upload-turns';

type TemporaryMediaUploadIntent = {
  success: boolean;
  uploadId: string;
  bucket: 'uploads';
  path: string;
  storagePath: string;
  token: string;
  signedUploadUrl: string | null;
  expiresInSeconds: number;
  /** The type the upload is kept under: an .m4a Chrome names audio/x-m4a is kept as audio/mp4. */
  contentType?: string;
};

type TemporaryMediaReadUrlResponse = {
  success: boolean;
  signedUrl: string;
  expiresInSeconds: number;
};

export type TemporaryMediaUploadOptions = {
  onProgress?: (progress: SignedUrlUploadProgress) => void;
  signal?: AbortSignal;
  /**
   * Goes up without waiting its turn: a support photo, whose time limit runs from the press and which
   * holds the messages behind it.
   */
  atOnce?: boolean;
  /**
   * The account the file goes up for. Under a session another account has taken since (it signed
   * in from another tab), the file does not go: it would be staged in that account's folder.
   */
  userId?: string;
};

export type TemporaryMediaUpload = { signedUrl: string; storagePath: string };

/**
 * What the sign step refuses, for a picker to check when a file is added
 * rather than after the creator presses Generate. The byte caps copy
 * MAX_UPLOAD_BYTES_BY_KIND in temporary-media-upload-sign.ts, which is server
 * code a client bundle cannot import; a test holds the two equal. The type
 * check is the sign step's own: an alias reads as the type it names, which the
 * allow-list then judges.
 */
export const TEMPORARY_MEDIA_UPLOAD_LIMITS = {
  maxBytesByKind: {
    image: 25 * 1024 * 1024,
    video: 250 * 1024 * 1024,
    audio: 50 * 1024 * 1024,
  } as const satisfies Record<StorageMediaKind, number>,
  isAllowedMimeType: (kind: StorageMediaKind, type: string): boolean => (
    isAllowedStorageMediaMimeType(kind, canonicalStorageMediaMimeType(type))
  ),
};

/**
 * How many files a tab sends through here at once, as the post composer and the app do. A signed upload
 * holds the bucket's largest file, 250 MB, of the account's 1 GB until it is finalized, whatever its own
 * size, so five pictures sent together were refused for want of room. The other half is for files that
 * died on their way, whose places the server keeps for a day or two, another tab and the phone.
 */
export const UPLOADS_AT_ONCE = 2;
const inTurn = createUploadTurns(UPLOADS_AT_ONCE);

/**
 * A read-url refusal. `status` 404 with `code` MEDIA_OBJECT_NOT_FOUND means the
 * staged object is gone (the reclaim sweep took it) and the file must be
 * uploaded again; anything else may pass on a retry.
 */
export class TemporaryMediaReadUrlError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string | null = null,
  ) {
    super(message);
    this.name = 'TemporaryMediaReadUrlError';
  }
}

function inferUploadKind(file: File): 'image' | 'video' | 'audio' {
  if (file.type.startsWith('video/')) {
    return 'video';
  }
  if (file.type.startsWith('audio/')) {
    return 'audio';
  }
  return 'image';
}

async function requestTemporaryMediaReadUrl(
  accessToken: string,
  storagePath: string,
  signal: AbortSignal | undefined,
): Promise<string> {
  const response = await fetch('/api/uploads/media/read-url', {
    method: 'POST',
    ...(signal ? { signal } : {}),
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ storagePath }),
  });

  let readUrl: Partial<TemporaryMediaReadUrlResponse> & { error?: string; code?: string } = {};
  try {
    readUrl = await response.json();
  } catch {
    // A gateway page instead of JSON: the status below still says what happened.
  }
  if (!response.ok || !readUrl.signedUrl) {
    throw new TemporaryMediaReadUrlError(
      readUrl.error || 'Failed to prepare media preview.',
      response.ok ? 502 : response.status,
      typeof readUrl.code === 'string' ? readUrl.code : null,
    );
  }
  return readUrl.signedUrl;
}

/**
 * A fresh signed link for media already staged in `uploads`, so a reference
 * the creator sends again goes as its staged path instead of being uploaded
 * a second time.
 */
export async function refreshTemporaryMediaUrl(
  storagePath: string,
  { signal, userId }: Pick<TemporaryMediaUploadOptions, 'signal' | 'userId'> = {},
): Promise<string> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) {
    throw new Error('Please log in to upload files.');
  }
  if (userId && session.user.id !== userId) throw new UploadCancelledError();
  return requestTemporaryMediaReadUrl(session.access_token, storagePath, signal);
}

export function uploadMediaToTemporaryStorage(
  file: File,
  options: TemporaryMediaUploadOptions = {},
): Promise<TemporaryMediaUpload> {
  return options.atOnce ? uploadNow(file, options) : inTurn(() => uploadNow(file, options), options.signal);
}

/** Who is signed in is read here, once the file's turn has come: it may have waited a while. */
async function uploadNow(file: File, options: TemporaryMediaUploadOptions): Promise<TemporaryMediaUpload> {
  if (options.signal?.aborted) throw new UploadCancelledError();
  const { data: { session } } = await supabase.auth.getSession();
  if (options.signal?.aborted) throw new UploadCancelledError();
  if (!session?.access_token) {
    throw new Error('Please log in to upload files.');
  }
  if (options.userId && session.user.id !== options.userId) throw new UploadCancelledError();

  const mimeType = file.type || 'application/octet-stream';
  const response = await fetch('/api/uploads/media/sign', {
    method: 'POST',
    ...(options.signal ? { signal: options.signal } : {}),
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify({
      fileName: file.name || 'media.bin',
      mimeType,
      kind: inferUploadKind(file),
      sizeBytes: file.size,
    }),
  });

  const uploadIntent = await readJsonResponse(response) as Partial<TemporaryMediaUploadIntent> & { error?: string };
  if (!response.ok) {
    throw new Error(uploadIntent.error || 'Failed to prepare media upload.');
  }

  if (
    uploadIntent.bucket !== 'uploads'
    || !uploadIntent.path
    || !uploadIntent.storagePath
    || !uploadIntent.uploadId
    || !uploadIntent.token
  ) {
    throw new Error('Media upload response was invalid.');
  }

  // Raw PUT rather than supabase-js: uploadToSignedUrl goes through fetch, which
  // cannot report upload progress or be cancelled mid-transfer.
  await uploadFileToSignedUrl(
    file,
    resolveSignedUploadUrl({
      bucket: uploadIntent.bucket,
      path: uploadIntent.path,
      token: uploadIntent.token,
      signedUploadUrl: uploadIntent.signedUploadUrl,
    }),
    {
      // Sent under the type the sign step keeps, which finalize checks the stored object against.
      mimeType: uploadIntent.contentType || mimeType,
      onProgress: options.onProgress,
      signal: options.signal,
    },
  );

  const finalized = await finalizeSignedUpload(
    session.access_token,
    uploadIntent.uploadId,
    options.signal,
  );
  if (finalized.bucket !== uploadIntent.bucket || finalized.path !== uploadIntent.path) {
    throw new Error('Finalized media upload did not match its signed target.');
  }

  return {
    signedUrl: await requestTemporaryMediaReadUrl(session.access_token, finalized.storagePath, options.signal),
    storagePath: finalized.storagePath,
  };
}
