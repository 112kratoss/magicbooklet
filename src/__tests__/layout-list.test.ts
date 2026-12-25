// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { LAYOUT_LIMITS, isLayoutPlainText } from '@/lib/layout-doc-limits';
import {
  checkLayoutTitle,
  LAYOUT_TITLE_MAX_LENGTH,
  layoutAge,
  layoutEntryShowsFor,
  layoutLeaveReturnsToEntry,
  layoutListIsFull,
  type LayoutListPage,
  layoutStudioAddress,
  layoutStudioInstanceFor,
  layoutStudioInstanceStored,
  readLayoutListPage,
  readLayoutStudioOpen,
  withLayoutRenamed,
  withoutLayout,
} from '@/lib/layout-list';

const row = (id: string, more: Record<string, unknown> = {}) => ({
  id,
  title: `Layout ${id}`,
  docVersion: 3,
  summary: { scenes: 1, shots: 1, subjects: 2 },
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
  ...more,
});

const page = (...ids: string[]): LayoutListPage => readLayoutListPage({ layouts: ids.map((id) => row(id)), limit: 50 })!;

describe('the list of layouts, as the server answers it', () => {
  it('reads each layout with what its row says', () => {
    expect(readLayoutListPage({ layouts: [row('a')], limit: 50 })).toEqual({
      layouts: [{ id: 'a', title: 'Layout a', docVersion: 3, scenes: 1, shots: 1, subjects: 2, updatedAt: '2026-12-20T10:00:00.000Z' }],
      limit: 50,
    });
  });

  it('leaves out a row that is no layout, and counts what a summary does not say as none', () => {
    const read = readLayoutListPage({
      layouts: [null, 'a', { id: '' }, { id: 'b' }, row('c', { summary: null, title: 7, updatedAt: null })],
      limit: 'many',
    })!;
    expect(read.layouts).toEqual([{ id: 'c', title: '', docVersion: 3, scenes: 0, shots: 0, subjects: 0, updatedAt: '' }]);
    expect(read.limit).toBe(0);
  });

  it('is no list when the answer is not one', () => {
    for (const body of [null, 'x', {}, { layouts: 'none' }]) expect(readLayoutListPage(body)).toBeNull();
  });

  it('is full at the account’s limit, and never when no limit was stated', () => {
    expect(layoutListIsFull({ ...page('a', 'b'), limit: 2 })).toBe(true);
    expect(layoutListIsFull({ ...page('a'), limit: 2 })).toBe(false);
    expect(layoutListIsFull({ ...page('a', 'b'), limit: 0 })).toBe(false);
  });
});

describe('how long ago a layout was changed', () => {
  const at = '2026-12-20T10:00:00.000Z';
  const after = (ms: number) => Date.parse(at) + ms;
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;

  it('is said in the largest unit that fits, and as a date after a week', () => {
    expect(layoutAge(at, after(59_000))).toEqual({ unit: 'now' });
    expect(layoutAge(at, after(MIN))).toEqual({ unit: 'minutes', n: 1 });
    expect(layoutAge(at, after(59 * MIN + 59_000))).toEqual({ unit: 'minutes', n: 59 });
    expect(layoutAge(at, after(HOUR))).toEqual({ unit: 'hours', n: 1 });
    expect(layoutAge(at, after(23 * HOUR + 59 * MIN))).toEqual({ unit: 'hours', n: 23 });
    expect(layoutAge(at, after(DAY))).toEqual({ unit: 'days', n: 1 });
    expect(layoutAge(at, after(7 * DAY - 1))).toEqual({ unit: 'days', n: 6 });
    expect(layoutAge(at, after(7 * DAY))).toEqual({ unit: 'date', at: new Date(at) });
  });

  it('is now for a clock a little behind the server’s, and unknown for no time at all', () => {
    expect(layoutAge(at, after(-5_000))).toEqual({ unit: 'now' });
    expect(layoutAge('', after(0))).toEqual({ unit: 'unknown' });
    expect(layoutAge('yesterday', after(0))).toEqual({ unit: 'unknown' });
  });
});

