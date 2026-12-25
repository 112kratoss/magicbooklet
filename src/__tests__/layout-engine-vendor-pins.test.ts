// @vitest-environment node
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// src/vendor/blockout/ is third-party code: the engine and the three.js viewport of Blockout by Sam
// Wasserman, Apache-2.0, taken at one upstream commit. Its licence asks that we keep LICENSE and NOTICE and say which files
// we changed, and anyone reading the folder should be able to tell upstream's bytes from ours. So
// PINS.json records what every file was at the pin and what it is now, and this test holds the
// folder to it: an edit there fails here until the file's pin, its first-lines notice and its entry
// in MODIFICATIONS.md all say so. The steps are in MODIFICATIONS.md, "How a change to this folder is
// made".
const VENDOR = path.join(process.cwd(), 'src/vendor/blockout');
const UPSTREAM_COMMIT = '3f2d0564fd575f70fc28e9bfaa7e94b05e3955d9';

// One digest over every `path upstreamSha256 upstreamGitBlob` line of PINS.json, sorted. PINS.json
// says what upstream was; this says PINS.json still says it. Both of upstream's ids are in it: a
// file we changed no longer has upstream's bytes to check its recorded blob id against, so without
// the digest nothing would hold that id. Moving to another upstream commit changes this line, the
// commit above and MODIFICATIONS.md together, which is what a reviewer should see.
const UPSTREAM_RECORD_DIGEST = 'c97c56674fef10ebe792fcc6acaeccd3c3b1574873df3a68b5509240ca1d4ff7';

const PORT_NOTICE = '// Modified for cross-platform Windows support in 2026; see MODIFICATIONS.md.';
const OUR_NOTICE = /Modified by Magic Booklet in 20\d\d; see MODIFICATIONS\.md\./;
const CHANGED_HEADING = '## Files changed from the pin';

type Pin = { upstreamPath: string; upstreamGitBlob: string; upstreamSha256: string; sha256: string };
type Pins = {
  upstream: { commit: string; repository: string; license: string };
  upstreamModifications: { upstreamBytes: number; upstreamGitBlob: string; upstreamSha256: string };
  files: Record<string, Pin>;
};

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
// The id git gives a file's contents, so a pin can be checked against upstream's own tree.
const gitBlobId = (bytes: Buffer): string =>
  createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

const read = (relative: string): Buffer => readFileSync(path.join(VENDOR, relative));
const pins = JSON.parse(read('PINS.json').toString('utf8')) as Pins;
const modifications = read('MODIFICATIONS.md');
const pinned = Object.keys(pins.files).sort();
const changed = pinned.filter((file) => pins.files[file].sha256 !== pins.files[file].upstreamSha256);

