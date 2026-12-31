#!/usr/bin/env node
// Opens a signed store bundle (.aab) on a running Android emulator and says whether it launches:
// three cold starts, no crash, the first screen drawn each time. It stands in for a person's look
// at the phone before a build goes to production (docs/production-deployment-runbook.md,
// "Store builds to production by themselves"). Build 0.2.4 (89) passed every other check and
// crashed on each launch, which this catches.
//
//   node ugc-mobile/scripts/store-launch-check.mjs --aab app.aab --bundletool bundletool.jar --out <dir>
//
// The bundle is turned into one APK that carries every ABI it was built with and is signed with a
// throwaway key, so Google sign-in and Play billing do not work in it; neither is looked at.
// Exit codes: 0 opened every time, 1 did not, 2 the check itself could not run (no emulator, no
// install), which says nothing about the build.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PACKAGE = 'com.magicbooklet.mobile';
export const COLD_STARTS = 3;
/** The tab bar, which every first screen carries, signed in or not (`app/(tabs)/_layout.tsx`). */
export const FIRST_SCREEN_LABELS = ['Home', 'Explore', 'Create', 'Alerts', 'Profile'];
/** The root error boundary's title: a screen is drawn, and it is the wrong one. */
export const ERROR_SCREEN_TEXT = 'Something went wrong';
/** How long a cold start may take to draw, under the emulator's ARM translation. */
const DRAW_TIMEOUT_MS = 120_000;
/** How long the app must then stay up. */
const SETTLE_MS = 10_000;

const CANNOT_RUN = 2;

/**
 * The lines that say this app died, for our package only: another process of the emulator crashing
 * is not the build's fault. Billing and sign-in errors, normal on an emulator, are not deaths.
 */
export function findCrash(logcat, packageName = PACKAGE) {
  const lines = logcat.split('\n');
  const escaped = packageName.replace(/\./g, '\\.');
  const ours = new RegExp(`Process: ${escaped}(?=[,:\\s]|$)`);
  for (const [index, line] of lines.entries()) {
    if (/FATAL EXCEPTION/.test(line)) {
      const block = lines.slice(index, index + 60);
      if (!block.slice(0, 4).some((candidate) => ours.test(candidate))) continue;
      const causes = block.filter((candidate) => /Caused by: |AndroidRuntime: [a-zA-Z_$][\w$.]*(Exception|Error)\b/.test(candidate));
      return message(causes.at(-1) ?? line);
    }
    if (new RegExp(`>>> ${escaped}(:\\S+)? <<<`).test(line)) return `native crash: ${message(line)}`;
    if (new RegExp(`ANR in ${escaped}\\b`).test(line)) return `not responding: ${message(line)}`;
  }
  return null;
}

/** A logcat line without its stamp, ids and tag. */
function message(line) {
  return line.replace(/^.*?\b[VDIWEF]\s+[\w.$:-]+\s*:\s?/, '').trim().slice(0, 300);
}

/** The words a screen shows or speaks, from a `uiautomator dump`. */
export function readScreenWords(xml) {
  const words = [];
  for (const [, , value] of xml.matchAll(/\b(text|content-desc)="([^"]*)"/g)) {
    if (value.trim()) words.push(decodeXml(value).trim());
  }
  return words;
}