describe('a name typed for a layout', () => {
  it('is taken trimmed', () => {
    expect(checkLayoutTitle('  Rooftop chase  ')).toEqual({ ok: true, title: 'Rooftop chase' });
  });

  it('is refused empty, too long, or with what a name cannot hold', () => {
    expect(checkLayoutTitle('   ')).toEqual({ ok: false, why: 'empty' });
    expect(checkLayoutTitle('x'.repeat(LAYOUT_TITLE_MAX_LENGTH + 1))).toEqual({ ok: false, why: 'tooLong' });
    expect(checkLayoutTitle('x'.repeat(LAYOUT_TITLE_MAX_LENGTH))).toMatchObject({ ok: true });
    expect(checkLayoutTitle('<b>Chase</b>')).toEqual({ ok: false, why: 'notPlain' });
    expect(checkLayoutTitle('Two\nlines')).toEqual({ ok: false, why: 'notPlain' });
  });

  it('follows the engine’s own rule for a name, which the list does not import', () => {
    // The list is drawn before the studio's code is fetched, so it restates the rule. This holds
    // the two equal: a name the list takes is one the server's validator takes, and the reverse.
    expect(LAYOUT_TITLE_MAX_LENGTH).toBe(LAYOUT_LIMITS.nameLength);
    const samples = ['Chase', 'a', 'x'.repeat(60), 'x'.repeat(61), '<', '>', 'tab\there', 'bell\u0007', 'del\u007f', 'é “quoted” & more', '日本語のレイアウト'];
    for (const sample of samples) {
      expect([sample, checkLayoutTitle(sample).ok]).toEqual([sample, isLayoutPlainText(sample.trim(), LAYOUT_LIMITS.nameLength)]);
    }
  });
});

describe('the list after a change the server took', () => {
  it('puts a renamed layout first, at its new version, as the server would list it', () => {
    const renamed = withLayoutRenamed(page('a', 'b', 'c'), { id: 'c', title: 'Finale', docVersion: 4, updatedAt: '2026-12-20T11:00:00.000Z' });
    expect(renamed.layouts.map((layout) => [layout.id, layout.title, layout.docVersion])).toEqual([
      ['c', 'Finale', 4],
      ['a', 'Layout a', 3],
      ['b', 'Layout b', 3],
    ]);
    expect(renamed.layouts[0]).toMatchObject({ subjects: 2, updatedAt: '2026-12-20T11:00:00.000Z' });
  });

  it('is unchanged by a rename of a layout it does not hold', () => {
    const before = page('a');
    expect(withLayoutRenamed(before, { id: 'z', title: 'Z', docVersion: 2, updatedAt: '' })).toBe(before);
  });

  it('drops a deleted layout and keeps the rest in order', () => {
    expect(withoutLayout(page('a', 'b', 'c'), 'b').layouts.map((layout) => layout.id)).toEqual(['a', 'c']);
  });
});

describe('what an address of the page asks for', () => {
  const read = (search: string) => readLayoutStudioOpen(new URLSearchParams(search));

  it('is the list when it names no layout and asks for no new one', () => {
    expect(read('')).toBeNull();
    expect(read('new=')).toBeNull();
    expect(read('new=copy')).toBeNull();
    expect(read('id=')).toBeNull();
  });

  it('is a stored layout, a blank one or the sample', () => {
    expect(read('id=abc')).toEqual({ kind: 'layout', id: 'abc' });
    expect(read('new=blank')).toEqual({ kind: 'new', from: 'blank' });
    expect(read('new=sample')).toEqual({ kind: 'new', from: 'sample' });
    // The studio puts the id in the address when a new layout is first stored.
    expect(read('new=sample&id=abc')).toEqual({ kind: 'layout', id: 'abc' });
  });

  it('is written the way it is read', () => {
    expect(layoutStudioAddress(null)).toBe('/create-layout');
    expect(layoutStudioAddress({ kind: 'new', from: 'blank' })).toBe('/create-layout?new=blank');
    expect(layoutStudioAddress({ kind: 'layout', id: 'a b/c' })).toBe('/create-layout?id=a%20b%2Fc');
    for (const open of [{ kind: 'layout', id: 'a b/c' }, { kind: 'new', from: 'sample' }] as const) {
      expect(read(layoutStudioAddress(open).split('?')[1])).toEqual(open);
    }
  });
});

