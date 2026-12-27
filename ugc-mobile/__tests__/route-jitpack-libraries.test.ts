import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  INIT_SCRIPT_NAME,
  JITPACK_ONLY_GROUPS,
  jitpackOnlyInitScript,
  routeJitpackLibraries,
} from '../scripts/route-jitpack-libraries.mjs';

const projectRoot = path.resolve(__dirname, '..');
const read = (file: string) => readFileSync(path.join(projectRoot, file), 'utf8');

/**
 * Maven Central answered the EAS builders 429 for expo-blur's BlurView, which only JitPack has, and
 * Gradle stops at a 429 where a 404 sent it on to JitPack: store builds 91 to 94 of 0.2.5 all died
 * there on 2026-12-27.
 */
describe('route-jitpack-libraries', () => {
  it('writes the rule into the Gradle home of an EAS Android builder', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'gradle-home-'));
    const result = routeJitpackLibraries({
      env: { EAS_BUILD: 'true', EAS_BUILD_PLATFORM: 'android' },
      home,
      log: () => {},
    });

    const file = path.join(home, '.gradle', 'init.d', INIT_SCRIPT_NAME);
    expect(result).toEqual({ written: true, file });
    expect(readFileSync(file, 'utf8')).toBe(jitpackOnlyInitScript());
  });

  it('follows GRADLE_USER_HOME, where Gradle would look', () => {
    const gradleHome = mkdtempSync(path.join(tmpdir(), 'gradle-user-home-'));
    const result = routeJitpackLibraries({
      env: { EAS_BUILD: 'true', EAS_BUILD_PLATFORM: 'android', GRADLE_USER_HOME: gradleHome },
      home: '/nowhere',
      log: () => {},
    });
    expect(result.file).toBe(path.join(gradleHome, 'init.d', INIT_SCRIPT_NAME));
  });

  it('touches nothing on a laptop or an iOS builder', () => {
    for (const env of [{}, { EAS_BUILD: 'true', EAS_BUILD_PLATFORM: 'ios' }, { EAS_BUILD_PLATFORM: 'android' }]) {
      const home = mkdtempSync(path.join(tmpdir(), 'gradle-home-'));
      expect(routeJitpackLibraries({ env, home, log: () => {} }))
        .toEqual({ written: false, reason: 'not-eas-android' });
      expect(existsSync(path.join(home, '.gradle'))).toBe(false);
    }
  });

  it('keeps the rule to the app build and to the listed groups', () => {
    const script = jitpackOnlyInitScript();
    expect(script).toContain('if (gradle.parent == null)');
    expect(script).toContain('exclusiveContent');
    expect(script.match(/includeGroup '[^']+'/g)).toEqual(
      JITPACK_ONLY_GROUPS.map((group: string) => `includeGroup '${group}'`),
    );
  });

  it('names the group expo-blur asks for', () => {
    const group = read('node_modules/expo-blur/android/build.gradle')
      .match(/implementation '([^:']+):BlurView:/)?.[1];
    expect(JITPACK_ONLY_GROUPS).toContain(group);
  });

  it('runs from the EAS post-install hook, which package.json already names', () => {
    expect(JSON.parse(read('package.json')).scripts['eas-build-post-install'])
      .toBe('node ./scripts/install-android-cmake.mjs');
    expect(read('scripts/install-android-cmake.mjs')).toMatch(
      /routeJitpackLibraries\(\);\s*installAndroidCmake\(\);/,
    );
  });
});
