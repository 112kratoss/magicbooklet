import { afterEach, describe, expect, it, vi } from 'vitest';

import { editLeaves, editsAreStored } from '@/lib/video-edit-leaving';

// The last save of an edit whose page was left: what reads edits next waits for it.
describe('an edit whose page was left', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const held = () => {
    let end: (error?: Error) => void = () => {};
    const stored = new Promise<void>((resolve, reject) => {
      end = (error) => (error ? reject(error) : resolve());
    });
    return { stored, end };
  };

  it('is waited for by its own name, and by whatever reads all of them', async () => {
    const one = held();
    const said: string[] = [];
    editLeaves('one', one.stored);
    const waits = [editsAreStored('one').then(() => said.push('one')), editsAreStored().then(() => said.push('all'))];
    await editsAreStored('other').then(() => said.push('other'));
    expect(said).toEqual(['other']);
    one.end();
    await Promise.all(waits);
    expect(said.slice(1).sort()).toEqual(['all', 'one']);
  });

  it('holds nobody up once it is over, however it ended', async () => {
    const failed = held();
    editLeaves('one', failed.stored);
    failed.end(new Error('offline'));
    await expect(editsAreStored('one')).resolves.toBeUndefined();
    await expect(editsAreStored()).resolves.toBeUndefined();
  });

  it('is waited for no longer than four seconds by the list, and fifteen by that edit opened again', async () => {
    vi.useFakeTimers();
    editLeaves('slow', new Promise(() => {}));
    const said: string[] = [];
    void editsAreStored().then(() => said.push('list'));
    void editsAreStored('slow').then(() => said.push('edit'));
    await vi.advanceTimersByTimeAsync(3_900);
    expect(said).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(said).toEqual(['list']);
    await vi.advanceTimersByTimeAsync(11_000);
    expect(said).toEqual(['list', 'edit']);
  });
});
