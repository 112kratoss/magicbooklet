import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  capMediaFrame,
  feedMediaMaxHeight,
  HOME_CONTEXT_RAIL_GAP,
  HOME_CONTEXT_RAIL_WIDTH,
  HOME_FEED_COLUMN_MAX_WIDTH,
  HOME_TWO_PANE_MIN_FRAME_HEIGHT,
  HOME_TWO_PANE_MIN_FRAME_WIDTH,
  homeColumnPlace,
  homeFeedColumn,
  homePanes,
  readableColumnInset,
  readableColumnWidth,
  WIDE_WINDOW_MEDIA_HEIGHT_SHARE,
} from '../lib/readable-column';
import { MEDIUM_WINDOW_MIN_WIDTH, READABLE_COLUMN_MAX_WIDTH, readableColumnMaxWidth } from '../lib/window-class';

const mobileRoot = path.resolve(__dirname, '..');
const source = (file: string) => fs.readFileSync(path.join(mobileRoot, file), 'utf8');

/** Every compact width a phone or a split-screen half can have, to the dp. */
const COMPACT_WIDTHS = Array.from({ length: MEDIUM_WINDOW_MIN_WIDTH - 280 }, (_, index) => 280 + index);

describe('the readable column', () => {
  it('is the whole window on every compact window, so a phone pads its pages as it always has', () => {
    for (const width of COMPACT_WIDTHS) {
      expect(readableColumnMaxWidth(width)).toBeNull();
      expect(readableColumnWidth(width)).toBe(width);
      expect(readableColumnInset(width)).toBe(0);
    }
  });

  it('is at most 640 on a wider window, centred by an equal margin each side', () => {
    expect(READABLE_COLUMN_MAX_WIDTH).toBe(640);
    // The first medium width is narrower than the column: no margin yet.
    expect(readableColumnWidth(600)).toBe(600);
    expect(readableColumnInset(600)).toBe(0);
    // Phase 0's sizes: an unfolded foldable, a tablet upright, sideways, and a phone sideways.
    expect(readableColumnWidth(701)).toBe(640);
    expect(readableColumnInset(701)).toBe(30.5);
    expect(readableColumnInset(800)).toBe(80);
    expect(readableColumnInset(1280)).toBe(320);
    expect(readableColumnInset(923)).toBe(141.5);
  });

  it('only ever moves the column further in as the window widens', () => {
    let last = 0;
    for (let width = 280; width <= 2400; width += 1) {
      const inset = readableColumnInset(width);
      expect(inset).toBeGreaterThanOrEqual(last);
      expect(readableColumnWidth(width) + inset * 2).toBe(width);
      last = inset;
    }
  });
});

describe("Home's column", () => {
  it('gives every compact window the page Home has always drawn: min(width, 430) against the left edge', () => {
    expect(HOME_FEED_COLUMN_MAX_WIDTH).toBe(430);
    for (const width of COMPACT_WIDTHS) {
      expect(homeFeedColumn(width)).toEqual({ width: Math.min(width, 430), inset: 0 });
    }
  });

  it('centres the same 430 page on a foldable or a tablet, in any orientation', () => {
    expect(homeFeedColumn(600)).toEqual({ width: 430, inset: 85 });
    expect(homeFeedColumn(701)).toEqual({ width: 430, inset: 135.5 });
    expect(homeFeedColumn(800)).toEqual({ width: 430, inset: 185 });
    expect(homeFeedColumn(1280)).toEqual({ width: 430, inset: 425 });
  });

  it('keeps one width across every wide window, so a turn between two of them changes no card', () => {
    for (let width = MEDIUM_WINDOW_MIN_WIDTH; width <= 2400; width += 7) {
      expect(homeFeedColumn(width).width).toBe(430);
    }
  });
});