/** The paths our section of MODIFICATIONS.md lists as changed: the bullets under its heading. */
function filesListedAsChanged(): string[] {
  const text = modifications.toString('utf8');
  const start = text.indexOf(`\n${CHANGED_HEADING}\n`);
  if (start === -1) throw new Error(`MODIFICATIONS.md has no "${CHANGED_HEADING}" section`);
  const body = text.slice(start + CHANGED_HEADING.length + 2);
  const section = body.slice(0, body.search(/^## /m) === -1 ? undefined : body.search(/^## /m));
  return [...section.matchAll(/^- `([^`]+)`/gm)].map((match) => match[1]).sort();
}

describe('the vendored layout engine is what its pins say', () => {
  it('names the upstream commit it was taken at', () => {
    expect(pins.upstream.commit).toBe(UPSTREAM_COMMIT);
    expect(pins.upstream.license).toBe('Apache-2.0');
    expect(modifications.toString('utf8')).toContain(`Pinned commit: \`${UPSTREAM_COMMIT}\``);
  });

  const upstreamRecordDigest = (files: Record<string, Pin>): string =>
    sha256(
      Buffer.from(
        Object.keys(files)
          .sort()
          .map((file) => `${file} ${files[file].upstreamSha256} ${files[file].upstreamGitBlob}\n`)
          .join(''),
        'utf8',
      ),
    );

  it('keeps the record of what upstream was', () => {
    expect(upstreamRecordDigest(pins.files)).toBe(UPSTREAM_RECORD_DIGEST);
  });

  it("holds a changed file's upstream ids too, which its own bytes can no longer vouch for", () => {
    // The files we changed are the ones whose recorded upstream blob id nothing else checks.
    expect(changed).toEqual([
      'engine/assets.ts',
      'engine/camera-moves.ts',
      'engine/choreography.ts',
      'engine/evaluate.ts',
      'engine/motions.ts',
      'engine/types.ts',
      'viewport/SceneManager.ts',
      'viewport/builders.ts',
    ]);
    for (const file of changed) {
      for (const field of ['upstreamGitBlob', 'upstreamSha256'] as const) {
        const edited = structuredClone(pins.files);
        edited[file][field] = edited[file][field].replace(/^./, (first) => (first === '0' ? '1' : '0'));
        expect(upstreamRecordDigest(edited), `${file} ${field}`).not.toBe(UPSTREAM_RECORD_DIGEST);
      }
    }
  });

  it('holds exactly the pinned files: the engine, the one helper it imports, the viewport, the licence and the notice', () => {
    const onDisk = filesUnder(VENDOR)
      .map((full) => path.relative(VENDOR, full).split(path.sep).join('/'))
      .filter((file) => file !== 'PINS.json' && file !== 'MODIFICATIONS.md')
      .sort();
    expect(onDisk).toEqual(pinned);
    expect(pinned.filter((file) => file.startsWith('engine/'))).toHaveLength(19);
    expect(pinned.filter((file) => !file.startsWith('engine/'))).toEqual([
      'LICENSE',
      'NOTICE',
      'shared/portable-paths.ts',
      // The three.js viewport the studio's 3D view is (upstream's src/renderer/viewport/).
      'viewport/SceneManager.ts',
      'viewport/builders.ts',
    ]);
  });

  it.each(pinned)('%s has the bytes its pin records', (file) => {
    const bytes = read(file);
    expect(sha256(bytes)).toBe(pins.files[file].sha256);
    if (!changed.includes(file)) {
      // An unchanged file is upstream's blob, bit for bit.
      expect(gitBlobId(bytes)).toBe(pins.files[file].upstreamGitBlob);
    }
  });

  it('never changes LICENSE or NOTICE', () => {
    for (const file of ['LICENSE', 'NOTICE']) {
      expect(pins.files[file].sha256).toBe(pins.files[file].upstreamSha256);
    }
    expect(read('NOTICE').toString('utf8')).toContain('Sam Wasserman (wassermanproductions.com)');
  });

  it("keeps upstream's MODIFICATIONS.md whole at the top of ours", () => {
    const { upstreamBytes, upstreamGitBlob, upstreamSha256 } = pins.upstreamModifications;
    const upstreamPart = modifications.subarray(0, upstreamBytes);
    expect(sha256(upstreamPart)).toBe(upstreamSha256);
    expect(gitBlobId(upstreamPart)).toBe(upstreamGitBlob);
    expect(modifications.length).toBeGreaterThan(upstreamBytes);
  });

  it('lists in MODIFICATIONS.md every file that differs from the pin, and no other', () => {
    expect(filesListedAsChanged()).toEqual(changed);
  });

  it.each(changed.length > 0 ? changed : ['(no file is changed)'])(
    '%s says in its first lines that we changed it',
    (file) => {
      if (changed.length === 0) return;
      const firstLines = read(file).toString('utf8').split('\n').slice(0, 5).join('\n');
      expect(firstLines).toMatch(OUR_NOTICE);
    },
  );

  it("keeps the notices upstream's contributors left on the files they changed", () => {
    for (const file of ['engine/schema.ts', 'engine/strings.ts']) {
      expect(read(file).toString('utf8').split('\n').slice(0, 5)).toContain(PORT_NOTICE);
    }
  });
});