function decodeXml(value) {
  return value
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** Whether the words are the first screen's: at least four of the five tabs. */
export function isFirstScreen(words) {
  const seen = FIRST_SCREEN_LABELS.filter((label) => words.some((word) => word === label || word.startsWith(`${label},`)));
  return seen.length >= FIRST_SCREEN_LABELS.length - 1;
}

/**
 * One cold start's verdict from what was read of it. `pids` are the app's process at the first
 * look and at the last; a changed or missing one is a death even when the log lost its reason.
 */
export function judgeOpen({ logcat, words, pids }) {
  const crash = findCrash(logcat);
  if (crash) return { ok: false, reason: `crashed: ${crash}` };
  if (!pids.last) return { ok: false, reason: 'the app was no longer running' };
  if (pids.first && pids.first !== pids.last) return { ok: false, reason: 'the app restarted by itself' };
  if (words.some((word) => word.includes(ERROR_SCREEN_TEXT))) {
    return { ok: false, reason: `the error screen was drawn ("${ERROR_SCREEN_TEXT}")` };
  }
  if (!isFirstScreen(words)) return { ok: false, reason: 'the first screen was not drawn' };
  return { ok: true, reason: 'opened, first screen drawn' };
}

/** The whole check: every cold start must pass, and there must be three. */
export function judgeLaunch(opens) {
  const failed = opens.findIndex((open) => !open.ok);
  if (failed >= 0) return { verdict: 'failed', reason: `open ${failed + 1} of ${COLD_STARTS}: ${opens[failed].reason}` };
  if (opens.length < COLD_STARTS) return { verdict: 'failed', reason: `only ${opens.length} of ${COLD_STARTS} opens were made` };
  return { verdict: 'passed', reason: `${COLD_STARTS} of ${COLD_STARTS} cold starts opened, first screen drawn` };
}

class CannotRun extends Error {}

function run(command, args, { timeout = 120_000, allowFailure = false, encoding = 'utf8' } = {}) {
  const result = spawnSync(command, args, { encoding, timeout, maxBuffer: 256 * 1024 * 1024 });
  if (result.error) throw new CannotRun(`${command} ${args[0] ?? ''}: ${result.error.message}`);
  if (result.status !== 0 && !allowFailure) {
    throw new CannotRun(`${command} ${args.slice(0, 3).join(' ')} ended ${result.status}: ${String(result.stderr || result.stdout).slice(-600)}`);
  }
  return result.stdout;
}

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** One APK with every ABI of the bundle, signed with a key made for this run. */
function universalApk(aab, bundletool, out) {
  const keystore = path.join(out, 'throwaway.jks');
  const pass = 'throwaway';
  run('keytool', ['-genkeypair', '-keystore', keystore, '-storepass', pass, '-keypass', pass, '-alias', 'k',
    '-keyalg', 'RSA', '-keysize', '2048', '-validity', '2', '-dname', 'CN=launch-check']);
  const apks = path.join(out, 'app.apks');
  run('java', ['-jar', bundletool, 'build-apks', `--bundle=${aab}`, `--output=${apks}`, '--overwrite', '--mode=universal',
    `--ks=${keystore}`, `--ks-pass=pass:${pass}`, '--ks-key-alias=k', `--key-pass=pass:${pass}`], { timeout: 600_000 });
  run('unzip', ['-o', '-q', apks, 'universal.apk', '-d', out]);
  fs.rmSync(apks);
  return path.join(out, 'universal.apk');
}

async function checkLaunch({ aab, bundletool, out, serial }) {
  fs.mkdirSync(out, { recursive: true });
  const device = serial ? ['-s', serial] : [];
  const adb = (args, options) => run('adb', [...device, ...args], options);
  const pidOf = () => adb(['shell', 'pidof', PACKAGE], { allowFailure: true }).trim().split(/\s+/)[0] ?? '';
  const screenWords = () => {
    // Fails while the screen never comes to rest; the next look asks again.
    const dumped = adb(['shell', 'uiautomator', 'dump', '/sdcard/launch-check.xml'], { allowFailure: true, timeout: 60_000 });
    if (!/dumped to/i.test(dumped)) return [];
    return readScreenWords(adb(['shell', 'cat', '/sdcard/launch-check.xml'], { allowFailure: true }));
  };

  console.log(`emulator: Android ${adb(['shell', 'getprop', 'ro.build.version.release']).trim()}, ABIs ${adb(['shell', 'getprop', 'ro.product.cpu.abilist']).trim()}`);
  const apk = universalApk(aab, bundletool, out);
  // The crash and ANR dialogs would cover the screen; the log and the process say it instead.
  adb(['shell', 'settings', 'put', 'global', 'hide_error_dialogs', '1']);
  adb(['uninstall', PACKAGE], { allowFailure: true });
  adb(['install', '-r', apk], { timeout: 600_000 });
  fs.rmSync(apk);

  const opens = [];
  for (let open = 1; open <= COLD_STARTS; open += 1) {
    adb(['shell', 'am', 'force-stop', PACKAGE]);
    adb(['logcat', '-c'], { allowFailure: true });
    const startedAt = Date.now();
    adb(['shell', 'am', 'start', '-n', `${PACKAGE}/.MainActivity`]);
    await sleep(2_000);
    const pids = { first: pidOf(), last: '' };
    let words = [];
    let logcat = '';
    while (Date.now() - startedAt < DRAW_TIMEOUT_MS) {
      words = screenWords();
      logcat = adb(['logcat', '-d']);
      if (isFirstScreen(words) || findCrash(logcat)) break;
      await sleep(2_000);
    }
    const drawnAfter = Date.now() - startedAt;
    if (!findCrash(logcat)) {
      pids.first ||= pidOf();
      await sleep(SETTLE_MS);
      const later = screenWords();
      if (later.length > 0) words = later;
      logcat = adb(['logcat', '-d']);
    }
    pids.last = pidOf();
    fs.writeFileSync(path.join(out, `open-${open}.log`), logcat);
    fs.writeFileSync(path.join(out, `open-${open}-words.txt`), `${words.join('\n')}\n`);
    fs.writeFileSync(path.join(out, `open-${open}.png`), adb(['exec-out', 'screencap', '-p'], { encoding: 'buffer' }));
    const result = judgeOpen({ logcat, words, pids });
    opens.push(result);
    console.log(`open ${open} of ${COLD_STARTS}: ${result.ok ? 'ok' : 'FAILED'}, ${result.reason} (${Math.round(drawnAfter / 1000)} s)`);
    if (!result.ok) break;
  }
  return judgeLaunch(opens);
}

function argument(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index > 0 ? process.argv[index + 1] : undefined;
}

async function runCli() {
  const [aab, bundletool, out] = ['aab', 'bundletool', 'out'].map(argument);
  if (!aab || !bundletool || !out) {
    console.error('Usage: store-launch-check.mjs --aab <app.aab> --bundletool <bundletool.jar> --out <dir> [--serial <device>]');
    process.exitCode = CANNOT_RUN;
    return;
  }
  let result;
  try {
    result = await checkLaunch({ aab, bundletool, out, serial: argument('serial') });
  } catch (error) {
    if (!(error instanceof CannotRun)) throw error;
    result = { verdict: 'could_not_run', reason: error.message };
  }
  fs.writeFileSync(path.join(out, 'verdict.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.log(`launch check ${result.verdict}: ${result.reason}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `verdict=${result.verdict}\n`);
  process.exitCode = { passed: 0, failed: 1 }[result.verdict] ?? CANNOT_RUN;
}

/** Whether Node runs this file as its program, by real path (see verify-eas-store-build.mjs). */
function startedAsProgram() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (startedAsProgram()) {
  await runCli();
}