describe("Home's two panes: the column and the context rail", () => {
  it("takes the web's rail and gap: 336 beside the column, 24 between, 790 in all", () => {
    expect(HOME_CONTEXT_RAIL_WIDTH).toBe(336);
    expect(HOME_CONTEXT_RAIL_GAP).toBe(24);
    expect(HOME_FEED_COLUMN_MAX_WIDTH + HOME_CONTEXT_RAIL_GAP + HOME_CONTEXT_RAIL_WIDTH).toBe(790);
    expect(HOME_TWO_PANE_MIN_FRAME_WIDTH).toBe(840);
    expect(HOME_TWO_PANE_MIN_FRAME_HEIGHT).toBe(480);
  });

  it('holds one pane in a frame under 840 wide or under 480 tall', () => {
    // Tablet upright beside the open and folded sidebar, unfolded beside the
    // rail, the Duo's open screen beside the open sidebar, a frame a point short
    // each way, and a phone held sideways.
    for (const [width, height] of [[584, 1280], [720, 1280], [621, 841], [735, 669], [839, 800], [1064, 479], [777, 411]]) {
      expect(homePanes(width, height)).toEqual({ panes: 1 });
    }
  });

  it('lays the 430 column, the gap and the rail side by side, centred together in the frame', () => {
    const pair = (left: number) => ({ panes: 2, columnWidth: 430, gap: 24, railWidth: 336, left, railLeft: left + 454 });
    // A tablet held sideways beside the open and the folded sidebar, then the
    // same on this emulator with its 75pt cutout, the Duo's open screen beside
    // the folded sidebar, an 11-inch iPad beside the open one, and the floor.
    expect(homePanes(1064, 800)).toEqual(pair(137));
    expect(homePanes(1200, 800)).toEqual(pair(205));
    expect(homePanes(989, 800)).toEqual(pair(99.5));
    expect(homePanes(1125, 800)).toEqual(pair(167.5));
    expect(homePanes(871, 669)).toEqual(pair(40.5));
    expect(homePanes(964, 820)).toEqual(pair(87));
    expect(homePanes(840, 480)).toEqual(pair(25));
  });

  it('never changes the column when the rail comes or goes: 430 wide, the pair as far from each edge', () => {
    for (let width = HOME_TWO_PANE_MIN_FRAME_WIDTH; width <= 2400; width += 7) {
      const panes = homePanes(width, 800);
      if (panes.panes !== 2) throw new Error(`one pane at ${width}`);
      expect(panes.columnWidth).toBe(homeFeedColumn(width, 'expanded').width);
      expect(panes.left).toBeCloseTo(width - (panes.railLeft + panes.railWidth), 6);
      expect(panes.left).toBeGreaterThanOrEqual(25);
    }
  });

  it('never gives a phone two panes, upright or sideways', () => {
    for (const width of COMPACT_WIDTHS) {
      for (const height of [411, 480, 640, 923, 1000]) {
        expect(homePanes(width, height)).toEqual({ panes: 1 });
      }
    }
  });

  it("places the column as today in one pane, and at the pair's left edge beside a drawn rail", () => {
    // One pane: the same margin on each side as Home has always drawn, a
    // compact window's 0 included (an iPhone Pro Max is 440 wide: its top bar
    // keeps the whole width).
    for (const width of [...COMPACT_WIDTHS, 600, 701, 800, 1064]) {
      const column = homeFeedColumn(width);
      expect(homeColumnPlace(column, width, { panes: 1 }, true)).toEqual({ width: column.width, left: column.inset, right: column.inset });
    }
    // Two panes: the column at the pair's left edge, the gap and the rail at its right.
    expect(homeColumnPlace(homeFeedColumn(1064), 1064, homePanes(1064, 800), true)).toEqual({ width: 430, left: 137, right: 497 });
    expect(homeColumnPlace(homeFeedColumn(871, 'expanded'), 871, homePanes(871, 669), true)).toEqual({ width: 430, left: 40.5, right: 400.5 });
    // A rail with nothing to draw is not drawn, and the column is centred as today.
    expect(homeColumnPlace(homeFeedColumn(1064), 1064, homePanes(1064, 800), false)).toEqual({ width: 430, left: 317, right: 317 });
  });
});

