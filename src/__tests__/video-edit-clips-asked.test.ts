import { describe, expect, it } from 'vitest';

import { readVideoEditAddress, readVideoEditClipsAsked, videoEditAddress } from '@/lib/video-edit-address';
import { clipsNotOpened, sortClipsFound, type ClipsNotOpened } from '@/lib/video-edit-clips-asked';
import { VIDEO_EDIT_LIMITS } from '@/lib/video-edit-doc';
import { readEditCreation, type EditCreation } from '@/lib/video-edit-library';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';

import { creationId } from './video-edit-test-support';

// A link opens a new edit of the clips it names (/create-edit?clips=). The library is read as the account
// signed in, so another account's clips answer as clips that are not there. On 2026-12-31 four clips
// made over MCP, opened in a browser signed in to another account, left the list as it was with a
// four-second toast, "4 of them could not be added.": nothing said which clips, or why.

const link = (clips: string) => ({ get: (name: string) => (name === 'clips' ? clips : null) });
const words = VIDEO_EDIT_WORDS.list.notOpened;
const said = (notOpened: ClipsNotOpened | null) => (notOpened ? words.why(notOpened).join(' ') : null);

const creation = (n: number, over: Record<string, unknown> = {}): EditCreation => readEditCreation({
  id: creationId(n), category: 'video', status: 'succeeded', output_url: `https://media.example/${n}.mp4`, title: `Shot ${n}`, ...over,
})!;

describe('what a link asks an edit to be made of', () => {
  it('names each clip by where it stands in the link, once, and counts what is no clip', () => {
    // An empty part and a repeat say nothing, but they stand in the link: what comes after them is counted from where it stands.
    const asked = readVideoEditClipsAsked(link(` ${creationId(1).toUpperCase()},,not-a-clip,${creationId(2)},${creationId(1)},${creationId(3).slice(0, 20)}`));
    expect(asked).toEqual({ clips: [{ id: creationId(1), place: 1 }, { id: creationId(2), place: 4 }], notClips: [3, 6], pastRoom: 0 });
    expect(readVideoEditClipsAsked(link(`${creationId(1)},${creationId(1)},not-a-clip`)).notClips).toEqual([3]);
    // The address still opens what it opened before.
    expect(readVideoEditAddress(link(`${creationId(1)},not-a-clip,${creationId(2)}`))).toEqual({ clips: [creationId(1), creationId(2)] });
    expect(readVideoEditAddress(link('not-a-clip'))).toEqual({ list: true });
    expect(videoEditAddress(readVideoEditAddress(link(`${creationId(2)},${creationId(1)}`)))).toBe(`/create-edit?clips=${creationId(2)},${creationId(1)}`);
  });

  it('takes as many clips as an edit holds, and counts the rest', () => {
    const many = Array.from({ length: VIDEO_EDIT_LIMITS.shots + 2 }, (_, index) => creationId(index + 1));
    const asked = readVideoEditClipsAsked(link(many.join(',')));
    expect(asked.clips).toHaveLength(VIDEO_EDIT_LIMITS.shots);
    expect(asked.pastRoom).toBe(2);
  });
});

describe('the clips the library found', () => {
  it('keeps those that can be shots in the link’s order, and gives each other one its reason', () => {
    const asked = readVideoEditClipsAsked(link([1, 2, 3, 4, 5, 6, 7].map(creationId).join(',')));
    const found = new Map<string, EditCreation | null>([
      [creationId(1), creation(1)],
      [creationId(2), null],
      [creationId(3), creation(3, { category: 'audio', title: 'Rain' })],
      [creationId(4), creation(4, { status: 'processing', output_url: null })],
      [creationId(5), creation(5, { status: 'failed', output_url: null })],
      [creationId(6), creation(6, { moderation_removed_at: '2026-12-30T00:00:00Z' })],
      [creationId(7), creation(7, { category: 'image' })],
    ]);
    const { usable, leftOut } = sortClipsFound(asked.clips, found);
    expect(usable.map(({ place, creation: { id } }) => [place, id])).toEqual([[1, creationId(1)], [7, creationId(7)]]);
    expect(leftOut).toEqual([
      { place: 2, name: '', reason: 'elsewhere' },
      { place: 3, name: 'Rain', reason: 'sound' },
      { place: 4, name: 'Shot 4', reason: 'filming' },
      { place: 5, name: 'Shot 5', reason: 'failed' },
      { place: 6, name: 'Shot 6', reason: 'gone' },
    ]);
  });

  it('has nothing to say where nothing was left out', () => {
    const asked = readVideoEditClipsAsked(link(creationId(1)));
    expect(clipsNotOpened(asked, { added: 1 })).toBeNull();
    expect(clipsNotOpened(asked, { added: 0, unanswered: true })).toMatchObject({ asked: 1, unanswered: true });
  });
});

