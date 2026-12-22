import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  INITIAL_VIDEO_LOAD_RECOVERY,
  recoverFromVideoLoadFailure,
  recoverOnManualVideoRetry,
  VIDEO_LOAD_FAILURE_CAUSES,
  videoAttemptSource,
} from '../lib/video-load-recovery';

const mobileRoot = path.resolve(__dirname, '..');

function sourceFiles(root: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(root)) {
    const absolutePath = path.join(root, entry);
    const stats = statSync(absolutePath);
    if (stats.isDirectory()) files.push(...sourceFiles(absolutePath));
    else if (/\.tsx?$/.test(entry)) files.push(absolutePath);
  }
  return files;
}

/** Comments may mention a player; only code counts. A `//` after a colon is a URL, not a comment. */
function stripComments(source: string) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/**
 * Every way the app makes an expo-video player, and the one way it gives a
 * source to a player made empty (Android's preview player, which gets its clip
 * once its view has a surface).
 */
const PLAYER_CONSTRUCTION = /(?<!function )\b(?:useVideoPlayer|createVideoPlayer|useViewerVideoPlayer|useVideoSourceAfterSurface)\(/g;
const CACHED_SOURCE = /\buseCaching:\s*true\b|\bcachedVideoSource\(/;

/** The text of a call's first argument, given the index of its opening parenthesis. */
function firstArgument(code: string, openParen: number) {
  let depth = 0;
  for (let index = openParen; index < code.length; index += 1) {
    const char = code[index];
    if (char === '(' || char === '[' || char === '{') depth += 1;
    else if (char === ')' || char === ']' || char === '}') {
      depth -= 1;
      if (depth === 0) return code.slice(openParen + 1, index);
    } else if (char === ',' && depth === 1) return code.slice(openParen + 1, index);
  }
  return code.slice(openParen + 1);
}

/** The players a source file makes, and how many of them read their clip straight from the network. */
export function countVideoPlayers(source: string) {
  const code = stripComments(source);
  const sources = [...code.matchAll(PLAYER_CONSTRUCTION)]
    .map((match) => firstArgument(code, match.index + match[0].length - 1));
  return { players: sources.length, uncached: sources.filter((argument) => !CACHED_SOURCE.test(argument)).length };
}

/** Files that make a player from a source someone else built. Each says who caches it. */
const EXEMPT: Record<string, string> = {
  'lib/use-viewer-video-player.ts': "the reel's hook: app/viewer.tsx hands it a cached source",
  'lib/audio-creation-native-player.ts': "an audio creation's player: it never loops, so no copy queues behind another, and expo-video's iOS cache refuses a response that is not video/*",
  'lib/video-frame.ts': "a still's player: it never plays or loops, its item buffers no more than a second ahead, and it is let go once the still is read",
  'components/launch-splash.tsx': "the launch sting: a clip bundled with the app, read from its own files, played once and never looped, so there is nothing to download again",
  'components/bundled-clip-loop.tsx': "a clip bundled with the app, read from its own files however often it loops, so there is nothing to download again",
  'lib/media-file-length.ts': "a picked track's player: it reads a file already on the phone, never plays or loops, and is let go once the length is read",
};

/**
 * Every player loops, and on Android a loop is the clip queued again behind
 * itself. ExoPlayer buffers 50 seconds ahead across those copies, and each copy
 * of a clip that is not read through the video cache is a new download of the
 * whole file. The create screen's reference tile did that until 2026-10-02: a
 * paused 12s clip was fetched five times on every open, a 5s result eleven
 * times, and a playing preview once more on every loop. Nothing on screen shows
 * it, so the rule is held here: a player's source says it is cached.
 */
describe('video player cache coverage', () => {
  const files = ['app', 'components', 'lib'].flatMap((root) => sourceFiles(path.join(mobileRoot, root)));
  const players = files
    .map((file) => ({ file: path.relative(mobileRoot, file), ...countVideoPlayers(readFileSync(file, 'utf8')) }))
    .filter((entry) => entry.players > 0);

  it('tells a cached source from an uncached one', () => {
    expect(countVideoPlayers('const player = useVideoPlayer(source, (instance) => { instance.loop = true; });'))
      .toEqual({ players: 1, uncached: 1 });
    expect(countVideoPlayers('const player = createVideoPlayer({ uri, headers }, MEDIA_PLAYER_OPTIONS);'))
      .toEqual({ players: 1, uncached: 1 });
    expect(countVideoPlayers('const player = createVideoPlayer({ ...source, useCaching: true }, MEDIA_PLAYER_OPTIONS);'))
      .toEqual({ players: 1, uncached: 0 });
    expect(countVideoPlayers('const player = useVideoPlayer(cachedVideoSource(source), (instance) => { instance.loop = true; });'))
      .toEqual({ players: 1, uncached: 0 });
    expect(countVideoPlayers('const own = useViewerVideoPlayer(lent ? null : { ...source, useCaching: true }, (instance) => {});'))
      .toEqual({ players: 1, uncached: 0 });
    expect(countVideoPlayers('const surface = useVideoSourceAfterSurface(afterSurface ? cachedVideoSource(source) : null, player);'))
      .toEqual({ players: 1, uncached: 0 });
    expect(countVideoPlayers('const surface = useVideoSourceAfterSurface(afterSurface ? source : null, player);'))
      .toEqual({ players: 1, uncached: 1 });
    // A hook's own definition makes nothing.
    expect(countVideoPlayers('export function useVideoSourceAfterSurface(source: VideoSource, player: VideoPlayer) {}'))
      .toEqual({ players: 0, uncached: 0 });
    // Caching named only in a comment or in a later argument does not count.
    expect(countVideoPlayers('// useCaching: true\nconst player = useVideoPlayer(source, () => ({ useCaching: true }));'))
      .toEqual({ players: 1, uncached: 1 });
    // An attempt's source names the cached one it starts from; a cache switched
    // by hand does not say who turns it off, or on which phone.
    expect(countVideoPlayers('const player = createVideoPlayer(videoAttemptSource({ ...source, useCaching: true }, uncached), OPTIONS);'))
      .toEqual({ players: 1, uncached: 0 });
    expect(countVideoPlayers('const player = createVideoPlayer({ ...source, useCaching: !uncached }, OPTIONS);'))
      .toEqual({ players: 1, uncached: 1 });
  });

  // The reel, the result previews and the feed tiles try a failed load again
  // (lib/video-load-recovery.ts, 2026-12-04), and an iPhone's next attempts go
  // around the cache, whose loader failed the clip at one answer over 5 s. That
  // is the one way a player here reads its clip uncached, so it is held to
  // what keeps the rule above whole: Android, where a loop is a new download of
  // an uncached clip, never takes it.
  it('takes an attempt around the cache on an iPhone after a failed load, and never on Android', () => {
    let android = INITIAL_VIDEO_LOAD_RECOVERY;
    for (const cause of VIDEO_LOAD_FAILURE_CAUSES) {
      android = recoverFromVideoLoadFailure(android, { cause, platform: 'android' }).recovery;
      expect(android.uncached).toBe(false);
      android = recoverOnManualVideoRetry(android);
      expect(android.uncached).toBe(false);
    }
    expect(INITIAL_VIDEO_LOAD_RECOVERY.uncached).toBe(false);
    expect(recoverFromVideoLoadFailure(INITIAL_VIDEO_LOAD_RECOVERY, { cause: 'timeout', platform: 'ios' }).recovery.uncached)
      .toBe(true);

    const cached = { uri: 'https://example.com/clip.mp4', useCaching: true };
    expect(videoAttemptSource(cached, false)).toBe(cached);
    expect(videoAttemptSource(cached, true)).toEqual({ uri: 'https://example.com/clip.mp4', useCaching: false });
  });

  it('sees the players the app makes', () => {
    expect(players.map((entry) => entry.file).sort()).toEqual(expect.arrayContaining([
      'app/viewer.tsx',
      'components/feed-video-preview.tsx',
      'components/recoverable-video-preview.tsx',
    ]));
  });

  it('reads every player through the video cache', () => {
    const uncached = players
      .filter((entry) => !(entry.file in EXEMPT) && entry.uncached > 0)
      .map((entry) => `${entry.file}: ${entry.uncached} of ${entry.players}`);
    expect(uncached).toEqual([]);
  });

  it('holds the uncached audio player to the two things its exemption rests on', () => {
    const audio = stripComments(readFileSync(path.join(mobileRoot, 'lib/audio-creation-native-player.ts'), 'utf8'));
    // No loop, so Android never queues the file behind itself.
    expect(audio).toContain('player.loop = false;');
    expect(audio).not.toMatch(/\.loop = true/);
    // And the reason it cannot simply be cached: on iOS the cache answers a
    // sound file with an unsupported-format error.
    const iosCache = readFileSync(
      path.join(mobileRoot, 'node_modules/expo-video/ios/Cache/ResourceLoaderDelegate.swift'), 'utf8',
    );
    expect(iosCache).toMatch(/func isSupported\(mimeType: String\?\) -> Bool \{\s*return mimeType\?\.starts\(with: "video\/"\) \?\? false/);
  });

  it("holds the uncached still's player to the three things its exemption rests on", () => {
    const still = stripComments(readFileSync(path.join(mobileRoot, 'lib/video-frame.ts'), 'utf8'));
    // It never plays or loops, so nothing queues behind it.
    expect(still).not.toMatch(/\.play\(\)|\.loop = true/);
    // Its item buffers no more than a second ahead.
    expect(still).toMatch(/preferredForwardBufferDuration: 1 \}/);
    // And it is let go whatever the read did.
    expect(still).toMatch(/finally \{[^}]*player\.release\(\);\s*\}/);
  });

  it("holds the launch sting's uncached player to the two things its exemption rests on", () => {
    const sting = stripComments(readFileSync(path.join(mobileRoot, 'components/launch-splash.tsx'), 'utf8'));
    // It never loops, so Android never queues the clip behind itself.
    expect(sting).toContain('instance.loop = false;');
    expect(sting).not.toMatch(/\.loop = true/);
    // And every clip it plays is bundled with the app, read from its own files.
    const sources = [...sting.matchAll(/^import \w+ from '([^']+\.mp4)';$/gm)].map((match) => match[1]);
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.every((source) => source.startsWith('../assets/video/'))).toBe(true);
    expect(sting).not.toMatch(/uri:/);
  });

  it('keeps no exemption for a file that no longer makes a player', () => {
    const stale = Object.keys(EXEMPT).filter((file) => !players.some((entry) => entry.file === file));
    expect(stale).toEqual([]);
  });
});