describe('which studio an address belongs to', () => {
  // The page keeps one studio mounted while its address changes only in ways that studio made.
  const layout = (id: string) => ({ kind: 'layout', id }) as const;
  const blank = { kind: 'new', from: 'blank' } as const;
  const sample = { kind: 'new', from: 'sample' } as const;
  const first = (open: Parameters<typeof layoutStudioInstanceFor>[1]) => layoutStudioInstanceFor(null, open);

  it('is a studio of its own for the first address, and the same one while the address stays', () => {
    const opened = first(layout('a'));
    expect(opened).toMatchObject({ shows: layout('a'), was: null });
    expect(layoutStudioInstanceFor(opened, layout('a'))).toBe(opened);
  });

  it('is another studio when history goes from one layout straight to another', () => {
    // Back held down, then an entry two back chosen: the list between them is never drawn.
    const onB = first(layout('b'));
    const onA = layoutStudioInstanceFor(onB, layout('a'));
    expect(onA.key).not.toBe(onB.key);
    expect(onA).toMatchObject({ shows: layout('a'), was: null });
    // And between a layout and a new one, either way, and between the two kinds of new.
    expect(layoutStudioInstanceFor(onA, blank).key).not.toBe(onA.key);
    expect(layoutStudioInstanceFor(first(blank), layout('a')).key).not.toBe(first(blank).key);
    expect(layoutStudioInstanceFor(first(blank), sample).key).not.toBe(first(blank).key);
  });

  it('stays the same studio when a new layout is first stored and its address comes to name it', () => {
    const fresh = first(blank);
    // Stored as x: the studio now shows layout x, and the address still says new until the router hears.
    const stored = layoutStudioInstanceStored(fresh, 'x');
    expect(stored).toEqual({ key: fresh.key, shows: layout('x'), was: blank });
    expect(layoutStudioInstanceFor(stored, blank)).toBe(stored);
    // The address has caught up: what it was is forgotten.
    const caughtUp = layoutStudioInstanceFor(stored, layout('x'));
    expect(caughtUp).toEqual({ key: fresh.key, shows: layout('x'), was: null });
    // So another new layout's address, met in history with no list drawn between, is another studio.
    expect(layoutStudioInstanceFor(caughtUp, blank).key).not.toBe(fresh.key);
    expect(layoutStudioInstanceFor(caughtUp, layout('a')).key).not.toBe(fresh.key);
  });

  it('stays the same studio on the entry its new layout was opened on, left behind under a leave question', () => {
    // First stored while a leave question's entry was on top: the entry under it still says "new",
    // and its key is known to have made layout x. Back steps onto it before the question is asked.
    const stored = layoutStudioInstanceFor(layoutStudioInstanceStored(first(blank), 'x'), layout('x'));
    expect(stored.was).toBeNull();
    expect(layoutStudioInstanceFor(stored, blank, layout('x'))).toBe(stored);
    // An entry that says "new" with no such key, or the key of another layout, is another studio.
    expect(layoutStudioInstanceFor(stored, blank).key).not.toBe(stored.key);
    expect(layoutStudioInstanceFor(stored, blank, null).key).not.toBe(stored.key);
    expect(layoutStudioInstanceFor(stored, blank, layout('y')).key).not.toBe(stored.key);
    // What the entry made says nothing where no studio is mounted.
    expect(layoutStudioInstanceFor(null, blank, layout('x'))).toMatchObject({ shows: blank, was: null });

    // The same for a layout kept as a copy under a leave question: the entry under it names the
    // original, and is known for the copy's.
    const copied = layoutStudioInstanceFor(layoutStudioInstanceStored(first(layout('a')), 'b'), layout('b'));
    expect(layoutStudioInstanceFor(copied, layout('a'), layout('b'))).toBe(copied);
    expect(layoutStudioInstanceFor(copied, layout('a')).key).not.toBe(copied.key);
  });

  it('stays the same studio when the layout it shows is kept as a copy under another id', () => {
    // A conflict on layout a, "Keep mine as a copy": the copy is stored as b, and the address follows.
    const onA = first(layout('a'));
    const copied = layoutStudioInstanceStored(onA, 'b');
    expect(copied).toEqual({ key: onA.key, shows: layout('b'), was: layout('a') });
    // Until the router has heard, the address still names a: the same studio.
    expect(layoutStudioInstanceFor(copied, layout('a'))).toBe(copied);
    const caughtUp = layoutStudioInstanceFor(copied, layout('b'));
    expect(caughtUp).toEqual({ key: onA.key, shows: layout('b'), was: null });
    // Back to a's own entry is the original, opened afresh: another studio.
    expect(layoutStudioInstanceFor(caughtUp, layout('a')).key).not.toBe(onA.key);
  });

  it('gives every studio a key of its own, and takes a stored id only from the studio that is showing', () => {
    const keys = new Set<string>();
    let current = first(layout('a'));
    keys.add(current.key);
    for (const open of [layout('b'), blank, sample, layout('a'), blank]) {
      current = layoutStudioInstanceFor(current, open);
      keys.add(current.key);
    }
    expect(keys.size).toBe(6);
    // A layout that is already stored has nothing to be told.
    const onA = first(layout('a'));
    expect(layoutStudioInstanceStored(onA, 'a')).toBe(onA);
  });
});

