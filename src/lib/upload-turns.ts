import { UploadCancelledError } from '@/lib/upload-queue';

/**
 * Runs at most `limit` of the uploads handed to it at once, and the rest in the order they came, each
 * as soon as one ends, however it ended. One called off while it waits leaves at once, unstarted.
 */
export function createUploadTurns(limit: number) {
  let running = 0;
  const waiting: Array<() => void> = [];

  const startNext = () => {
    if (running >= limit) return;
    const start = waiting.shift();
    if (!start) return;
    running += 1;
    start();
  };

  const turn = (signal: AbortSignal | undefined) => new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new UploadCancelledError());
      return;
    }
    const start = () => {
      signal?.removeEventListener('abort', leave);
      resolve();
    };
    const leave = () => {
      waiting.splice(waiting.indexOf(start), 1);
      reject(new UploadCancelledError());
    };
    signal?.addEventListener('abort', leave, { once: true });
    waiting.push(start);
    startNext();
  });

  return async function inTurn<T>(upload: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    await turn(signal);
    try {
      return await upload();
    } finally {
      running -= 1;
      startNext();
    }
  };
}
