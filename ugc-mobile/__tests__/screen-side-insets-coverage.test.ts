import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

import { tabRouteCoversNavigation } from '../lib/app-shell-layout';

/**
 * Every screen under `app/` keeps what a person presses or reads clear of the
 * window's side safe-area insets (W8 of the foldables and tablets plan: the
 * iPhone Duo's 84pt status column, a camera cutout turned to one side), as
 * the review of #1032 asked (finding 3). Each route either draws `Screen` or
 * reads the insets itself, or names the function of the screen component
 * that does it for the screen's root, or is listed below with its reason. A
 * new route that spans the window and reads nothing fails here, as a tab
 * screen that sizes itself from the window fails
 * `tab-screens-read-content-frame.test.ts`.
 *
 * The tab scenes need nothing: the tabs layout stands each one inside the
 * insets (`tabSceneMarginLeft`, `tabSceneMarginRight`), except a route that
 * covers the navigation (`TAB_ROUTES_COVERING_NAVIGATION`), which keeps the
 * window and is held to the rule like a pushed screen.
 */

const ROOT = join(__dirname, '..');

/**
 * What reads the insets: `Screen`, the screen every studio template is drawn on, a root that stands
 * inside them, or one of the hooks that read them.
 */
const READER =
  /<Screen\b|<StudioTemplateScreen\b|<SideInsetArea\b|useScreenSideInsets\(|useScreenSidePadding\(|useSideInsets\(|useReelStageSides\(|useSheetPanelFrame\(|<SheetPanel\b/;

/**
 * Routes drawn by a screen component: the file, and each function in it that
 * draws a root of the screen and keeps it clear of the insets, a state's root
 * drawn by a function of its own included (`FeedShell`: loading, errors,
 * empty).
 */
const DRAWN_BY: Record<string, readonly { file: string; reader: string }[]> = {
  'app/auth.tsx': [{ file: 'components/sign-in-wall.tsx', reader: 'SignInWallBody' }],
  'app/join.tsx': [{ file: 'components/sign-in-wall.tsx', reader: 'SignInWallBody' }],
  'app/creators/[username].tsx': [{ file: 'components/creator-profile-screen.tsx', reader: 'CreatorProfileScreen' }],
  'app/edit-profile.tsx': [{ file: 'components/edit-profile-screen.tsx', reader: 'EditProfileShell' }],
  'app/profile-media-feed.tsx': [
    { file: 'components/profile-media-feed.tsx', reader: 'ProfileMediaFeedScreen' },
    { file: 'components/profile-media-feed.tsx', reader: 'FeedShell' },
  ],
  'app/search.tsx': [{ file: 'components/explore-search-overlay.tsx', reader: 'ExploreSearchOverlay' }],
  'app/templates/index.tsx': [{ file: 'components/media-template-screens.tsx', reader: 'MediaTemplateCatalogScreen' }],
  'app/templates/[slug].tsx': [
    { file: 'components/preset-screen.tsx', reader: 'PresetOrTemplateScreen' },
    { file: 'components/preset-screen.tsx', reader: 'PresetScreen' },
    { file: 'components/media-template-screens.tsx', reader: 'MediaTemplateDetailScreen' },
  ],
  'app/template-runs/[runId].tsx': [{ file: 'components/media-template-screens.tsx', reader: 'MediaTemplateRunScreen' }],
  'app/templates/anime-studio.tsx': [{ file: 'components/anime-studio-screen.tsx', reader: 'AnimeStudioScreen' }],
  'app/templates/in-the-hood.tsx': [{ file: 'components/in-the-hood-screen.tsx', reader: 'InTheHoodScreen' }],
  'app/templates/manga-to-anime.tsx': [{ file: 'components/manga-to-anime-screen.tsx', reader: 'MangaToAnimeScreen' }],
  // Create covers the navigation and lays its panes out in the room itself (`lib/create-pane-layout.ts`).
  'app/(tabs)/creator.tsx': [{ file: 'components/media-creation-screen.tsx', reader: 'IdentityCreationScreen' }],
};

/** Routes that draw no screen a person reads: each with the reason. */
const DRAW_NO_SCREEN: Record<string, string> = {
  'app/_layout.tsx': 'the root navigator; its overlays and sheets read the insets in their own files',
  'app/(tabs)/_layout.tsx': 'the tabs navigator, which stands each tab scene inside the insets',
  'app/showcase/_layout.tsx': "the post links' navigator",
  'app/+html.tsx': "the web document's shell, never drawn on a phone",
  'app/+native-intent.tsx': 'rewrites a link before any screen is drawn',
  'app/showcase/[id].tsx': 'a redirect to the post page (`app/post/[id].tsx`)',
};

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return routeFiles(path);
    return name.endsWith('.tsx') ? [relative(ROOT, path)] : [];
  });
}

const ROUTES = routeFiles(join(ROOT, 'app')).sort();

function source(file: string) {
  return readFileSync(join(ROOT, file), 'utf8');
}

/** A top-level function's text, from its declaration to the next top-level declaration. */
function functionBody(text: string, name: string): string | null {
  const start = text.search(new RegExp(`^(?:export )?(?:default )?function ${name}\\b`, 'm'));
  if (start < 0) return null;
  const next = text.slice(start + 1).search(/^(?:export )?(?:default )?(?:async )?(?:function|const|let|class|type|interface) /m);
  return next < 0 ? text.slice(start) : text.slice(start, start + 1 + next);
}

/**
 * The functions of the same file that a screen function returns as its root,
 * read from its own return statements at its top level or in an `if` block
 * (two or four spaces in), not from callbacks nested deeper.
 */
function rootsDrawnBy(text: string, body: string): string[] {
  const local = new Set([...text.matchAll(/^(?:export )?(?:default )?function ([A-Z]\w*)/gm)].map((match) => match[1]));
  const roots = [...body.matchAll(/^ {2,4}(?:if \([^\n]*\) )?return\s*\(?\s*<([A-Z]\w*)/gm)].map((match) => match[1]);
  return [...new Set(roots.filter((name) => local.has(name)))];
}

/** A tab scene the tabs layout already stands inside the insets. */
function isTabScene(route: string) {
  const match = /^app\/\(tabs\)\/([^/]+)\.tsx$/.exec(route);
  return match !== null && match[1] !== '_layout' && !tabRouteCoversNavigation(match[1]);
}

describe("screens keep clear of the window's side insets", () => {
  it('finds the routes', () => {
    expect(ROUTES).toContain('app/settings.tsx');
    expect(ROUTES).toContain('app/(tabs)/index.tsx');
    expect(ROUTES.length).toBeGreaterThan(30);
  });

  it('reads them on every route, or names the component that does, or says why it need not', () => {
    const unread = ROUTES.filter((route) => {
      if (READER.test(source(route))) return false;
      if (route in DRAWN_BY || route in DRAW_NO_SCREEN) return false;
      return !isTabScene(route);
    });
    expect(unread).toEqual([]);
  });

  it("finds the reader in each named component's function, imported by its route", () => {
    const missing = Object.entries(DRAWN_BY).flatMap(([route, readers]) =>
      readers.flatMap(({ file, reader }) => {
        const module = `@/components/${file.replace(/^components\//, '').replace(/\.tsx$/, '')}`;
        const body = functionBody(source(file), reader);
        const problems: string[] = [];
        if (!source(route).includes(`'${module}'`)) problems.push(`${route} does not import ${module}`);
        if (body === null) problems.push(`${file} has no function ${reader}`);
        else if (!READER.test(body)) problems.push(`${file} ${reader} reads no side insets`);
        return problems;
      }),
    );
    expect(missing).toEqual([]);
  });

  // Review of #1034, finding 2: a reader anywhere in the named function passed it, while the
  // profile media feed's five states drew their root with `FeedShell`, which read nothing.
  it('names every function of the file that draws a root of the screen', () => {
    const unnamed = Object.entries(DRAWN_BY).flatMap(([route, readers]) =>
      readers.flatMap(({ file, reader }) => {
        const text = source(file);
        return rootsDrawnBy(text, functionBody(text, reader) ?? '')
          .filter((root) => !readers.some((named) => named.file === file && named.reader === root))
          .map((root) => `${route}: ${reader} draws its root with ${root}, not named in ${file}`);
      }),
    );
    expect(unnamed).toEqual([]);
    const sample = [
      'function Feed() {',
      '  if (loading) {',
      '    return (',
      '      <Shell />',
      '    );',
      '  }',
      '  const row = () => {',
      '      return <Row />;',
      '  };',
      '  if (empty) return <Shell />;',
      '  return <Main />;',
      '}',
      'function Shell() {}',
      'function Main() {}',
      'function Row() {}',
    ].join('\n');
    expect(rootsDrawnBy(sample, functionBody(sample, 'Feed')!)).toEqual(['Shell', 'Main']);
  });

  it('keeps its lists to routes that exist and need them', () => {
    const listed = [...Object.keys(DRAWN_BY), ...Object.keys(DRAW_NO_SCREEN)];
    expect(listed.filter((route) => !ROUTES.includes(route))).toEqual([]);
    // A route that reads the insets itself, or a tab scene, needs no entry.
    expect(listed.filter((route) => READER.test(source(route)) || isTabScene(route))).toEqual([]);
  });

  it('takes the studio templates\' own screen for a reader because it reads them', () => {
    const body = functionBody(source('components/studio-template-screen.tsx'), 'StudioTemplateScreen');
    expect(body).toMatch(/useScreenSidePadding\(/);
    expect(body).toMatch(/\.\.\.sidePadding/);
  });

  it('tells a reader from a root that reads nothing', () => {
    expect(READER.test('<Screen scroll>')).toBe(true);
    expect(READER.test('<SideInsetArea style={{ flex: 1 }}>')).toBe(true);
    expect(READER.test('const sides = useScreenSideInsets();')).toBe(true);
    expect(READER.test('<View style={{ flex: 1, paddingHorizontal: 16 }}>')).toBe(false);
    expect(READER.test('<ScreenHeader title="Settings" />')).toBe(false);
  });
});
