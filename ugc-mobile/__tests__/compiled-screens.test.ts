import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { transformSync, type PluginItem, type TransformOptions } from '@babel/core';
import { describe, expect, it } from 'vitest';

// React Compiler skips a component without a word when it breaks a rule the
// compiler checks: a ref read during render, a try…finally, a callback that
// reads its own binding. The screens people spend their time in are pinned here,
// so a change that knocks one of them back to uncompiled fails a test instead of
// quietly making every scroll and swipe re-render more.

const mobileRoot = path.resolve(__dirname, '..');
const requireFromMobile = createRequire(path.join(mobileRoot, 'package.json'));

const SCREENS = [
  ['components/home-dashboard.tsx', 'HomeDashboard'],
  ['app/(tabs)/showcase.tsx', 'ShowcaseScreen'],
  ['app/viewer.tsx', 'ImmersivePreviewViewerScreen'],
  // The reel under that wrapper, drawn again at every swipe (2026-11-19: a ref its feed-event
  // callback read was held mutable to the end of its render, and the callback lost its memo).
  ['app/viewer.tsx', 'ImmersivePreviewViewer'],
  // Each slide of the reel (2026-11-19: refs read by the sideways swipe's Animated.event
  // listener, a function handed to a call during render).
  ['app/viewer.tsx', 'ImmersiveSlide'],
  // Every slide's double-tap heart, and each button of its rail (2026-11-19: both read their
  // Animated values out of refs during render).
  ['app/viewer.tsx', 'useDoubleTapSaveHeartAnimation'],
  ['components/reel-chrome.tsx', 'RailActionButton'],
  // The player in every feed tile and reel neighbour (2026-11-19: an assignment to the player,
  // a value held in its state).
  ['components/feed-video-preview.tsx', 'FeedVideoPlayerLayer'],
  // Re-rendered on every keystroke of the prompt (2026-10-21: a rail's scroll ref read beside
  // its other fields during render knocked it back to uncompiled).
  ['components/media-creation-screen.tsx', 'ImagePromptComposer'],
  // The video tool's composer, re-rendered the same way (2026-10-22: a useMemo over `subjects`,
  // an array the compiler could not hold still past the memo, was a memo it could not keep).
  ['components/media-creation-screen.tsx', 'VideoCreatorComposer'],
  // The prompt field and @ list both composers run on (2026-11-02): skipped, it would hand them
  // new handlers on every keystroke.
  ['lib/use-reference-mention-input.ts', 'useReferenceMentionInput'],
  // The @ menu over the prompt, drawn again at every keystroke of a mention and every scroll of
  // the prompt while it is open (2026-11-10).
  ['components/media-creation-screen.tsx', 'PromptMentionMenu'],
  // The model list, its rows and what prices them, drawn again as each request's prices land and at
  // every letter of the search (2026-12-25).
  ['components/media-creation-screen.tsx', 'SearchableModelPickerSheet'],
  ['components/model-list.tsx', 'ModelList'],
  ['components/model-list.tsx', 'ModelRow'],
  ['lib/use-model-list-prices.ts', 'useModelListPrices'],
  // Home's "Make this" shelf, drawn again at every rest of its row, its cards,
  // and the tile they and every feed card play in (2026-10-27).
  ['components/home-shelf.tsx', 'HomeShelf'],
  ['components/home-shelf.tsx', 'CreationCard'],
  ['components/feed-video-preview.tsx', 'FeedVideoPreview'],
  // The frame every feed card's picture or clip sits in (2026-11-19: a default reading the theme skipped it).
  ['components/feed-media-frame.tsx', 'FeedMediaFrame'],
  // Profile, and its scope chips, generic over each tab's own scopes since
  // 2026-11-01. Its media list stays uncompiled, as before: it reads a ref during render.
  ['components/profile-dashboard.tsx', 'ProfileDashboard'],
  ['components/profile-dashboard.tsx', 'ProfileMediaScopeControl'],
  // The page requests Profile's grid and the card feed a tile opens both make (2026-11-11).
  ['lib/use-next-feed-page-request.ts', 'useNextFeedPageRequest'],
  // Every PrimaryButton, SecondaryButton and ToggleButton is an ActionButton: one skipped is ~200 buttons
  // re-rendering with their parents (a `tick = prominence === 'primary'` default did it, 2026-11-03).
  ['components/ui.tsx', 'ActionButton'],
  ['components/ui.tsx', 'SegmentedControl'],
  ['components/ui.tsx', 'IconButton'],
] as const;

const metroCaller = {
  name: 'metro',
  bundler: 'metro',
  platform: 'ios',
  engine: 'hermes',
  isDev: false,
  isServer: false,
  isNodeModule: false,
};

type CompilerEvent = { kind: string; fnName?: string | null; detail?: { reason?: string; options?: { reason?: string } } };

/** The compiler options babel.config.js gives app code, with a logger added. */
function compilerOptionsFromBabelConfig(logger: { logEvent: (filename: string | null, event: CompilerEvent) => void }) {
  const createConfig = requireFromMobile('./babel.config.js') as (api: {
    caller: (read: (caller: typeof metroCaller) => unknown) => unknown;
  }) => { plugins: PluginItem[] };
  const config = createConfig({ caller: (read) => read(metroCaller) });
  const entry = config.plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === 'babel-plugin-react-compiler');
  if (!Array.isArray(entry)) throw new Error('babel.config.js no longer adds the React Compiler for app code.');
  return { ...(entry[1] as Record<string, unknown>), logger };
}

function compilerEvents(relativePath: string) {
  const events: CompilerEvent[] = [];
  const filename = path.join(mobileRoot, relativePath);
  transformSync(readFileSync(filename, 'utf8'), {
    babelrc: false,
    configFile: false,
    filename,
    caller: metroCaller as unknown as TransformOptions['caller'],
    presets: [requireFromMobile.resolve('babel-preset-expo')],
    plugins: [[
      requireFromMobile.resolve('babel-plugin-react-compiler'),
      compilerOptionsFromBabelConfig({ logEvent: (_filename, event) => events.push(event) }),
    ]],
    code: false,
  });
  return events;
}

describe('compiled screens', () => {
  it.each(SCREENS)('%s compiles %s', (file, screen) => {
    const events = compilerEvents(file);
    const bailOuts = events
      .filter((event) => event.kind === 'CompileError')
      .map((event) => event.detail?.reason ?? event.detail?.options?.reason ?? 'unknown');

    expect(
      events.some((event) => event.kind === 'CompileSuccess' && event.fnName === screen),
      `React Compiler skipped ${screen}. Bail-outs in ${file}: ${JSON.stringify(bailOuts)}`,
    ).toBe(true);
  }, 60_000);
});
