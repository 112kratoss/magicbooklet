import type { ImagePickerAsset } from 'expo-image-picker';
import { useEffect, useRef, useState } from 'react';

import { useAuth } from '@/lib/auth';
import { assetDurationSeconds, getPostMediaPickRefusal, pickMediaList, uploadPickedMedia } from '@/lib/media';
import type { ProjectEditBody, StagedFinalCut } from '@/lib/post-project-policy/post-project-policy';
import { isUploadCancelledError } from '@/lib/upload-file';

/** A picture or clip as the editor draws it. */
export interface FinalCutView {
  mediaKind: 'image' | 'video';
  url: string;
  posterUrl: string | null;
  durationSeconds: number | null;
}

/** The final cut a project has: its row, and how it is drawn. */
export type SavedFinalCut = { mediaId: string; view: FinalCutView };

/**
 * The project's final cut in the app's editor (owner, 2026-12-23): the one it has (`kept`), or a
 * file chosen here, which goes up as soon as it is chosen so that publishing does not wait for it.
 */
export type FinalCut =
  | ({ status: 'kept' } & SavedFinalCut)
  | { status: 'uploading'; view: FinalCutView; file: ImagePickerAsset; percent: number }
  | { status: 'failed'; view: FinalCutView; file: ImagePickerAsset; message: string }
  | { status: 'staged'; view: FinalCutView; file: ImagePickerAsset; staged: StagedFinalCut };

export function useFinalCut(initial: SavedFinalCut | null) {
  const { api } = useAuth();
  // What the project had as the editor opened: leaving it as it is changes nothing.
  const [saved] = useState<FinalCut | null>(() => (initial ? { status: 'kept', ...initial } : null));
  const [cut, setCut] = useState<FinalCut | null>(saved);
  const [refusal, setRefusal] = useState<string | null>(null);
  // The phone's own picker is open, or is still handing the file over: a save waits for it too.
  const [isPicking, setIsPicking] = useState(false);
  const uploadRef = useRef<AbortController | null>(null);
  // The editor was left: what goes up for it stops, and a file the phone still hands over never starts.
  const isGone = useRef(false);
  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
      uploadRef.current?.abort();
    };
  }, []);

  const upload = (file: ImagePickerAsset, view: FinalCutView) => {
    uploadRef.current?.abort();
    const controller = new AbortController();
    uploadRef.current = controller;
    const isCurrent = () => uploadRef.current === controller && !controller.signal.aborted;
    let shown = 0;
    setCut({ status: 'uploading', view, file, percent: 0 });
    void uploadPickedMedia(file.uri, {
      api,
      fileName: file.fileName,
      mimeType: file.mimeType,
      kind: view.mediaKind,
      durationSeconds: view.durationSeconds,
      sizeBytes: file.fileSize ?? null,
      signal: controller.signal,
      onProgress: ({ bytesSent, totalBytes }) => {
        const percent = totalBytes > 0 ? Math.min(100, Math.round((bytesSent / totalBytes) * 100)) : 0;
        if (percent === shown || !isCurrent()) return;
        shown = percent;
        setCut({ status: 'uploading', view, file, percent });
      },
    }).then((uploaded) => {
      if (!isCurrent()) return;
      setCut({
        status: 'staged',
        view,
        file,
        staged: {
          storagePath: uploaded.storagePath,
          originalName: uploaded.fileName,
          contentType: uploaded.mimeType,
          ...(view.durationSeconds === null ? {} : { durationSeconds: view.durationSeconds }),
        },
      });
    }).catch((error: unknown) => {
      if (!isCurrent() || isUploadCancelledError(error)) return;
      setCut({ status: 'failed', view, file, message: error instanceof Error && error.message ? error.message : 'It could not be uploaded.' });
    });
  };

  /** Opens the phone's library and takes a file in, or says why not and leaves what is there. */
  const pick = () => {
    if (isPicking) return;
    setRefusal(null);
    setIsPicking(true);
    void pickMediaList('mixed').then(([file]) => {
      if (!file || isGone.current) return;
      const refused = getPostMediaPickRefusal(file);
      if (refused) {
        setRefusal(refused);
        return;
      }
      const isClip = file.type === 'video' || Boolean(file.mimeType?.startsWith('video/'));
      upload(file, {
        mediaKind: isClip ? 'video' : 'image',
        url: file.uri,
        posterUrl: null,
        durationSeconds: isClip ? assetDurationSeconds(file.duration) : null,
      });
    }).catch((error: unknown) => {
      setRefusal(error instanceof Error && error.message ? error.message : 'Your library could not be opened. Try again.');
    }).finally(() => setIsPicking(false));
  };

  const retry = () => {
    if (cut?.status === 'failed') upload(cut.file, cut.view);
  };

  const stop = () => {
    uploadRef.current?.abort();
    setRefusal(null);
  };

  /** Takes off what is shown. A file chosen here gives way to the final cut the project has. */
  const remove = () => {
    stop();
    setCut(cut?.status === 'kept' ? null : saved);
  };

  /** Puts back the project's own after it was taken off. */
  const restore = () => {
    stop();
    setCut(saved);
  };

  /** The server could not use the file that went up (it was cleared meanwhile): offered to go up again. */
  const refuse = (message: string) => {
    setCut((current) => (
      current?.status === 'staged' ? { status: 'failed', view: current.view, file: current.file, message } : current
    ));
  };

  return { cut, saved, changed: cut !== saved || isPicking, isPicking, refusal, pick, retry, remove, restore, refuse };
}

export type FinalCutHandle = ReturnType<typeof useFinalCut>;

/** What a save says of it (`ProjectEditBody`): the project's own, the file that went up, or none. Undefined while none is ready. */
export function finalCutOfSave(cut: FinalCut | null): ProjectEditBody['finalCut'] | undefined {
  if (!cut) return null;
  if (cut.status === 'kept') return { mediaId: cut.mediaId };
  return cut.status === 'staged' ? cut.staged : undefined;
}
