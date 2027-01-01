import { describe, expect, it } from 'vitest';

import { buildMangaPanelCountPrompt, readCountedPanels, withCountedPanels } from '@/lib/manga-panel-count';
import type { MangaPanel } from '@/lib/manga-page-reading';

const box = (top: number, left: number, bottom: number, right: number) => ({ top, left, bottom, right });
const panel = (page: number, at: MangaPanel['box'], moment: string, extra: Partial<MangaPanel> = {}): MangaPanel => ({
  page, box: at, moment, who: [], camera: '', lines: [], sounds: [], weight: 3, leaveOut: false, ...extra,
});
const says = (speaker: string, words: string, spoken = words) => ({ kind: 'speech' as const, speaker, words, spoken });
const CAST = [{ screenName: 'THE COURIER' }, { screenName: 'THE WARDEN' }];
const pages = [{ shape: 'portrait', layout: 'rows' }, { shape: 'portrait', layout: 'rows' }] as const;
const counted = (at: object, bSeen: string, extra: object = {}) => ({ aBox: at, bSeen, cWho: [], dLines: [], eLeaveOut: false, ...extra });

describe('the panels of a page counted again by themselves', () => {
  it('asks for one page alone, for the small panels above all, and for who touches what moves', () => {
    const prompt = buildMangaPanelCountPrompt('right-to-left', 'ja');
    expect(prompt).toContain('read right to left');
    expect(prompt).toContain('a hand, an eye, a foot, a thing');
    expect(prompt).toContain('When nobody touches what moves, say only that it moves.');
    // What is said is said in the film's language, as the first reader was told.
    expect(prompt).toContain('the line in Japanese and its own script');
  });

  it('adds a panel the reading has none of, where the page reads it, and the plan still names the same panels', () => {
    // A hand on a handle, drawn small at the top right, was read as part of the big panel under it (pages of 2026-12-31).
    const reading = {
      direction: 'right-to-left' as const, pages: [...pages],
      panels: [panel(1, box(0, 0, 1000, 1000), 'THE COURIER runs.'), panel(2, box(0, 0, 690, 1000), 'A door flies open.'), panel(2, box(690, 0, 1000, 1000), 'THE WARDEN crouches.')],
      plan: [{ panel: 1, seconds: 2 }, { panel: 3, seconds: 2 }],
    };
    const again = new Map([[2, readCountedPanels({ bPanels: [
      counted(box(0, 620, 200, 1000), 'A hand closes on a door handle.', { cWho: ['the courier'] }),
      counted(box(210, 0, 690, 1000), 'The door flies open.'),
      counted(box(695, 0, 1000, 1000), 'THE WARDEN crouches.'),
    ] }, CAST)]]);
    const found = withCountedPanels(reading, again);
    expect(found.panels.map(({ page, moment }) => [page, moment])).toEqual([
      [1, 'THE COURIER runs.'], [2, 'A hand closes on a door handle.'], [2, 'A door flies open.'], [2, 'THE WARDEN crouches.'],
    ]);
    expect(found.panels[1]).toMatchObject({ who: ['THE COURIER'], weight: 3, leaveOut: false });
    // The big panel is cut out of its page without the small one in it from now on.
    expect(found.panels[2].box).toEqual(box(210, 0, 690, 1000));
    expect(found.plan).toEqual([{ panel: 1, seconds: 2 }, { panel: 4, seconds: 2 }]);
    expect(found).toMatchObject({ added: 1, lines: 0 });
  });

  it('puts a panel drawn inside a bigger one where the page\'s own order has it', () => {
    const reading = { direction: 'left-to-right' as const, pages: [pages[0]], panels: [panel(1, box(0, 0, 500, 1000), 'The street.'), panel(1, box(510, 0, 1000, 1000), 'The fall.')], plan: [] };
    const again = new Map([[1, readCountedPanels({ bPanels: [
      counted(box(0, 0, 500, 1000), 'The street.'), counted(box(510, 0, 1000, 1000), 'The fall.'), counted(box(700, 700, 900, 950), 'An eye goes wide.'),
    ] }, CAST)]]);
    expect(withCountedPanels(reading, again).panels.map(({ moment }) => moment)).toEqual(['The street.', 'The fall.', 'An eye goes wide.']);
  });

  it('gives a panel the line its reader missed, and the one that was heard in the panel beside it', () => {
    const reading = {
      direction: 'left-to-right' as const, pages: [pages[0]], plan: [],
      panels: [panel(1, box(0, 0, 480, 1000), 'THE COURIER turns.', { lines: [says('THE COURIER', 'WHO SENT YOU?'), says('THE WARDEN', 'NOBODY.')] }), panel(1, box(500, 0, 760, 1000), 'THE WARDEN waits.')],
    };
    const line = (aLettering: string, bSpeaker: string, dSpoken = aLettering) => ({ aLettering, bSpeaker, cKind: 'speech', dSpoken });
    const again = new Map([[1, readCountedPanels({ bPanels: [
      counted(box(0, 0, 480, 1000), 'THE COURIER turns.', { dLines: [line('Who sent you?!', 'THE COURIER')] }),
      counted(box(500, 0, 760, 1000), 'THE WARDEN waits.', { dLines: [line('I will pin this on you.', 'the warden')] }),
      counted(box(770, 0, 1000, 1000), 'A mouth, close.', { dLines: [line('Nobody.', 'THE WARDEN')] }),
    ] }, CAST)]]);
    const found = withCountedPanels(reading, again);
    expect(found.panels.map(({ lines }) => lines.map(({ speaker, spoken }) => `${speaker}: ${spoken}`))).toEqual([
      ['THE COURIER: WHO SENT YOU?'], ['THE WARDEN: I will pin this on you.'], ['THE WARDEN: NOBODY.'],
    ]);
    expect(found).toMatchObject({ added: 1, lines: 1 });
  });

  it('adds no more than three panels to a page, none of a speck, and takes none away', () => {
    const reading = { direction: 'left-to-right' as const, pages: [pages[0]], plan: [], panels: [panel(1, box(0, 0, 300, 480), 'One.'), panel(1, box(0, 500, 300, 1000), 'Two.')] };
    const again = new Map([[1, readCountedPanels({ bPanels: [
      counted(box(0, 0, 300, 480), 'One.'),
      ...[310, 480, 650, 820].map((top, index) => counted(box(top, 0, top + 120 + index, 1000), `Strip ${index + 1}.`)),
      counted(box(960, 0, 990, 40), 'A page number.'),
    ] }, CAST)]]);
    const { panels, added } = withCountedPanels(reading, again);
    expect(added).toBe(3);
    expect(panels.map(({ moment }) => moment)).toEqual(['One.', 'Two.', 'Strip 2.', 'Strip 3.', 'Strip 4.']);
  });

  it('leaves a page as it was read where its panels have no places, or nobody could count them', () => {
    const reading = { direction: 'right-to-left' as const, pages: [...pages], plan: [{ panel: 2, seconds: 1 }], panels: [panel(1, null, 'One.'), panel(1, box(0, 0, 500, 500), 'Two.'), panel(2, box(0, 0, 1000, 1000), 'Three.')] };
    const again = new Map([[1, readCountedPanels({ bPanels: [counted(box(0, 0, 200, 200), 'Somebody.')] }, CAST)], [2, readCountedPanels({ bPanels: 'none' }, CAST)]]);
    const found = withCountedPanels(reading, again);
    expect(found.panels).toEqual(reading.panels);
    expect(found).toMatchObject({ plan: reading.plan, added: 0, lines: 0 });
  });
});
