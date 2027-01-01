// @vitest-environment node
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { applyLayoutOps } from '@/lib/layout-ops';
import {
  LAYOUT_STORAGE_LIMITS,
  LAYOUT_DOC_MAX_DEPTH,
  LayoutDocTooDeepError,
  layoutDocBytes,
  layoutUtf8Bytes,
  readLayoutExportInput,
  summarizeLayoutDoc,
} from '@/lib/layout-projects';

const staged = (): LayoutDoc => {
  const result = applyLayoutOps(createLayoutDoc(), [
    { op: 'set_environment', sceneId: 'sc1', kit: 'env.park' },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'ana', assetId: 'person.woman', x: 0, z: 0 },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'car', assetId: 'vehicle.sedan', x: 4, z: 0 },
    { op: 'create_shot', sceneId: 'sc1', shotId: 'sh2' },
    { op: 'create_scene', sceneId: 'sc2', shotId: 'sh3' },
  ]);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};

describe('what the list says of a layout', () => {
  it('counts scenes, shots and subjects, and leaves the environment kit out of the subjects', () => {
    expect(summarizeLayoutDoc(staged())).toEqual({ scenes: 2, shots: 3, subjects: 2 });
    expect(summarizeLayoutDoc(createLayoutDoc())).toEqual({ scenes: 1, shots: 1, subjects: 0 });
  });
});

describe('how the server counts a document', () => {
  it('counts UTF-8 bytes as an encoder does, with no encoder', () => {
    for (const text of ['', 'plain', 'café', 'नमस्ते', '日本語', '🎬 take 2', 'a\u{1F600}b', '\ud83d']) {
      expect(layoutUtf8Bytes(text), JSON.stringify(text)).toBe(new TextEncoder().encode(text).length);
    }
  });

  // The database records a document's size as the bytes of its jsonb text, and the server's cap,
  // the tables' check and the history budgets all count that one measure. This document holds the
  // cases where that text is not the JSON that was sent; layout_projects.test.sql asks Postgres
  // for octet_length of the same literal and expects the same 545.
  const HARD_CASES = String.raw`{"name":"Bytes","tiny":5e-324,"sin":1.2246467991473532e-16,"big":1e21,"neg":-2.5e-7,"list":[0,1,0,-1.5,true,false,null],"text":"\u00e9\ud83d\ude00\"\\\n","nested":{"a":{},"b":[]}}`;

  it('measures a document as the database writes it: 545 bytes for the hard cases, as Postgres says', () => {
    const doc = JSON.parse(HARD_CASES) as unknown;
    expect(layoutDocBytes(doc)).toBe(545);
    // Up to the depth a layout could ever have, and no deeper: the count is made before the
    // validator runs, on whatever was sent.
    const nested = (levels: number) => Array.from({ length: levels }).reduce<unknown>((inner) => [inner], 0);
    expect(layoutDocBytes(nested(LAYOUT_DOC_MAX_DEPTH))).toBe(2 * LAYOUT_DOC_MAX_DEPTH + 1);
    expect(() => layoutDocBytes(nested(LAYOUT_DOC_MAX_DEPTH + 1))).toThrow(LayoutDocTooDeepError);
    expect(() => layoutDocBytes(nested(50_000))).toThrow(LayoutDocTooDeepError);
    // Sent, it is 165 characters: the measure is of what is stored.
    expect(JSON.stringify(doc)).toHaveLength(165);
    expect(readFileSync('supabase/tests/database/layout_projects.test.sql', 'utf8')).toContain(`'${HARD_CASES}'::jsonb::text`);
  });

  it('counts a number at the length jsonb prints it, with no exponent', () => {
    const stored = (value: unknown) => layoutDocBytes([value]) - 2;
    expect(stored(5e-324)).toBe(326); // 0. + 323 zeros + 5
    expect(stored(-5e-324)).toBe(327);
    expect(stored(1.2246467991473532e-16)).toBe(34); // 0.00000000000000012246467991473532
    expect(stored(1e-7)).toBe(9); // 0.0000001
    expect(stored(1e21)).toBe(22);
    expect(stored(1.5e21)).toBe(22);
    expect(stored(-1.2345e25)).toBe(27);
    expect(stored(Number.MAX_VALUE)).toBe(309);
    for (const plain of [0, -0, 7, -7.25, 0.000001, 123456789012345680000, 0.1 + 0.2]) {
      expect(stored(plain), String(plain)).toBe(JSON.stringify(plain).length);
    }
  });

  it('is never under the compact JSON, and a little over it for a real layout', () => {
    const doc = staged();
    const compact = Buffer.byteLength(JSON.stringify(doc), 'utf8');
    expect(layoutDocBytes(doc)).toBeGreaterThan(compact);
    expect(layoutDocBytes(doc)).toBeLessThan(compact * 1.25);
    expect(layoutDocBytes(doc)).toBeLessThan(LAYOUT_STORAGE_LIMITS.docBytes);
    expect(layoutDocBytes({ label: 'नमस्ते 🎬', empty: {}, none: [], gone: undefined })).toBe(
      Buffer.byteLength('{"label": "नमस्ते 🎬", "empty": {}, "none": []}', 'utf8'),
    );
  });

  it('holds the heaviest scene the engine stages twice over, and leaves a document room in a request', () => {
    // Thirty dancers through a sixty-second routine: 3,595 marks, the most one scene has held.
    const result = applyLayoutOps(createLayoutDoc(), [
      { op: 'update_shot', shotId: 'sh1', durationS: 60 },
      { op: 'stage_routine', shotId: 'sh1', kind: 'dance', performers: 30, idPrefix: 'd', x: 0, z: 0, formationChange: true },
    ]);
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    const heaviest = layoutDocBytes(result.doc);
    expect(heaviest).toBeGreaterThan(1_000_000);
    expect(heaviest * 2).toBeLessThan(LAYOUT_STORAGE_LIMITS.docBytes);
    // A compact body is no larger than its document stored, so one over this holds no document under the cap.
    expect(LAYOUT_STORAGE_LIMITS.requestBytes).toBeGreaterThan(LAYOUT_STORAGE_LIMITS.docBytes);
    // Vercel refuses a function's request body above 4.5 MB before the route sees it.
    expect(LAYOUT_STORAGE_LIMITS.requestBytes).toBeLessThan(4_500_000);
  });

  it('gives an account room for many documents and for a full history of ordinary ones', () => {
    const { accountBytes, docBytes, projectsPerAccount, revisionBytesKept, revisionsKept } = LAYOUT_STORAGE_LIMITS;
    expect(accountBytes).toBe(100_000_000);
    // One layout at the cap with a full history fits, twice.
    expect(accountBytes).toBeGreaterThanOrEqual(2 * (docBytes + revisionBytesKept));
    // Fifty layouts of thirty people with five marks each (27 KB stored), every revision kept.
    expect(accountBytes).toBeGreaterThan(projectsPerAccount * (revisionsKept + 1) * 27_500);
    // The old worst case was 50 x (4 MB + 32 MB) = 1.8 GB.
    expect(accountBytes).toBeLessThan(projectsPerAccount * (docBytes + revisionBytesKept) / 10);
  });
});