describe('what the page says of them', () => {
  it('says why none of a link’s clips opened where they are another account’s, as on 2026-12-31', () => {
    const asked = readVideoEditClipsAsked(link([1, 2, 3, 4].map(creationId).join(',')));
    const { leftOut } = sortClipsFound(asked.clips, new Map());
    const notOpened = clipsNotOpened(asked, { added: 0, leftOut });
    expect(words.title(notOpened!.asked)).toBe('These clips could not be opened');
    expect(said(notOpened)).toBe('They are not in this account. A clip opens only in the account that made it: sign in with that account, then open the link again.');
    expect(words.title(1)).toBe('This clip could not be opened');
  });

  it('names the clips left out by name where the library has one, and by place where it does not', () => {
    const asked = readVideoEditClipsAsked(link([1, 2, 3, 4, 5].map(creationId).join(',')));
    const found = new Map<string, EditCreation | null>([
      [creationId(1), creation(1)],
      [creationId(3), creation(3, { status: 'processing', output_url: null, title: 'Rooftop' })],
      [creationId(4), creation(4, { status: 'processing', output_url: null, title: '', prompt: '' })],
    ]);
    const { leftOut } = sortClipsFound(asked.clips, found);
    const notOpened = clipsNotOpened(asked, { added: 1, leftOut });
    expect(words.someLeftOut(notOpened!)).toBe('4 of the 5 clips were not added.');
    expect(words.why(notOpened!)).toEqual([
      'Clips 2 and 5 are not in this account. A clip opens only in the account that made it: sign in with that account, then open the link again.',
      '“Rooftop” and clip 4 are still being made.',
    ]);
  });

  it('says one of a kind as one, and counts a long list past five', () => {
    const one = readVideoEditClipsAsked(link([1, 2].map(creationId).join(',')));
    const failed = sortClipsFound(one.clips, new Map([[creationId(1), creation(1)], [creationId(2), creation(2, { status: 'failed', output_url: null, title: 'Street' })]]));
    expect(said(clipsNotOpened(one, { added: 1, leftOut: failed.leftOut }))).toBe('“Street” did not finish, and its credits came back.');
    expect(words.someLeftOut(clipsNotOpened(one, { added: 1, leftOut: failed.leftOut })!)).toBe('1 of the 2 clips was not added.');

    const ids = Array.from({ length: 9 }, (_, index) => creationId(index + 1));
    const many = readVideoEditClipsAsked(link(ids.join(',')));
    const { leftOut } = sortClipsFound(many.clips, new Map([[creationId(1), creation(1)]]));
    expect(said(clipsNotOpened(many, { added: 1, leftOut }))).toMatch(/^Clips 2, 3, 4, 5, 6 and 3 more are not in this account\./u);
  });

  it('says what a clip’s file and kind kept out', () => {
    const asked = readVideoEditClipsAsked(link([1, 2, 3].map(creationId).join(',')));
    const found = new Map<string, EditCreation | null>([
      [creationId(1), creation(1, { category: 'audio', title: 'Rain' })],
      [creationId(2), creation(2, { source_unavailable_at: '2026-12-30T00:00:00Z' })],
      [creationId(3), creation(3)],
    ]);
    const { leftOut } = sortClipsFound(asked.clips, found);
    const notOpened = clipsNotOpened(asked, { added: 0, leftOut: [...leftOut, { place: 3, name: 'Shot 3', reason: 'unread' }] });
    expect(words.why(notOpened!)).toEqual([
      '“Shot 2” has no file any more.',
      '“Rain” is a sound, and a shot is a clip or a picture.',
      '“Shot 3” did not load. Check your connection, then try again.',
    ]);
  });

  it('says what in the link is no clip, and what an edit had no room for', () => {
    expect(said(clipsNotOpened(readVideoEditClipsAsked(link('abc,def')), { added: 0 }))).toBe('The link names no clip. Check that the whole link was copied.');
    const mixed = readVideoEditClipsAsked(link(`${creationId(1)},abc`));
    expect(said(clipsNotOpened(mixed, { added: 1 }))).toBe('Part 2 of the link is not a clip. Check that the whole link was copied.');
    const full = readVideoEditClipsAsked(link(Array.from({ length: VIDEO_EDIT_LIMITS.shots + 1 }, (_, index) => creationId(index + 1)).join(',')));
    expect(said(clipsNotOpened(full, { added: VIDEO_EDIT_LIMITS.shots }))).toBe(`An edit holds ${VIDEO_EDIT_LIMITS.shots} shots, so the last clip was left out.`);
  });

  it('says that the library did not answer, and nothing of the clips themselves', () => {
    const asked = readVideoEditClipsAsked(link([1, 2].map(creationId).join(',')));
    expect(said(clipsNotOpened(asked, { added: 0, unanswered: true }))).toBe('Your library did not answer, so the clips were not read. Check your connection, then try again.');
  });
});
