/**
 * EAS post-install step: ask JitPack, and nobody else, for the libraries that
 * exist only there.
 *
 * Gradle asks a project's repositories in turn and Maven Central comes before
 * JitPack. For expo-blur's BlurView, Maven Central used to answer 404 and Gradle
 * went on to JitPack. On 2026-12-27 it began answering the EAS builders with 429
 * Too Many Requests, which Gradle 9.3 and later treat as the end of the lookup,
 * and four Android store builds of 0.2.5 in a row died on it
 * (expo/eas-cli issue 5203).
 *
 * The rule is a Gradle init script in the builder's own Gradle home, not a config
 * plugin: a plugin is part of the runtime fingerprint of both platforms, so it
 * would have cut the installed iOS build off from over-the-air updates for a
 * change that is only about how the Android builder downloads. It is applied to the
 * app's own build and not to the builds it includes (the React Native and Expo
 * Gradle plugins), whose repositories a project-level one could replace.
 *
 * Groups are listed one by one, because other `com.github.*` libraries, Glide
 * among them, are on Maven Central.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

export const JITPACK_ONLY_GROUPS = ['com.github.Dimezis'];
export const INIT_SCRIPT_NAME = 'magicbooklet-jitpack-only.gradle';

export function jitpackOnlyInitScript(groups = JITPACK_ONLY_GROUPS) {
  return `// Written by ugc-mobile/scripts/route-jitpack-libraries.mjs.
if (gradle.parent == null) {
  allprojects {
    repositories {
      exclusiveContent {
        forRepository {
          maven { url = uri('https://www.jitpack.io') }
        }
        filter {
${groups.map((group) => `          includeGroup '${group}'`).join('\n')}
        }
      }
    }
  }
}
`;
}

export function routeJitpackLibraries({ env = process.env, home = homedir(), log = console.log } = {}) {
  if (env.EAS_BUILD !== 'true' || env.EAS_BUILD_PLATFORM !== 'android') {
    log('route-jitpack-libraries: not an EAS Android build, nothing to do.');
    return { written: false, reason: 'not-eas-android' };
  }
  const gradleHome = env.GRADLE_USER_HOME?.trim() || path.join(home, '.gradle');
  const file = path.join(gradleHome, 'init.d', INIT_SCRIPT_NAME);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, jitpackOnlyInitScript());
  log(`route-jitpack-libraries: ${JITPACK_ONLY_GROUPS.join(', ')} will be asked for at JitPack only (${file}).`);
  return { written: true, file };
}
