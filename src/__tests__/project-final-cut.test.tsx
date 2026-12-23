import { act, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import ProjectFinalCut from '@/app/post/new/ProjectFinalCut';
import { finalCutOfSave, finalCutRefusal, useFinalCut, type FinalCutHandle, type SavedFinalCut } from '@/app/post/new/useFinalCut';
import { UploadCancelledError } from '@/lib/upload-queue';

vi.mock('@/lib/supabase', () => ({ supabase: {} }));
const uploadMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/temporary-media-upload', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/temporary-media-upload')>(),
  uploadMediaToTemporaryStorage: uploadMock,
}));
const lengthMock = vi.hoisted(() => vi.fn(async (): Promise<number | null> => 14));
vi.mock('@/lib/video-metadata-probe', () => ({ readVideoDurationSeconds: lengthMock }));

const MB = 1024 * 1024;
const KEPT: SavedFinalCut = {
  mediaId: 'row-cut',
  view: { mediaKind: 'video', url: 'https://media.example/cut.mp4', posterUrl: null, name: 'part-1.mp4', durationSeconds: 177 },
};
const THE_KEPT_ONE = { mediaId: 'row-cut' };

describe('finalCutRefusal', () => {
  it('takes a clip or a picture the site can publish', () => {
    expect(finalCutRefusal({ type: 'video/mp4', size: 39 * MB }, 177)).toBeNull();
    expect(finalCutRefusal({ type: 'image/png', size: 2 * MB }, null)).toBeNull();
    // A length the browser could not read is the server's to check.
    expect(finalCutRefusal({ type: 'video/mp4', size: 39 * MB }, null)).toBeNull();
  });

  it('says why another file cannot be one', () => {
    expect(finalCutRefusal({ type: 'application/pdf', size: MB }, null)).toBe('The final cut must be one picture or clip you uploaded.');
    expect(finalCutRefusal({ type: '', size: MB }, null)).toBe('The final cut must be one picture or clip you uploaded.');
    expect(finalCutRefusal({ type: 'video/mp4', size: 251 * MB }, 60)).toMatch(/^Videos must be \d+ MB or smaller\.$/);
    expect(finalCutRefusal({ type: 'video/mp4', size: MB }, 601)).toMatch(/10 minutes/);
  });
});

/** The hook in its own picture, with the handle a test reads and drives. */
let handle: FinalCutHandle;
function Editor({ initial }: { initial: SavedFinalCut | null }) {
  const finalCut = useFinalCut({ initial, userId: 'user-1' });
  useLayoutEffect(() => { handle = finalCut; });
  return <ProjectFinalCut finalCut={finalCut} disabled={false} />;
}

type Upload = { file: File; signal: AbortSignal; progress: (fraction: number) => void; finish: (path: string) => void; fail: (error: Error) => void };
let uploads: Upload[];
const choose = async (file: File, label = /final cut/i) => {
  await act(async () => { fireEvent.change(screen.getByLabelText(label, { selector: 'input' }), { target: { files: [file] } }); });
};
const clip = (name = 'v24.mp4') => new File(['cut'], name, { type: 'video/mp4' });

beforeEach(() => {
  uploads = [];
  uploadMock.mockReset().mockImplementation((file: File, options: { signal: AbortSignal; onProgress: (progress: { fraction: number }) => void }) => (
    new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new UploadCancelledError()));
      uploads.push({
        file,
        signal: options.signal,
        progress: (fraction) => options.onProgress({ fraction }),
        finish: (storagePath) => resolve({ storagePath }),
        fail: reject,
      });
    })
  ));
  lengthMock.mockReset().mockResolvedValue(14);
  let made = 0;
  URL.createObjectURL = vi.fn(() => `blob:${made += 1}`);
  URL.revokeObjectURL = vi.fn();
});

