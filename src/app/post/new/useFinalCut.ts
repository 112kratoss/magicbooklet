'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import {
  POST_VIDEO_DURATION_LIMIT_MESSAGE,
  POST_VIDEO_MAX_DURATION_SECONDS,
} from '@/lib/post-video-limits';
import { TEMPORARY_MEDIA_UPLOAD_LIMITS, uploadMediaToTemporaryStorage } from '@/lib/temporary-media-upload';
import { isUploadCancelledError } from '@/lib/upload-queue';
import { readVideoDurationSeconds } from '@/lib/video-metadata-probe';

import {
  PROJECT_REFUSALS,
  type ProjectEditBody,
  type StagedFinalCut,
} from '../../../../ugc-mobile/lib/post-project-policy/post-project-policy';

/** A picture or clip as the editor draws it. */
export interface FinalCutView {
  mediaKind: 'image' | 'video';
  url: string;
  posterUrl: string | null;
  name: string | null;
  durationSeconds: number | null;
}

/** The final cut a project has: its row, and how it is drawn. */
export type SavedFinalCut = { mediaId: string; view: FinalCutView };

/**
 * The project's final cut in its editor (owner, 2026-12-23): the one it has (`kept`), or a file
 * chosen here, which goes up as soon as it is chosen so that publishing does not wait for it.
 */
export type FinalCut =
  | ({ status: 'kept' } & SavedFinalCut)
  | { status: 'uploading'; view: FinalCutView; file: File; percent: number }
  | { status: 'failed'; view: FinalCutView; file: File; message: string }
  | { status: 'staged'; view: FinalCutView; file: File; staged: StagedFinalCut };

function kindOf(contentType: string): 'image' | 'video' | null {
  if (contentType.startsWith('video/')) return 'video';
  return contentType.startsWith('image/') ? 'image' : null;
}

/** Why a file cannot be a final cut, as far as the browser can tell before it goes up; null when it can. */
export function finalCutRefusal(file: Pick<File, 'type' | 'size'>, durationSeconds: number | null): string | null {
  const kind = kindOf(file.type);
  if (!kind || !TEMPORARY_MEDIA_UPLOAD_LIMITS.isAllowedMimeType(kind, file.type)) return PROJECT_REFUSALS.PROJECT_FINAL_CUT;
  const limit = TEMPORARY_MEDIA_UPLOAD_LIMITS.maxBytesByKind[kind];
  if (file.size > limit) return `${kind === 'video' ? 'Videos' : 'Pictures'} must be ${limit / 1024 / 1024} MB or smaller.`;
  return durationSeconds !== null && durationSeconds > POST_VIDEO_MAX_DURATION_SECONDS
    ? POST_VIDEO_DURATION_LIMIT_MESSAGE
    : null;
}

export function useFinalCut({ initial, userId }: { initial: SavedFinalCut | null; userId: string | undefined }) {
  // What the project had as the editor opened: leaving it as it is changes nothing.
  const [saved] = useState<FinalCut | null>(() => (initial ? { status: 'kept', ...initial } : null));
  const [cut, setCut] = useState<FinalCut | null>(saved);
  const [refusal, setRefusal] = useState<string | null>(null);
  // A file just chosen, whose length is being read before it goes up: a save waits for it too.
  const [isReading, setIsReading] = useState(false);
  const choiceRef = useRef(0);
  const uploadRef = useRef<AbortController | null>(null);
  const addressesRef = useRef<string[]>([]);

  // The files' own addresses last as long as the editor.
  useEffect(() => () => {
    choiceRef.current += 1;
    uploadRef.current?.abort();
    for (const address of addressesRef.current) URL.revokeObjectURL(address);
  }, []);

  const upload = useCallback(async (file: File, view: FinalCutView) => {
    uploadRef.current?.abort();
    const controller = new AbortController();
    uploadRef.current = controller;
    const isCurrent = () => uploadRef.current === controller && !controller.signal.aborted;
    setCut({ status: 'uploading', view, file, percent: 0 });
    try {
      const { storagePath } = await uploadMediaToTemporaryStorage(file, {
        signal: controller.signal,
        userId,
        onProgress: ({ fraction }) => {
          if (isCurrent()) setCut({ status: 'uploading', view, file, percent: Math.round(fraction * 100) });
        },
      });
      if (!isCurrent()) return;
      setCut({
        status: 'staged',
        view,
        file,
        staged: {
          storagePath,
          originalName: file.name,
          contentType: file.type,
          ...(view.durationSeconds === null ? {} : { durationSeconds: view.durationSeconds }),
        },
      });
    } catch (error) {
      if (!isCurrent() || isUploadCancelledError(error)) return;
      setCut({
        status: 'failed',
        view,
        file,
        message: error instanceof Error && error.message ? error.message : 'It could not be uploaded.',
      });
    }
  }, [userId]);

  /** Takes a file in, or says why not and leaves what is there. */
  const choose = useCallback(async (file: File) => {
    choiceRef.current += 1;
    const choice = choiceRef.current;
    setRefusal(null);
    setIsReading(true);
    const mediaKind = kindOf(file.type);
    const durationSeconds = mediaKind === 'video' ? await readVideoDurationSeconds(file) : null;
    // Another file was chosen meanwhile, the cut was taken off, or the editor closed.
    if (choice !== choiceRef.current) return;
    setIsReading(false);
    const refused = finalCutRefusal(file, durationSeconds);
    if (refused || !mediaKind) {
      setRefusal(refused);
      return;
    }
    const url = URL.createObjectURL(file);
    addressesRef.current.push(url);
    void upload(file, { mediaKind, url, posterUrl: null, name: file.name, durationSeconds });
  }, [upload]);

  const retry = useCallback(() => {
    if (cut?.status === 'failed') void upload(cut.file, cut.view);
  }, [cut, upload]);

  const stop = useCallback(() => {
    choiceRef.current += 1;
    uploadRef.current?.abort();
    setIsReading(false);
    setRefusal(null);
  }, []);

  /** Takes off what is shown. A file chosen here gives way to the final cut the project has. */
  const remove = useCallback(() => {
    stop();
    setCut((current) => (current?.status === 'kept' ? null : saved));
  }, [saved, stop]);

  /** Puts back the project's own after it was taken off. */
  const restore = useCallback(() => {
    stop();
    setCut(saved);
  }, [saved, stop]);

  /** The server could not use the file that went up (it was cleared meanwhile): offered to go up again. */
  const refuse = useCallback((message: string) => {
    setCut((current) => (
      current?.status === 'staged' ? { status: 'failed', view: current.view, file: current.file, message } : current
    ));
  }, []);

  return { cut, saved, changed: cut !== saved, isReading, refusal, say: setRefusal, choose, retry, remove, restore, refuse };
}

export type FinalCutHandle = ReturnType<typeof useFinalCut>;

/** What a save says of it (`ProjectEditBody`): the project's own, the file that went up, or none. Undefined while none is ready. */
export function finalCutOfSave(cut: FinalCut | null): ProjectEditBody['finalCut'] | undefined {
  if (!cut) return null;
  if (cut.status === 'kept') return { mediaId: cut.mediaId };
  return cut.status === 'staged' ? cut.staged : undefined;
}
