import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { workflowStep } from './fixtures/workflow-steps';

const projectRoot = join(__dirname, '..');
const read = (relativePath: string) => readFileSync(join(projectRoot, relativePath), 'utf8');

/**
 * CI runs `expo install --check`, and Expo Doctor's version check, offline
 * (EXPO_OFFLINE=1 in quality.yml and in the store release's validate job):
 * against the versions the installed expo package lists in its
 * bundledNativeModules.json. Online they used Expo's live list, so every Expo
 * patch release turned every tree red with nothing changed here: on
 * 2026-08-26, then expo-updates 55.0.31 on 2026-09-19 (#180), then expo
 * 55.0.32, expo-auth-session 55.0.19 and expo-dev-client 55.0.41 on
 * 2026-10-21 (#517). react-native, pinned on purpose because its patches are
 * cut for one version, is the whole of `expo.install.exclude`;
 * @shopify/flash-list left it at SDK 58, whose list accepts the 2.3.2 it had
 * been held at (`~2.3.2`, against SDK 55's 2.0.2). Run locally without the
 * variable, the check and Doctor name the held packages below (so does EAS
 * Build's own Doctor phase, as warnings). Offline also skips what only the live list
 * names: `expo` itself, typescript, @types/react and babel-preset-expo, so an
 * SDK upgrade runs the check online. Doctor still reads Expo's config schema
 * and React Native Directory live.
 *
 * Expo's live list is read in two places instead (scripts/expo-live-versions.mjs,
 * run in ci-advisory-steps.test.ts): a report on main's Quality runs, and a
 * gate on a pull request that changes the app's version. That release bump is
 * where new store binaries come from, so a native patch, which moves the
 * runtime fingerprint and strands over-the-air updates anywhere else, costs
 * nothing there.
 *
 * Between store builds main keeps the versions the binaries in users' hands
 * were cut with. The lockfile holds them and HELD pins any that Expo has
 * already moved past: `npm update expo` or an online `expo install --fix`
 * alone would otherwise take a bump with CI green. Once app.json leaves
 * HELD_FOR, each held package must have moved past its pin. In the
 * release-bump commit, run `./node_modules/.bin/expo install --fix` in
 * ugc-mobile (online), repin android-config.test.ts's expo-dev-client range,
 * and leave HELD as it is; empty it in the commit that records the new
 * binaries in ota-targets.json. A rebuild at the same version trips none of
 * this. One that carries a native change anyway can take the bumps too,
 * repinning HELD and android-config.test.ts's range to the new versions in
 * the same commit.
 *
 * HELD keeps 0.2.4 to 0.2.6 on 0.2.3's Expo versions. The 0.2.4 release bump
 * (#1202) took Expo's patches of the day, and @expo/metro-config 58.0.29 among
 * them made Android build 89 crash on every launch (release-bundle-load-order.test.ts
 * has the cause and fails on that version). The builds that replaced it were cut
 * with the versions below. 58.0.29 was still Expo's newest at the 0.2.5 and 0.2.6
 * bumps (2026-12-27 and 2026-12-31), so those keep them too, and all five versions
 * share one runtime fingerprint per platform. SKIPPED is the hold's other half: the live
 * list's gate runs on the bump, so `expo.install.exclude` names the patches
 * passed over, each as the range Expo recommended that day. The next release
 * bump must move past each held version and drop those entries: it can, once
 * that test passes on the new versions and a release build has been opened on
 * both phones.
 *
 * Earlier holds: 0.1.8's (#180) was taken by the 0.1.9 release bump (#763), and
 * 0.1.10 to 0.2.3 held nothing. Fill it again, with HELD_FOR set to the version in
 * users' hands, when Expo next ships a patch release main should not take until a
 * store build.
 */
const DURABLE = ['react-native'];
const HELD_FOR = '0.2.6';
const HELD: Record<string, string> = {
  expo: '58.1.4',
  '@expo/metro-config': '58.0.28',
  '@expo/ui': '58.2.0',
  'expo-auth-session': '58.0.20',
  'expo-linking': '58.0.17',
  'expo-router': '58.1.1',
  'expo-splash-screen': '58.0.15',
  'expo-updates': '58.0.24',
};
/** The patches HELD_FOR passed over. @expo/metro-config comes with expo, and the live list does not name it. */
const SKIPPED = [
  'expo@~58.1.5',
  '@expo/ui@~58.2.1',
  'expo-auth-session@~58.0.21',
  'expo-linking@~58.0.18',
  'expo-router@~58.1.2',
  'expo-splash-screen@~58.0.16',
  'expo-updates@~58.0.25',
];

/** Whether `version` (x.y.z, any pre-release ignored) comes after `than`. */
function isLater(version: string | undefined, than: string) {
  if (!version) return false;
  const [a, b] = [version, than].map((value) => value.split('-')[0].split('.').map(Number));
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

describe('expo.install.exclude', () => {
  const exclude: string[] = JSON.parse(read('package.json')).expo.install.exclude;
  const lock = JSON.parse(read('package-lock.json'));
  const version: string = JSON.parse(read('app.json')).expo.version;

  it(`names only the lasting holds, and the patches ${HELD_FOR} passed over while the app is at it`, () => {
    expect(exclude).toEqual(version === HELD_FOR ? [...DURABLE, ...SKIPPED] : DURABLE);
  });

  it('passes over no package that is not held', () => {
    for (const entry of SKIPPED) {
      expect(HELD, entry).toHaveProperty([entry.slice(0, entry.lastIndexOf('@'))]);
    }
  });

  it(`holds each Expo package at its ${HELD_FOR} version, and lets go of it at the release bump`, () => {
    for (const [name, held] of Object.entries(HELD)) {
      const locked: string | undefined = lock.packages[`node_modules/${name}`]?.version;
      if (version === HELD_FOR) {
        expect(locked, name).toBe(held);
      } else {
        expect(isLater(locked, held), `${name} ${locked} must move past ${held} now that the app is ${version}`).toBe(true);
      }
    }
  });

  it('compares versions the way the pins need', () => {
    expect(isLater('55.0.32', '55.0.31')).toBe(true);
    expect(isLater('55.1.0', '55.0.40')).toBe(true);
    expect(isLater('55.0.31', '55.0.31')).toBe(false);
    expect(isLater('55.0.9', '55.0.10')).toBe(false);
    expect(isLater(undefined, '55.0.31')).toBe(false);
  });
});

describe("CI's dependency check", () => {
  it('runs offline, with Doctor, in both workflows', () => {
    for (const workflow of ['quality.yml', 'mobile-store-release.yml']) {
      for (const name of ['Validate Expo dependency alignment', 'Run Expo Doctor']) {
        expect(workflowStep(workflow, name), `${workflow}: ${name}`).toContain('EXPO_OFFLINE: "1"');
      }
    }
  });
});
