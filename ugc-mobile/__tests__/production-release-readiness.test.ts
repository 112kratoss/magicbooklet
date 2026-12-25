import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  extractEasSubmissionId,
  verifyEasStoreBuild,
} from '../scripts/verify-eas-store-build.mjs';
import { findBundledEnvProblems } from '../scripts/verify-bundled-client-env.mjs';
import { nativeChangesUnderShippedVersion } from '../scripts/verify-store-version.mjs';
import { getMissingProductionClientEnv } from '../app.config';

const mobileRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(mobileRoot, '..');

function read(relativePath: string) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

/**
 * The paths a script of `ugc-mobile/scripts` is started by in the cases below: its own, as the
 * workflow starts it (relative to `ugc-mobile`, the cases' working directory), then a link to the
 * file and a link to its folder, both made in `work`.
 */
function startsOf(name: string, work: string) {
  const links = path.join(work, 'links');
  fs.mkdirSync(links);
  fs.symlinkSync(path.join(mobileRoot, 'scripts', name), path.join(links, name));
  fs.symlinkSync(path.join(mobileRoot, 'scripts'), path.join(links, 'scripts'), 'dir');
  return [`./scripts/${name}`, path.join(links, name), path.join(links, 'scripts', name)];
}

describe('mobile production release contracts', () => {
  it('keeps every mobile release manifest aligned to version 0.2.4', () => {
    const appJson = JSON.parse(read('ugc-mobile/app.json'));
    const packageJson = JSON.parse(read('ugc-mobile/package.json'));
    const packageLock = JSON.parse(read('ugc-mobile/package-lock.json'));

    expect(appJson.expo.version).toBe('0.2.4');
    expect(packageJson.version).toBe(appJson.expo.version);
    expect(packageLock.version).toBe(appJson.expo.version);
    expect(packageLock.packages[''].version).toBe(appJson.expo.version);
  });

  // REVIEW-1039, finding 3: the workflow builds whatever version app.json names, and the pins in
  // `ios-ipad-native.test.ts` and `android-large-screen-activity.test.ts` hold from 0.1.11 only.
  it('refuses a store build that carries a native change under a version already in users\' hands', () => {
    const workflow = read('.github/workflows/mobile-store-release.yml');
    const authorize = workflow.slice(workflow.indexOf('  authorize:'), workflow.indexOf('  validate:'));
    const versionRead = authorize.indexOf('test "$app_version" = ');
    const check = authorize.indexOf('node ugc-mobile/scripts/verify-store-version.mjs');
    expect(versionRead).toBeGreaterThan(-1);
    expect(check).toBeGreaterThan(versionRead);
    expect(check).toBeLessThan(authorize.indexOf('successful_runs='));

    const shippedAt = (version: string) => ({
      ios: { appVersion: version, buildNumber: 63 },
      android: { appVersion: version, buildNumber: 82 },
    });
    const large = { ios: { supportsTablet: true }, plugins: ['./plugins/withAndroidLargeScreenActivity'] };
    // Main's tree, the iPhone app without the activity: what 0.1.10 was built from.
    expect(nativeChangesUnderShippedVersion({ version: '0.1.10', ios: { supportsTablet: false }, plugins: [] }, shippedAt('0.1.10'))).toEqual([]);
    // Both changes under 0.1.10, which phones run without them.
    expect(nativeChangesUnderShippedVersion({ version: '0.1.10', ...large }, shippedAt('0.1.10'))).toEqual([
      expect.stringMatching(/^ios: app\.json carries the native iPad app .* at 0\.1\.10, .* build 63\b/),
      expect.stringMatching(/^android: app\.json carries Android's large-screen activity .* at 0\.1\.10, .* build 82\b/),
    ]);
    // Bumped to 0.1.11, and once 0.1.11 is the version in users' hands, built with both.
    expect(nativeChangesUnderShippedVersion({ version: '0.1.11', ...large }, shippedAt('0.1.10'))).toEqual([]);
    expect(nativeChangesUnderShippedVersion({ version: '0.1.11', ...large }, shippedAt('0.1.11'))).toEqual([]);

    // This tree, started as the workflow starts it: both changes, at 0.2.4 (pinned in the first case,
    // since the post-launch build's bump) while ota-targets.json records 0.2.3 on both platforms, builds
    // that carry both changes, so there is nothing to refuse: `status` 0 and `stderr` ''. A pass
    // and a skip read the same here, and the next case keeps the script's start covered on a refused
    // tree of its own.
    const run = spawnSync(process.execPath, ['ugc-mobile/scripts/verify-store-version.mjs'], { cwd: repoRoot, encoding: 'utf8' });
    expect(run.status).toBe(0);
    expect(run.stderr).toBe('');
  });

  // REVIEW-1039-DELTA, note 5: the script checks only when it is the program Node runs, which it
  // told by comparing the path it was started by with its own URL. Node gives a module its real
  // path, so started through a link (a checkout under a linked folder, as macOS's /tmp is) the two
  // differed, nothing was checked, and it ended 0: a pass.
  //
  // Only a refusal tells a run from a skip, so the script runs here in a tree of its own that it
  // refuses, whatever version this tree has. It reads the tree it stands in: a copy of it, in a
  // folder with an app.json carrying both native changes at the version the targets record. Its
  // targets' build numbers (901, 902) are none of the repository's, so the refusal names which tree
  // was read (the check of the fixes, left over 2: on the repository's own tree, from the bump on, a
  // run and a skip both end 0 with nothing said).
  it('checks the tree when it is started through a link', () => {
    const tree = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'store-version-'));
    try {
      const script = path.join(tree, 'scripts', 'verify-store-version.mjs');
      fs.mkdirSync(path.dirname(script));
      fs.copyFileSync(path.join(mobileRoot, 'scripts', 'verify-store-version.mjs'), script);
      fs.writeFileSync(path.join(tree, 'app.json'), JSON.stringify({
        expo: { version: '0.1.10', ios: { supportsTablet: true }, plugins: ['./plugins/withAndroidLargeScreenActivity'] },
      }));
      fs.writeFileSync(path.join(tree, 'ota-targets.json'), JSON.stringify({
        targets: { ios: { appVersion: '0.1.10', buildNumber: 901 }, android: { appVersion: '0.1.10', buildNumber: 902 } },
      }));
      const links = path.join(tree, 'links');
      fs.mkdirSync(links);
      fs.symlinkSync(script, path.join(links, 'verify-store-version.mjs'));
      fs.symlinkSync(path.dirname(script), path.join(links, 'scripts'), 'dir');
      for (const started of [
        script, // its own path, as the workflow starts it
        path.join(links, 'verify-store-version.mjs'), // a linked file
        path.join(links, 'scripts', 'verify-store-version.mjs'), // a linked folder
      ]) {
        const run = spawnSync(process.execPath, [started], { cwd: links, encoding: 'utf8' });
        expect(run.status, started).toBe(1);
        expect(run.stderr, started).toMatch(/^ios: .* at 0\.1\.10, .* build 901\b.*\nandroid: .* at 0\.1\.10, .* build 902\b.*\n$/);
      }
    } finally {
      fs.rmSync(tree, { recursive: true, force: true });
    }
  });

  // The same guard stood in the two checks below (main, since 762b3a641). Each is started here by
  // its own path, through a linked file and through a linked folder, on input it must refuse: what
  // it is given, never this tree, so a version bump cannot turn a refusal into a pass. A skip ends
  // 0 with nothing said, which is what the old guard did for both linked starts.
  it('verifies the EAS build when the check is started through a link', () => {
    const work = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'eas-store-build-'));
    try {
      const sha = 'a'.repeat(40);
      const finished = {
        id: 'build-id',
        status: 'FINISHED',
        platform: 'IOS',
        gitCommitHash: sha,
        appVersion: '0.0.5',
        appBuildVersion: '27',
        buildProfile: 'production',
        distribution: 'STORE',
        isForIosSimulator: false,
        completedAt: '2026-08-04T12:00:00.000Z',
        artifacts: { buildUrl: 'https://expo.dev/artifacts/eas/example.ipa' },
      };
      const view = (name: string, build: object) => {
        const file = path.join(work, name);
        fs.writeFileSync(file, JSON.stringify(build));
        return file;
      };
      const otherCommit = view('other-commit.json', { ...finished, gitCommitHash: 'b'.repeat(40) });
      const exact = view('exact.json', finished);
      const noSubmission = path.join(work, 'submission.log');
      fs.writeFileSync(noSubmission, 'submission did not start\n');
      const output = path.join(work, 'github-output');
      const run = (started: string, args: string[], env: Record<string, string>) => {
        fs.writeFileSync(output, '');
        return spawnSync(process.execPath, [started, ...args], {
          cwd: mobileRoot,
          encoding: 'utf8',
          env: {
            ...process.env,
            EXPECTED_BUILD_ID: 'build-id',
            EXPECTED_SHA: sha,
            EXPECTED_APP_VERSION: '0.0.5',
            EXPECTED_PLATFORM: 'ios',
            GITHUB_OUTPUT: output,
            ...env,
          },
        });
      };

      for (const started of startsOf('verify-eas-store-build.mjs', work)) {
        const refused = run(started, [], { VIEW_PATH: otherCommit });
        expect(refused.status, started).toBe(1);
        expect(refused.stderr, started).toContain('EAS build SHA mismatch');
        expect(fs.readFileSync(output, 'utf8'), started).toBe('');

        const noId = run(started, ['--submission'], { SUBMISSION_LOG_PATH: noSubmission });
        expect(noId.status, started).toBe(1);
        expect(noId.stderr, started).toContain('did not contain a submission ID');
        expect(fs.readFileSync(output, 'utf8'), started).toBe('');

        // And a build it accepts is written out, so a pass is told from a skip as well.
        const accepted = run(started, [], { VIEW_PATH: exact });
        expect(accepted.status, started).toBe(0);
        expect(fs.readFileSync(output, 'utf8'), started).toContain(`commit_sha=${sha}\n`);
      }
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  });

  it('checks the artifact when the bundle check is started through a link', () => {
    const work = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bundled-client-env-'));
    try {
      // An archive that is none: `unzip` cannot list it, and the check must not pass it.
      const notAnArchive = path.join(work, 'app.aab');
      fs.writeFileSync(notAnArchive, 'not an archive');

      for (const started of startsOf('verify-bundled-client-env.mjs', work)) {
        const noArtifact = spawnSync(process.execPath, [started], { cwd: mobileRoot, encoding: 'utf8' });
        expect(noArtifact.status, started).toBe(1);
        expect(noArtifact.stderr, started).toBe('Usage: verify-bundled-client-env.mjs <artifact.aab|.apk|.ipa>\n');

        const unreadable = spawnSync(process.execPath, [started, notAnArchive], { cwd: mobileRoot, encoding: 'utf8' });
        expect(unreadable.status, started).not.toBe(0);
        expect(unreadable.stdout, started).not.toContain('carries all required client configuration');
      }
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  });

  // The other half of the guard: a program that imports either check (as this file does) runs
  // neither. Their inputs are unset here, so a check that ran would end the program non-zero.
  it('runs neither check when a program imports them', () => {
    const work = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'release-check-import-'));
    try {
      const program = path.join(work, 'program.mjs');
      fs.writeFileSync(program, ['verify-eas-store-build.mjs', 'verify-bundled-client-env.mjs']
        .map((name) => `await import(${JSON.stringify(pathToFileURL(path.join(mobileRoot, 'scripts', name)).href)});\n`)
        .join(''));
      const linked = path.join(work, 'linked-program.mjs');
      fs.symlinkSync(program, linked);
      const env = { ...process.env };
      for (const name of ['VIEW_PATH', 'SUBMISSION_LOG_PATH', 'GITHUB_OUTPUT', 'EXPECTED_BUILD_ID', 'EXPECTED_SHA']) delete env[name];

      for (const started of [program, linked]) {
        const run = spawnSync(process.execPath, [started], { cwd: work, encoding: 'utf8', env });
        expect(run.stderr, started).toBe('');
        expect(run.stdout, started).toBe('');
        expect(run.status, started).toBe(0);
      }
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  });

  // Six scripts of this folder told it by the path as given until 2026-12-05 (the two above, the R8
  // inspector, the CMake install, the phone profiler and the OTA publisher). Each carries the
  // check itself, since they are run from copies of one or two files. The path Node was started by
  // is read in one shape only: resolved to its real path, or tested for being there at all. The
  // folders under `scripts/` are read too, so a script added in one is held to the same.
  it('leaves no script comparing the path it was started by as given', () => {
    const scripts = (fs.readdirSync(path.join(mobileRoot, 'scripts'), { recursive: true }) as string[])
      .filter((name) => /\.(mjs|cjs|js|ts)$/.test(name) && !name.split(path.sep).includes('node_modules'));
    expect(scripts.length).toBeGreaterThan(10);
    expect(scripts).toContain('verify-eas-store-build.mjs');
    const allowed = /realpathSync\(process\.argv\[1\]\)|^\s*if \(!process\.argv\[1\]\) return false;$/;
    const offenders = scripts.flatMap((name) =>
      fs.readFileSync(path.join(mobileRoot, 'scripts', name), 'utf8').split('\n')
        .map((line, index) => ({ line, at: `${name}:${index + 1}` }))
        .filter(({ line }) => line.includes('argv[1]') && !allowed.test(line))
        .map(({ at }) => at));
    expect(offenders).toEqual([]);
  });

  it('uses store-native crash reporting without requiring Sentry configuration', () => {
    const packageJson = JSON.parse(read('ugc-mobile/package.json'));
    const appJson = JSON.parse(read('ugc-mobile/app.json'));
    const metroConfig = read('ugc-mobile/metro.config.js');
    const layout = read('ugc-mobile/app/_layout.tsx');
    const readme = read('ugc-mobile/README.md');

    expect(packageJson.dependencies['@sentry/react-native']).toBeUndefined();
    expect(appJson.expo.plugins).not.toContain('@sentry/react-native/expo');
    expect(metroConfig).not.toContain('Sentry');
    expect(layout).not.toContain('Sentry');
    expect(readme).toContain('App Store Connect');
    expect(readme).toContain('Google Play Console');
  });

  it('fails closed on production EAS inputs and pins the release tooling', () => {
    const packageJson = JSON.parse(read('ugc-mobile/package.json'));
    const easJson = JSON.parse(read('ugc-mobile/eas.json'));
    const validator = read('ugc-mobile/scripts/verify-production-build-env.mjs');

    expect(packageJson.scripts['eas-build-pre-install']).toContain(
      'verify-production-build-env.mjs',
    );
    // The Android store build compiles React Native from source, whose native
    // configure step needs the CMake ReactAndroid pins; the EAS image does not
    // ship it (build 2efa1903 failed on CXX1300 on 2026-09-04), so the
    // post-install hook installs it before Gradle runs.
    expect(packageJson.scripts['eas-build-post-install']).toContain(
      'install-android-cmake.mjs',
    );
    expect(easJson.cli.version).toBe('21.2.0');
    expect(easJson.cli.requireCommit).toBe(true);
    // Every iOS build runs on an image chosen here, Xcode 27.2 as on the dev
    // Mac, not the one the SDK's alias points at (Xcode 27.1 for sdk-58).
    // eas-cli 21.2.0's eas.json schema takes any image name; EAS checks it.
    for (const profile of ['development', 'preview', 'production']) {
      expect(easJson.build[profile].ios?.image, profile).toBe('macos-tahoe-26.6-xcode-27.2');
    }
    expect(easJson.build.production.env.MAGICBOOKLET_INCLUDE_DEV_CLIENT).toBe('false');
    // The source build of ReactAndroid for four ABIs overran the EAS free plan's
    // 45-minute limit (build 68 was cancelled in the last native step on
    // 2026-09-04). Play phones only run the ARM ABIs, so the store build pins
    // them through a Gradle project property; local and dev builds keep all
    // four from gradle.properties.
    expect(easJson.build.production.env.ORG_GRADLE_PROJECT_reactNativeArchitectures)
      .toBe('armeabi-v7a,arm64-v8a');
    expect(easJson.submit.staging.android.track).toBe('alpha');
    expect(easJson.submit.staging.android.releaseStatus).toBe('completed');
    expect(validator).toContain('EAS_BUILD_GIT_COMMIT_HASH');
    expect(validator).not.toContain('SENTRY');
  });

  it('refuses every production bundle when public mobile configuration is incomplete', () => {
    const complete = {
      EXPO_PUBLIC_SITE_URL: 'https://magicbooklet.com',
      EXPO_PUBLIC_API_BASE_URL: 'https://magicbooklet.com',
      EXPO_PUBLIC_WEB_API_BASE_URL: 'https://magicbooklet.com',
      EXPO_PUBLIC_SUPABASE_URL: 'https://project.supabase.co',
      EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_example',
      EXPO_PUBLIC_REVENUECAT_IOS_API_KEY: 'appl_example',
      EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY: 'goog_example',
    };

    expect(getMissingProductionClientEnv(complete)).toEqual([]);
    expect(
      getMissingProductionClientEnv({
        ...complete,
        EXPO_PUBLIC_SUPABASE_URL: '',
        EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY: '   ',
      }),
    ).toEqual([
      'EXPO_PUBLIC_SUPABASE_URL',
      'EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY',
    ]);

    const appConfig = read('ugc-mobile/app.config.ts');
    expect(appConfig).toContain("process.env.NODE_ENV === 'production'");
    expect(appConfig).toContain("process.env.EAS_BUILD_PROFILE === 'production'");
  });

  it('rejects a store artifact whose bundle lost the inlined client configuration', () => {
    const expected = {
      EXPO_PUBLIC_SUPABASE_URL: 'https://project.supabase.co',
      EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_example',
      EXPO_PUBLIC_REVENUECAT_IOS_API_KEY: 'appl_example',
      EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY: 'goog_example',
    };
    const carriesEverything = Object.values(expected).join(' ');

    expect(findBundledEnvProblems(carriesEverything, expected)).toEqual([]);

    // The shipped 0.1.1 Android bundle: valid, signed, and silently unusable.
    const problems = findBundledEnvProblems('https://magicbooklet.com', expected);
    expect(problems).toHaveLength(4);
    expect(problems[0]).toContain('EXPO_PUBLIC_SUPABASE_URL');
    expect(problems[0]).toContain('not inlined');

    // An expected value we cannot even name is a failure, never a silent pass.
    expect(
      findBundledEnvProblems(carriesEverything, { ...expected, EXPO_PUBLIC_SUPABASE_URL: '  ' }),
    ).toEqual([
      expect.stringContaining('EXPO_PUBLIC_SUPABASE_URL has no expected value'),
    ]);
  });

  it('builds only an exact green main SHA and submits only to protected tester tracks', () => {
    const workflow = read('.github/workflows/mobile-store-release.yml');
    const submitStepStart = workflow.indexOf('- name: Submit to TestFlight or closed alpha');
    const summaryStepStart = workflow.indexOf('- name: Write verified release summary');
    const testerSubmissionStep = workflow.slice(submitStepStart, summaryStepStart);
    const livePrebuildCheck = workflow.indexOf(
      '- name: Verify production serves the authorized commit before build',
    );
    const buildStep = workflow.indexOf('- name: Build signed production artifact');
    const presubmitCheck = workflow.indexOf(
      '- name: Reconfirm main before test-track submission',
    );

    expect(workflow).toContain('actions/workflows/quality.yml/runs?head_sha=');
    expect(workflow).toContain('actions/workflows/production-release.yml/runs?head_sha=');
    expect(workflow).toContain('/api/app-version?release=${EXPECTED_SHA}');
    expect(workflow.match(/body\.buildId !== process\.env\.EXPECTED_SHA/g)).toHaveLength(2);
    expect(workflow).toContain('test "$app_version" = "0.2.4"');
    expect(workflow).toContain('verify-eas-store-build.mjs');
    expect(workflow).toContain('EXPECTED_APP_VERSION');
    expect(workflow).toContain('TESTFLIGHT_INTERNAL_GROUP: ${{ vars.TESTFLIGHT_INTERNAL_GROUP }}');
    expect(workflow).toContain('--groups "$TESTFLIGHT_INTERNAL_GROUP"');
    expect(workflow).toContain('--profile production');
    expect(workflow).toContain('Submit to TestFlight or closed alpha');
    expect(submitStepStart).toBeGreaterThan(-1);
    expect(summaryStepStart).toBeGreaterThan(submitStepStart);
    expect(livePrebuildCheck).toBeGreaterThan(-1);
    expect(buildStep).toBeGreaterThan(livePrebuildCheck);
    expect(presubmitCheck).toBeGreaterThan(buildStep);
    expect(submitStepStart).toBeGreaterThan(presubmitCheck);
    expect(testerSubmissionStep).toContain('--profile staging');
    expect(testerSubmissionStep).not.toContain('--profile production');
    expect(workflow).not.toContain('submit_profile:');
    expect(workflow).toContain('| Platform |');
    expect(workflow).toContain('| App version |');
    expect(workflow).toContain('| Native build number |');
    expect(workflow).toContain('| Build ID |');
    expect(workflow).toContain('| Submission ID |');
    expect(workflow).toContain('| Commit SHA |');
  });

  it('accepts only a finished signed store artifact for the exact build inputs', () => {
    const sha = 'a'.repeat(40);
    const verified = verifyEasStoreBuild(
      {
        id: 'build-id',
        status: 'FINISHED',
        platform: 'IOS',
        gitCommitHash: sha,
        appVersion: '0.0.5',
        appBuildVersion: '27',
        buildProfile: 'production',
        distribution: 'STORE',
        isForIosSimulator: false,
        completedAt: '2026-08-04T12:00:00.000Z',
        artifacts: {
          buildUrl: 'https://expo.dev/artifacts/eas/example.ipa',
        },
      },
      {
        buildId: 'build-id',
        sha,
        appVersion: '0.0.5',
        platform: 'ios',
      },
    );

    expect(verified).toMatchObject({
      platform: 'ios',
      appVersion: '0.0.5',
      nativeBuildNumber: '27',
      buildId: 'build-id',
      commitSha: sha,
    });
  });

  it.each([
    ['wrong commit', { gitCommitHash: 'b'.repeat(40) }, 'SHA mismatch'],
    ['wrong version', { appVersion: '0.0.4' }, 'app version mismatch'],
    ['unfinished build', { status: 'IN_PROGRESS' }, 'not finished'],
    ['internal artifact', { distribution: 'INTERNAL' }, 'not a signed store distribution'],
    ['missing artifact', { artifacts: {} }, 'store artifact URL is missing'],
  ])('rejects %s metadata before submission', (_name, override, error) => {
    const sha = 'a'.repeat(40);
    const build = {
      id: 'build-id',
      status: 'FINISHED',
      platform: 'ANDROID',
      gitCommitHash: sha,
      appVersion: '0.0.5',
      appBuildVersion: '39',
      buildProfile: 'production',
      distribution: 'STORE',
      completedAt: '2026-08-04T12:00:00.000Z',
      artifacts: {
        buildUrl: 'https://expo.dev/artifacts/eas/example.aab',
      },
      ...override,
    };

    expect(() => verifyEasStoreBuild(build, {
      buildId: 'build-id',
      sha,
      appVersion: '0.0.5',
      platform: 'android',
    })).toThrow(error);
  });

  it('extracts the EAS submission ID used in the release summary', () => {
    const id = '12345678-1234-4abc-8def-123456789abc';
    const output = `Submission details: https://expo.dev/accounts/team/projects/app/submissions/${id}`;

    expect(extractEasSubmissionId(output)).toBe(id);
    expect(() => extractEasSubmissionId('submission did not start')).toThrow(
      'did not contain a submission ID',
    );
  });
});
