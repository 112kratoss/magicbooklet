import { beforeEach, describe, expect, it, vi } from 'vitest';

const afterMock = vi.fn();

vi.mock('next/server', () => ({
  after: (task: () => Promise<unknown>) => afterMock(task),
}));

import { runAfterResponseOrNow } from '@/lib/deferrable-notification';

// Max review of PR 1133: the Enhance route handed its background writing to `after` alone, so where
// `after` would not take it both holds stayed taken behind a 500, until the stale-charge refund.
describe('runAfterResponseOrNow', () => {
  beforeEach(() => {
    afterMock.mockReset();
  });

  it('hands the task to Next\'s after inside a request, and does not run it now', () => {
    const task = vi.fn(async () => undefined);

    runAfterResponseOrNow(task);

    expect(afterMock).toHaveBeenCalledWith(task);
    expect(task).not.toHaveBeenCalled();
  });

  it('runs the task at once where after will not take it', () => {
    afterMock.mockImplementation(() => {
      throw new Error('`after` was called outside a request scope.');
    });
    const task = vi.fn(async () => undefined);

    runAfterResponseOrNow(task);

    expect(task).toHaveBeenCalledTimes(1);
  });
});