describe("an export's description", () => {
  const good = {
    docVersion: 3,
    sceneId: 'sc1',
    shotId: 'sh1',
    durationS: 8,
    fps: 24,
    aspect: '16:9',
    width: 1280,
    height: 720,
    frameCount: 192,
    clipPath: 'uploads/user/clip.mp4',
    clipContentType: 'video/mp4',
    clipBytes: 250_000,
  };

  it('is read whole, with stills or without', () => {
    expect(readLayoutExportInput(good)).toEqual({
      ok: true,
      input: { ...good, firstFramePath: null, lastFramePath: null },
    });
    const withStills = { ...good, firstFramePath: 'uploads/user/first.png', lastFramePath: 'uploads/user/last.png' };
    expect(readLayoutExportInput(withStills)).toEqual({ ok: true, input: withStills });
  });

  it('keeps a duration to the millisecond the table stores', () => {
    const read = readLayoutExportInput({ ...good, durationS: 4.56789 });
    expect(read.ok && read.input.durationS).toBe(4.568);
  });

  it.each([
    ['body', null],
    ['body', [good]],
    ['docVersion', { ...good, docVersion: 0 }],
    ['docVersion', { ...good, docVersion: 1.5 }],
    ['sceneId', { ...good, sceneId: 'Scene 1' }],
    ['shotId', { ...good, shotId: '__proto__' }],
    ['durationS', { ...good, durationS: 61 }],
    ['durationS', { ...good, durationS: Number.NaN }],
    ['fps', { ...good, fps: 60 }],
    ['aspect', { ...good, aspect: '21:9' }],
    ['width', { ...good, width: 8 }],
    ['height', { ...good, height: 5000 }],
    ['frameCount', { ...good, frameCount: 0 }],
    ['frameCount', { ...good, frameCount: 1802 }],
    ['clipPath', { ...good, clipPath: '' }],
    ['clipPath', { ...good, clipPath: `uploads/${'a'.repeat(1100)}` }],
    ['clipContentType', { ...good, clipContentType: 'video/quicktime' }],
    ['clipBytes', { ...good, clipBytes: 0 }],
    ['clipBytes', { ...good, clipBytes: LAYOUT_STORAGE_LIMITS.clipBytes + 1 }],
    ['firstFramePath', { ...good, firstFramePath: 7 }],
    ['lastFramePath', { ...good, lastFramePath: 'x' }],
  ])('names %s when it is missing or not allowed', (field, value) => {
    expect(readLayoutExportInput(value)).toEqual({ ok: false, field });
  });
});
