import { describe, expect, it } from 'vitest';

import { ADMIN_IDLE_SKIP_REASONS, adminJobTitle } from '@/lib/admin-job-words';
import { BACKEND_JOB_REGISTRY } from '@/lib/backend-jobs';

const names = BACKEND_JOB_REGISTRY.map((job) => job.name);

describe('the background jobs in words', () => {
  it.each(names)('says what %s does rather than what the code calls it', (name) => {
    const title = adminJobTitle(name);

    // Some words, the first with a capital: a code name is neither, even with its hyphens taken out.
    expect(title).toMatch(/^[A-Z][^-_]* [^-_]+$/);
    expect(title.toLowerCase().replaceAll(' ', '-')).not.toBe(name);
  });

  it('tells every job from the others', () => {
    expect(new Set(names.map(adminJobTitle)).size).toBe(names.length);
  });

  it('leaves the name of a job the registry has dropped as its old runs wrote it', () => {
    expect(adminJobTitle('retired-nightly-job')).toBe('retired-nightly-job');
  });

  it('knows every job’s own way of saying there was nothing to do, and no other skip', () => {
    expect([...ADMIN_IDLE_SKIP_REASONS].sort())
      .toEqual([...new Set(BACKEND_JOB_REGISTRY.map((job) => job.noWorkSkipReason))].sort());
    expect(ADMIN_IDLE_SKIP_REASONS).not.toContain('already_running');
  });
});
