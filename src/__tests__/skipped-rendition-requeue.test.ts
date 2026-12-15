import { describe, expect, it } from 'vitest';

import {
  parseRequeueLimit,
  planSkippedRenditionRequeue,
  postMediaRenditionSkipError,
  SKIPPED_RENDITION_REQUEUE_UPDATE,
} from '@/lib/skipped-rendition-requeue';

// Owner, 2026-12-15: a lean upload skipped its rendition on bytes alone, so a
// .mov or .webm one plays its raw file, which many browsers and phones cannot
// decode. Put back in the rendition queue, it is given an H.264 MP4 copy.
describe('which skipped videos go back in the rendition queue', () => {
  const notSmaller = postMediaRenditionSkipError('not-smaller');
  const row = (id: string, contentType: string | null, renditionError: string | null = notSmaller) => ({
    id,
    content_type: contentType,
    rendition_error: renditionError,
  });

  it('takes every one stored as a type that is not an MP4', () => {
    const plan = planSkippedRenditionRequeue([
      row('mov', 'video/quicktime'),
      row('webm', 'video/webm'),
      row('mp4', 'video/mp4'),
      row('mp4-with-codecs', 'Video/MP4; codecs="avc1"'),
    ]);

    expect(plan.requeueIds).toEqual(['mov', 'webm']);
  });

  // Re-check of #1095: the sweep reads an untyped row's type off the stored
  // file, so a lean MP4 stored untyped is skipped again, and every pass would
  // pick it again. Untyped rows stay as they are, counted.
  it('leaves a row stored with no type as it is, and counts it', () => {
    const plan = planSkippedRenditionRequeue([row('untyped', null), row('blank', '')]);
    expect(plan.requeueIds).toEqual([]);
    expect(plan.untypedCount).toBe(2);
  });

  // A rendition skipped at publish records no reason: under the 250 MB upload
  // cap, the only skip a video can have is not-smaller.
  it('takes a skip that recorded no reason, as publishing leaves it', () => {
    expect(planSkippedRenditionRequeue([row('published', 'video/quicktime', null)]).requeueIds).toEqual(['published']);
  });

  it('leaves a skip for any other reason as it is', () => {
    const plan = planSkippedRenditionRequeue([
      row('too-large', 'video/quicktime', postMediaRenditionSkipError('too-large')),
      row('not-video', 'video/webm', postMediaRenditionSkipError('not-video')),
    ]);
    expect(plan.requeueIds).toEqual([]);
    expect(plan.otherReasonCount).toBe(2);
  });

  // Requeued, a row is pending until the sweep reaches it, and a pending row's
  // feed card has no full-length copy: a short MP4 that plays today would be a
  // poster for that while. An HEVC .mp4 among them is the residual, until the
  // stored type says more than "video/mp4".
  it('leaves the MP4s, which play today, as they are', () => {
    const plan = planSkippedRenditionRequeue([row('mp4', 'video/mp4')]);
    expect(plan.requeueIds).toEqual([]);
    expect(plan.keptMp4Count).toBe(1);
  });

  it('counts the rows it may requeue by stored type, for the dry run to show', () => {
    const plan = planSkippedRenditionRequeue([
      row('a', 'video/quicktime'),
      row('b', 'video/quicktime'),
      row('c', 'video/mp4'),
      row('d', null),
    ]);

    expect(plan.countsByContentType).toEqual({
      'video/quicktime': 2,
      'video/mp4': 1,
      '(none)': 1,
    });
  });

  it('hands the sweep a fresh row: pending, no attempt spent, no error', () => {
    expect(SKIPPED_RENDITION_REQUEUE_UPDATE).toEqual({
      rendition_status: 'pending',
      rendition_attempt_count: 0,
      rendition_error: null,
    });
  });
});

// The repair sweep takes 12 rows a run, oldest first, so a requeued row (old)
// runs ahead of a fresh upload: one run's worth a pass keeps that wait to one
// run (review of #1095).
describe('how many rows one pass requeues', () => {
  it('is one sweep run by default, and takes the limit in either spelling', () => {
    expect(parseRequeueLimit([])).toBe(12);
    expect(parseRequeueLimit(['--limit=40'])).toBe(40);
    expect(parseRequeueLimit(['--execute', '--limit', '40'])).toBe(40);
  });

  it('caps a pass at 500 and refuses a limit it cannot read', () => {
    expect(parseRequeueLimit(['--limit=5000'])).toBe(500);
    expect(() => parseRequeueLimit(['--limit=many'])).toThrow('--limit');
    expect(() => parseRequeueLimit(['--limit'])).toThrow('--limit');
    expect(() => parseRequeueLimit(['--limit=0'])).toThrow('--limit');
  });
});