describe('a leave that goes to the address the studio\'s own history entry has', () => {
  // Check of the gap fixes (R9). The entry under a leave question keeps the address the studio
  // was opened at, and the router does nothing for a push to the address it is already on: only
  // then must the studio stop answering for that entry. For every other way out the studio stays
  // as it is until the page it leaves for is drawn.
  it('is a link to the layout the studio was opened on, or to the same kind of new layout', () => {
    expect(layoutLeaveReturnsToEntry({ kind: 'layout', id: 'layout-o' }, '/create-layout?id=layout-o')).toBe(true);
    expect(layoutLeaveReturnsToEntry({ kind: 'new', from: 'blank' }, '/create-layout?new=blank')).toBe(true);
  });

  it('is no other way out', () => {
    const opened = { kind: 'new', from: 'blank' } as const;
    // Another page, the list, another layout, another kind of new layout, Back.
    expect(layoutLeaveReturnsToEntry(opened, '/templates')).toBe(false);
    expect(layoutLeaveReturnsToEntry(opened, '/create-layout')).toBe(false);
    expect(layoutLeaveReturnsToEntry(opened, '/create-layout?id=layout-o')).toBe(false);
    expect(layoutLeaveReturnsToEntry(opened, '/create-layout?new=sample')).toBe(false);
    expect(layoutLeaveReturnsToEntry(opened, null)).toBe(false);
    expect(layoutLeaveReturnsToEntry({ kind: 'layout', id: 'layout-o' }, '/create-layout?id=layout-c')).toBe(false);
    expect(layoutLeaveReturnsToEntry({ kind: 'layout', id: 'layout-o' }, '/create-video?layout=layout-o')).toBe(false);
    expect(layoutLeaveReturnsToEntry({ kind: 'layout', id: 'layout-o' }, 'http://[bad')).toBe(false);
  });
});

describe('what a history entry is known to show, when the page is drawn for an address', () => {
  // Last check of the gap fixes (T2). The page is drawn for a link before the browser is on the
  // link's entry: what was read then is the record of the entry being left, and with it the
  // studio being left was kept under the address of the layout the link names.
  it('counts only where the browser is on the entry the page is drawn for', () => {
    // Back onto the page's own entry under a leave question: both say "new", and the record says
    // which layout that studio shows.
    expect(layoutEntryShowsFor({ kind: 'new', from: 'blank' }, '?new=blank', 'layout-x')).toEqual({ kind: 'layout', id: 'layout-x' });
    expect(layoutEntryShowsFor({ kind: 'layout', id: 'layout-o' }, '?id=layout-o', 'layout-c')).toEqual({ kind: 'layout', id: 'layout-c' });
  });

  it('is nothing while the browser is still on another entry, and where nothing was kept', () => {
    // Drawn for a link to another layout, the browser still on the entry being left.
    expect(layoutEntryShowsFor({ kind: 'layout', id: 'layout-z' }, '?new=blank', 'layout-x')).toBeNull();
    expect(layoutEntryShowsFor({ kind: 'layout', id: 'layout-z' }, '?id=layout-o', 'layout-c')).toBeNull();
    expect(layoutEntryShowsFor({ kind: 'new', from: 'sample' }, '?new=blank', 'layout-x')).toBeNull();
    expect(layoutEntryShowsFor({ kind: 'layout', id: 'layout-o' }, '', 'layout-c')).toBeNull();
    expect(layoutEntryShowsFor({ kind: 'layout', id: 'layout-o' }, '?id=layout-o', null)).toBeNull();
  });
});