describe('the final cut in the editor', () => {
  it('goes up as soon as it is chosen, and is ready for the save once it is', async () => {
    render(<Editor initial={null} />);
    expect(finalCutOfSave(handle.cut)).toBeNull();
    await choose(clip());
    expect(screen.getByRole('progressbar', { name: 'Uploading the final cut' })).toHaveAttribute('aria-valuenow', '0');
    act(() => uploads[0]!.progress(0.5));
    expect(screen.getByText('0:14 · Uploading 50%')).toBeInTheDocument();
    expect(finalCutOfSave(handle.cut)).toBeUndefined();
    await act(async () => uploads[0]!.finish('user-1/staged.mp4'));
    expect(screen.getByText('0:14 · Ready')).toBeInTheDocument();
    expect(handle.changed).toBe(true);
    expect(finalCutOfSave(handle.cut)).toEqual({
      storagePath: 'user-1/staged.mp4', originalName: 'v24.mp4', contentType: 'video/mp4', durationSeconds: 14,
    });
  });

  // Max review of PR 1165, finding 25: the way back from a wrong file took the stored one off too.
  it('goes back to the project’s own when the file chosen to replace it is taken off', async () => {
    render(<Editor initial={KEPT} />);
    expect(screen.getByText('2:57')).toBeInTheDocument();
    expect(finalCutOfSave(handle.cut)).toEqual(THE_KEPT_ONE);
    expect(handle.changed).toBe(false);
    await choose(clip(), /^Replace the final cut$/);
    expect(handle.changed).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Go back to the saved final cut' }));
    expect(uploads[0]!.signal.aborted).toBe(true);
    expect(screen.getByText('part-1.mp4')).toBeInTheDocument();
    expect(finalCutOfSave(handle.cut)).toEqual(THE_KEPT_ONE);
    expect(handle.changed).toBe(false);
  });

  it('can be put back once it was taken off', () => {
    render(<Editor initial={KEPT} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove final cut' }));
    expect(finalCutOfSave(handle.cut)).toBeNull();
    expect(handle.changed).toBe(true);
    expect(screen.getByLabelText('Add the final cut', { selector: 'input' })).toBeInTheDocument();
    const undo = screen.getByRole('button', { name: 'Undo removing the final cut' });
    // The button that was pressed is gone, and with it the place a keyboard was at.
    expect(undo).toHaveFocus();
    fireEvent.click(undo);
    expect(finalCutOfSave(handle.cut)).toEqual(THE_KEPT_ONE);
    expect(handle.changed).toBe(false);
  });

  it('lets go of an upload another file takes the place of, whatever it answers later', async () => {
    // As Storage does once its last byte is in: it no longer hears of the abort.
    uploadMock.mockImplementation((file: File, options: { signal: AbortSignal; onProgress: (progress: { fraction: number }) => void }) => (
      new Promise((resolve, reject) => {
        uploads.push({
          file,
          signal: options.signal,
          progress: (fraction) => options.onProgress({ fraction }),
          finish: (storagePath) => resolve({ storagePath }),
          fail: reject,
        });
      })
    ));
    render(<Editor initial={null} />);
    await choose(clip('first.mp4'));
    await choose(clip('second.mp4'), /^Replace the final cut$/);
    expect(uploads[0]!.signal.aborted).toBe(true);
    await act(async () => uploads[1]!.finish('user-1/second.mp4'));
    act(() => uploads[0]!.progress(0.9));
    await act(async () => uploads[0]!.finish('user-1/first.mp4'));
    expect(finalCutOfSave(handle.cut)).toMatchObject({ storagePath: 'user-1/second.mp4', originalName: 'second.mp4' });
  });

  it('offers to try a failed upload again, with the same file', async () => {
    render(<Editor initial={null} />);
    await choose(clip());
    await act(async () => uploads[0]!.fail(new Error('The connection was lost.')));
    expect(screen.getByRole('alert')).toHaveTextContent('The connection was lost.');
    expect(finalCutOfSave(handle.cut)).toBeUndefined();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })); });
    expect(uploads[1]!.file.name).toBe('v24.mp4');
    await act(async () => uploads[1]!.finish('user-1/staged.mp4'));
    expect(finalCutOfSave(handle.cut)).toMatchObject({ storagePath: 'user-1/staged.mp4' });
  });

  it('goes back to an upload when the server could not use the file that went up', async () => {
    render(<Editor initial={null} />);
    await choose(clip());
    await act(async () => uploads[0]!.finish('user-1/staged.mp4'));
    act(() => handle.refuse('That upload has expired.'));
    expect(screen.getByRole('alert')).toHaveTextContent('That upload has expired.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('refuses a file in words and leaves what was there', async () => {
    render(<Editor initial={KEPT} />);
    lengthMock.mockResolvedValue(900);
    await choose(clip('long.mp4'), /^Replace the final cut$/);
    expect(screen.getByRole('alert')).toHaveTextContent('10 minutes');
    expect(uploads).toHaveLength(0);
    expect(finalCutOfSave(handle.cut)).toEqual(THE_KEPT_ONE);
  });

  // The browser may take seconds to read a long clip's length: a save in between would go without it.
  it('is on its way from the moment it is chosen, and goes nowhere once it is taken back', async () => {
    let read: (seconds: number) => void = () => {};
    lengthMock.mockImplementation(() => new Promise((resolve) => { read = resolve; }));
    const { unmount } = render(<Editor initial={KEPT} />);
    await choose(clip(), /^Replace the final cut$/);
    expect(handle.isReading).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Remove final cut' }));
    expect(handle.isReading).toBe(false);
    await act(async () => read(14));
    expect(uploads).toHaveLength(0);
    expect(finalCutOfSave(handle.cut)).toBeNull();

    await choose(clip());
    unmount();
    await act(async () => read(14));
    expect(uploads).toHaveLength(0);
  });

  it('is taken off a new project, and gives its files’ addresses back when the editor closes', async () => {
    const { unmount } = render(<Editor initial={null} />);
    await choose(clip());
    fireEvent.click(screen.getByRole('button', { name: 'Remove final cut' }));
    expect(uploads[0]!.signal.aborted).toBe(true);
    expect(finalCutOfSave(handle.cut)).toBeNull();
    expect(handle.changed).toBe(false);
    // Nothing was saved, so there is nothing to put back.
    expect(screen.queryByText('Final cut removed.')).toBeNull();
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1');
  });
});
