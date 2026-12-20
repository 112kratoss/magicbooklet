// @vitest-environment node
import { describe, expect, it } from 'vitest';

import type { LayoutDoc } from '@/lib/layout-doc-limits';
import {
  amendLayoutEdit,
  EMPTY_LAYOUT_HISTORY,
  LAYOUT_HISTORY_LIMIT,
  recordLayoutEdit,
  redoLayoutEdit,
  undoLayoutEdit,
} from '@/lib/layout-studio-history';

// A history holds whole documents and never looks inside one, so a stand-in is enough.
const doc = (name: string) => ({ name }) as unknown as LayoutDoc;
const edit = (label: string, before: string, after: string) => ({ label, before: doc(before), after: doc(after) });

describe("the layout studio's undo history", () => {
  it('undoes and redoes whole edits, newest first', () => {
    let history = recordLayoutEdit(EMPTY_LAYOUT_HISTORY, edit('one', 'a', 'b'));
    history = recordLayoutEdit(history, edit('two', 'b', 'c'));

    const undone = undoLayoutEdit(history)!;
    expect(undone.entry.label).toBe('two');
    expect(undone.entry.before).toEqual(doc('b'));
    const undoneTwice = undoLayoutEdit(undone.history)!;
    expect(undoneTwice.entry.label).toBe('one');
    expect(undoLayoutEdit(undoneTwice.history)).toBeNull();

    const redone = redoLayoutEdit(undoneTwice.history)!;
    expect(redone.entry.label).toBe('one');
    expect(redone.entry.after).toEqual(doc('b'));
    expect(redoLayoutEdit(redoLayoutEdit(redone.history)!.history)).toBeNull();
  });

  it('forgets what was undone once a new edit is made', () => {
    let history = recordLayoutEdit(EMPTY_LAYOUT_HISTORY, edit('one', 'a', 'b'));
    history = undoLayoutEdit(history)!.history;
    history = recordLayoutEdit(history, edit('other', 'a', 'z'));
    expect(redoLayoutEdit(history)).toBeNull();
    expect(history.past.map((entry) => entry.label)).toEqual(['other']);
  });

  it('amends the newest edit in place, keeping where it started', () => {
    let history = recordLayoutEdit(EMPTY_LAYOUT_HISTORY, edit('turn', 'a', 'b'));
    history = amendLayoutEdit(history, doc('c'), 'turn more');
    expect(history.past).toHaveLength(1);
    expect(history.past[0]).toEqual({ label: 'turn more', before: doc('a'), after: doc('c') });
  });

  it('keeps the newest hundred edits', () => {
    let history = EMPTY_LAYOUT_HISTORY;
    for (let index = 0; index < LAYOUT_HISTORY_LIMIT + 5; index++) history = recordLayoutEdit(history, edit(`edit ${index}`, 'a', 'b'));
    expect(history.past).toHaveLength(LAYOUT_HISTORY_LIMIT);
    expect(history.past[0].label).toBe('edit 5');
  });
});