describe('the feed picture cap', () => {
  it('puts no cap on a compact window, whatever its height', () => {
    for (const width of COMPACT_WIDTHS) {
      expect(feedMediaMaxHeight(width, 300)).toBeNull();
      expect(feedMediaMaxHeight(width, 923)).toBeNull();
    }
  });

  it("caps a wide window's pictures at 80% of its height", () => {
    expect(WIDE_WINDOW_MEDIA_HEIGHT_SHARE).toBe(0.8);
    // A phone held sideways: Home drew a 4:5 picture 490 tall in a 411 window.
    expect(feedMediaMaxHeight(923, 411)).toBe(329);
    expect(feedMediaMaxHeight(1280, 800)).toBe(640);
    expect(feedMediaMaxHeight(701, 841)).toBe(673);
  });

  it('caps and centres: a frame past the cap keeps its shape, narrower, and nothing within it changes', () => {
    const frame = { width: 392, height: 490 };
    expect(capMediaFrame(frame, null)).toBe(frame);
    expect(capMediaFrame(frame, 490)).toBe(frame);
    expect(capMediaFrame(frame, 640)).toBe(frame);
    const capped = capMediaFrame(frame, 329);
    expect(capped).toEqual({ width: 263, height: 329 });
    // The shape the phone gives the frame, within a rounding.
    expect(Math.abs(capped.width / capped.height - frame.width / frame.height)).toBeLessThan(0.005);
  });

  it("leaves a phone's feed card as it was: the cap is read only past compact, and a capped frame alone is centred", () => {
    const dashboard = source('components/home-dashboard.tsx');
    expect(dashboard).toContain('const column = homeFeedColumn(width, windowClass);');
    expect(dashboard).toContain('const mediaMaxHeight = feedMediaMaxHeight(width, frameHeight, windowClass);');
    // The old cap, inline, is gone: the rule lives in one place.
    expect(dashboard).not.toContain('Math.min(width, 430)');
    const card = source('components/home-feed-card.tsx');
    expect(card).toContain('mediaMaxHeight = null,');
    expect(card).toContain('const mediaCapped = mediaFrame.width < mediaWidth;');
    expect(card).toContain('style={mediaCapped ? CAPPED_MEDIA_PLACE : undefined}');
  });

  it("stands Home's column beside the context rail by the place, and mounts the rail only in two panes", () => {
    const dashboard = source('components/home-dashboard.tsx');
    expect(dashboard).toContain('const panes = homePanes(width, frameHeight);');
    // The pair's place holds while the thread stands in the rail's place, its
    // exit included, drawn rail or not: the column never moves as the thread
    // opens, nor back across it as it leaves (W4, and its review's finding 5).
    expect(dashboard).toContain('const threadHoldsPlace = commentsBeside || (commentsPanel && commentsPanelShowing);');
    expect(dashboard).toContain('const place = homeColumnPlace(column, width, panes, railDrawn || threadHoldsPlace);');
    // Every part of the column is padded by the place, left and right: a
    // symmetric margin would centre a part in the frame, under the rail.
    expect(dashboard).not.toMatch(/paddingHorizontal: columnPadding\b/);
    expect(dashboard).not.toContain('marginHorizontal: column.inset');
    expect(dashboard).toContain("style={{ marginLeft: place.left, marginRight: place.right }}");
    expect(dashboard.match(/paddingLeft: columnPaddingLeft, paddingRight: columnPaddingRight/g)).toHaveLength(5);
    // The list's footers too (the next page's spinner, its Retry, the lane's
    // end): beside the rail the frame's centre is 180pt right of the column's,
    // under the rail, where Retry could not be pressed (#1025's review, finding 1).
    expect(dashboard).toMatch(
      /ListFooterComponent=\{feedFooter \? \(\s*(?:\/\/[^\n]*\n\s*)*<View style=\{\{ paddingLeft: columnPaddingLeft, paddingRight: columnPaddingRight \}\}>\{feedFooter\}<\/View>\s*\) : null\}/,
    );
    expect(dashboard.match(/<FeedLoadMoreErrorFooter\b|<FeedEndFooter\b|<ActivityIndicator\b/g)).toHaveLength(3);
    expect(dashboard).toMatch(/const feedFooter = feedQuery\.isFetchingNextPage \? \(/);
    // A phone never runs the rail's readers: it is mounted in two panes alone.
    expect(dashboard).toMatch(/\{panes\.panes === 2 \? \(\s*<HomeRailSlot[^>]*>\s*<HomeContextRail/);
    expect(dashboard.match(/<HomeContextRail\b/g)).toHaveLength(1);
    // What floats over the feed floats over its column beside a drawn rail or the thread.
    expect(dashboard).toContain('const columnBeside = railShown || threadHoldsPlace;');
    expect(dashboard).toContain('left: columnBeside ? place.left : 0,');
    expect(dashboard).toContain('right: columnBeside ? place.right : 0,');
    const rail = source('components/home-context-rail.tsx');
    // A pane of its own, which leaves the status bar's tap to the feed.
    expect(rail).toContain('scrollsToTop={false}');
    // Its name is said with its first heading, where a reader enters it: neither
    // reader speaks a scroll view's label, and `region` has no trait on iOS
    // (#1025's review, finding 7; `home-context-rail.test.tsx` hears it).
    expect(rail).not.toContain('role="region"');
    expect(rail).toContain('accessibilityLabel={spokenTitle(title, first)}');
  });

  it("opens Home's comments in the rail's place in two panes, one thread in either presentation (W4)", () => {
    const dashboard = source('components/home-dashboard.tsx');
    // One host for the thread, the panel's and the sheet's, so a fold keeps it.
    expect(dashboard.match(/<HomeCommentsPane\b/g)).toHaveLength(1);
    expect(dashboard).not.toContain('<CommentsSheet');
    expect(dashboard).toContain('place={homeCommentsPlace(panes, topInset)}');
    const pane = source('components/home-comments-pane.tsx');
    // The thread is the comments sheet's own component, never a second one.
    expect(pane.match(/<PostComments\b/g)).toHaveLength(1);
    expect(pane).toContain("presentation={panel ? 'panel' : 'sheet'}");
    // Named by its first heading, as the rail is; `region` has no trait on iOS.
    expect(pane).not.toContain('role="region"');
    expect(pane).toContain('accessibilityRole="header"');
    expect(pane).toContain('accessibilityLabel={`Comments on ${title}`}');
    // Never a Modal: the panel is a view in Home's window, the sheet is hosted at the root.
    expect(pane).not.toMatch(/\bModal\b/);
    // Profile's media feed keeps the sheet (a two-pane panel there is W7's or W6's).
    expect(source('components/profile-media-feed.tsx')).toContain('<CommentsSheet');
  });
});

describe('screens in the readable column', () => {
  // The stack screens that stretched edge to edge on a tablet (Phase 0, `android-21`
  // and the plan's list), each through the one hook. `Screen` carries every page built on it.
  const SCREENS = [
    'components/ui.tsx',
    'app/(tabs)/pricing.tsx',
    'app/(tabs)/studio.tsx',
    'app/support.tsx',
    'components/support-hub-updates.tsx',
    'components/support-hub-roadmap.tsx',
    'components/edit-profile-screen.tsx',
    'app/post/new.tsx',
    'components/media-creation-screen.tsx',
    'app/credit-history.tsx',
  ];

  it('reads the column from the hook, never from a width compared by hand', () => {
    for (const file of SCREENS) {
      expect(source(file), file).toContain('useReadableColumn()');
    }
  });

  // Reading the hook is not enough: each padding that holds a screen's content
  // must add the inset, or the screen still stretches on a tablet.
  it.each([
    ['app/(tabs)/studio.tsx', ['paddingHorizontal: horizontalPadding + column.inset,']],
    ['components/support-hub-updates.tsx', ['paddingHorizontal: appTheme.spacing.screen + column.inset,']],
    ['components/support-hub-roadmap.tsx', ['paddingHorizontal: appTheme.spacing.screen + column.inset,']],
    ['components/edit-profile-screen.tsx', ['paddingHorizontal: horizontalPadding + column.inset,']],
    ['app/credit-history.tsx', ['paddingHorizontal: appTheme.spacing.screen + column.inset,']],
    ['app/support.tsx', [
      // The tabs, the empty thread, the thread and its composer, the jump button.
      'paddingHorizontal: appTheme.spacing.screen + column.inset,',
      "padding: appTheme.spacing.screen, paddingHorizontal: appTheme.spacing.screen + column.inset,",
      'const threadPadding = appTheme.spacing.compact + 4 + column.inset;',
      'contentContainerStyle={{ paddingHorizontal: threadPadding,',
      'right: appTheme.spacing.screen + column.inset,',
    ]],
    ['components/undo-bar.tsx', ['marginHorizontal: appTheme.spacing.screen + columnInset,']],
    // The form, the Undo offer and the footer.
    ['components/project-composer.tsx', [
      'contentContainerStyle={{ gap: 24, paddingHorizontal: PADDING + column.inset,',
      'columnInset={column.inset}',
      'paddingHorizontal: PADDING + column.inset,\n            paddingTop: 10,',
    ]],
    ['app/post/new.tsx', [
      // The form, the Undo offer, the footer's buttons, and both load failures.
      'paddingHorizontal: horizontalPadding + column.inset,',
      '<ComposerUndoBar entry={shownUndoEntry} columnInset={column.inset}',
      'columnInset={column.inset}',
      'paddingHorizontal: 16 + columnInset,',
    ]],
  ])('pads %s by the column', (file, lines) => {
    const text = source(file);
    for (const line of lines) expect(text, `${file}: ${line}`).toContain(line);
  });

  it("keeps both of the composer's load failures in the column", () => {
    const composer = source('app/post/new.tsx');
    expect(composer.match(/gap: 12, padding: 24, paddingHorizontal: 24 \+ column\.inset \}\}>/g)).toHaveLength(2);
    // The two load failures, which draw a card and buttons; the spinners centre themselves.
    expect(composer).not.toMatch(/colors\.background, justifyContent: 'center', gap: 12, padding: 24 \}\}>/);
  });

  it('pads the thread and its composer alike', () => {
    expect(source('app/support.tsx').match(/paddingHorizontal: threadPadding,/g)).toHaveLength(2);
  });

  it('pads Screen by the column, so Settings, Invite and every page on it follow', () => {
    const ui = source('components/ui.tsx');
    const screen = ui.slice(ui.indexOf('export function Screen('), ui.indexOf('/** A display role'));
    expect(screen).toContain('const sidePadding = appTheme.spacing.screen + column.inset;');
    // At both sides, and the window's side insets with it on a screen that spans the window (W8).
    expect(screen.match(/\.\.\.sidePaddings,/g)).toHaveLength(2);
    expect(screen).toContain('const sidePaddings = useScreenSidePadding(sidePadding);');
    expect(source('lib/app-shell-layout.ts')).toContain('? { paddingHorizontal: base }\n    : { paddingLeft: base + sides.left, paddingRight: base + sides.right };');
    expect(screen).not.toContain('paddingHorizontal: appTheme.spacing.screen,');
    for (const page of ['app/settings.tsx', 'app/invite.tsx']) expect(source(page), page).toContain('<Screen');
  });

  it('sizes what a screen measures from the column, not the window', () => {
    expect(source('app/(tabs)/pricing.tsx')).toContain('Math.max(280, columnWidth - appTheme.spacing.screen * 2)');
    expect(source('app/support.tsx')).toContain('Math.round((column.width - 2 * (appTheme.spacing.compact + 4)) * 0.84) - 8');
  });

  it("keeps Create's page, its Generate bar and the run's result in the column", () => {
    const create = source('components/media-creation-screen.tsx');
    // The page's layout comes from Create's own rule, which on one pane is the readable column
    // (`createLayout`, held to it for every compact and medium window in create-pane-layout.test).
    // The window's side insets go in with it (W8), the page covering the navigation.
    expect(create).toContain('const layout = createLayout({ width, height }, sides);');
    // Both creators' pages (video and motion, and image).
    expect(create.match(/paddingLeft: \(isCompact \? 16 : 20\) \+ layout\.inputsSides\.left,\n\s+paddingRight: \(isCompact \? 16 : 20\) \+ layout\.inputsSides\.right,/g)).toHaveLength(2);
    expect(create.match(/sides=\{inputsSides\}/g)).toHaveLength(2);
    expect(create).toContain('const inputsSides = { left: layout.inputsSides.left, right: layout.inputsSides.right + (layout.panes?.resultWidth ?? 0) };');
    expect(create).toContain('left: 14 + sides.left, right: 14 + sides.right');
    // The run over the page (one pane) keeps to the column too.
    expect(create).toContain('paddingLeft: 18 + column.inset + sides.left, paddingRight: 18 + column.inset + sides.right, paddingBottom: safeAreaInsets.bottom + 18');
  });
});
