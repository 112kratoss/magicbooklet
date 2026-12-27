import { describe, expect, it } from 'vitest';

import { captionsOf, readCaptions, writeCaptions } from '@/lib/video-edit-captions';
import { VIDEO_EDIT_LIMITS } from '@/lib/video-edit-doc';
import { addCaptions } from '@/lib/video-edit-moments';
import { addText, setText } from '@/lib/video-edit-ops';
import { planVideoEdit } from '@/lib/video-edit-time';

import { editOf, made } from './video-edit-test-support';

describe('a caption file', () => {
  it('is read as players write it, in either kind', () => {
    const cues = [{ start: 1, end: 2.5, words: 'Stand proud.' }, { start: 3.04, end: 4, words: 'You are strong.\nReally.' }];
    expect(readCaptions('1\r\n00:00:01,000 --> 00:00:02,500\r\nStand proud.\r\n\r\n2\r\n00:00:03,040 --> 00:00:04,000\r\nYou are strong.\r\nReally.\r\n')).toEqual(cues);
    expect(readCaptions('\ufeffWEBVTT\n\nNOTE made by hand\n\nfirst\n00:01.000 --> 00:02.500 align:start\n<v Narrator>Stand <b>proud</b>.</v>\n\n00:03.04 --> 00:04.000\nYou are strong.\nReally.')).toEqual(cues);
  });

  it('keeps what can be read of one that is not quite right', () => {
    // No empty line between two, one that ends before it starts, one of nothing, and one out of order.
    const file = '1\n00:00:05,000 --> 00:00:06,000\nLater\n2\n00:00:01,000 --> 00:00:02,000\nFirst\n\n3\n00:00:09,000 --> 00:00:08,000\nBackwards\n\n4\n00:00:07,000 --> 00:00:08,000\n \n';
    expect(readCaptions(file).map(({ words }) => words)).toEqual(['First', 'Later']);
    expect(readCaptions('not captions at all')).toEqual([]);
    expect(readCaptions('')).toEqual([]);
  });

  it('brings in plain words of a length words may have', () => {
    const [cue] = readCaptions(`1\n00:00:01,000 --> 00:00:02,000\n{\\an8}A &amp; B &lt;3 ${'x'.repeat(900)}`);
    expect(cue.words.startsWith('A & B <3 xxx')).toBe(true);
    expect(cue.words).toHaveLength(VIDEO_EDIT_LIMITS.wordsLength);
  });

  it('is written so that no caption ends before it does: a player stops at the first empty line, and at another arrow', () => {
    const file = writeCaptions([{ start: 1, end: 2, words: 'Wait.\n\n  \nRun!' }, { start: 3, end: 4, words: 'A --> B' }]);
    expect(readCaptions(file).map(({ words }) => words)).toEqual(['Wait.\nRun!', 'A → B']);
  });

  it('is written from the film’s captions alone, and read back as they were', () => {
    let doc = made(addCaptions(editOf(5, 5), [{ start: 1, end: 2, words: 'Stand proud.' }, { start: 6.5, end: 7.25, words: 'You are strong.' }]));
    doc = made(addText(doc, 3, 'EPISODE ONE'));
    doc = made(setText(doc, doc.texts[0].id, { words: 'Stand *proud*.', accent: '#ffcc00' }));
    const captions = captionsOf(planVideoEdit(doc));
    expect(captions).toEqual([{ start: 1, end: 2, words: 'Stand proud.' }, { start: 6.5, end: 7.25, words: 'You are strong.' }]);
    const file = writeCaptions(captions);
    expect(file).toBe('1\n00:00:01,000 --> 00:00:02,000\nStand proud.\n\n2\n00:00:06,500 --> 00:00:07,250\nYou are strong.\n');
    expect(readCaptions(file)).toEqual(captions);
  });
});
