import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Expo Router 58 turns a tab's `href: null` into `hidden: true`, leaves hidden
// tabs out of the routes the tab bar is handed, and sends a focused hidden tab
// back to the initial one (`useVisibleTabsWithRedirect`). Explore (`showcase`)
// and Credits (`pricing`) carried `href: null` from SDK 55, where it only hid a
// default tab button this app never draws. On the SDK 58 dev client the dock's
// Explore did nothing, and every link to `/pricing` or `/(tabs)/showcase` (Top
// Up, See all, a creator's posts, an invite) would have landed on Home.
// Expo Router 58.1.0 (expo/expo#55369, taken with store build 0.2.1) made
// `href: null` hide only the button again (`tabBarButton: () => null`), but
// `hidden: true` still leaves a tab out and redirects; the layout uses neither.
const read = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8');
const layout = read('app/(tabs)/_layout.tsx');
const tabsClient = read('node_modules/expo-router/build/layouts/TabsClient.js');
const visibleTabs = read('node_modules/expo-router/build/standard-navigation/useVisibleTabsWithRedirect.js');
const tabBar = read('components/magic-tab-bar.tsx');

describe('the tab routes the app navigates to', () => {
  it('would be unreachable if hidden, in the installed Expo Router', () => {
    expect(tabsClient).toMatch(/href === null\)[\s\S]{0,400}tabBarButton: \(\)=>null/);
    expect(visibleTabs).toMatch(/options\?\.hidden !== true/);
  });

  it('are none of them hidden: the custom dock draws its own buttons', () => {
    expect(layout).not.toMatch(/href:\s*null/);
    expect(layout).not.toMatch(/hidden:\s*true/);
  });

  it('are all declared, the dock’s and the ones pushed by path', () => {
    const dockRoutes = [...tabBar.matchAll(/\{ route: '(\w+)', label:/g)].map((match) => match[1]);
    expect(dockRoutes).toEqual(expect.arrayContaining(['index', 'showcase', 'studio', 'profile']));
    for (const name of [...dockRoutes, 'creator', 'pricing']) {
      expect(layout).toContain(`name="${name}"`);
    }
  });
});
