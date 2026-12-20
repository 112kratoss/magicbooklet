// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { applyLayoutOps } from '@/lib/layout-ops';
import {
  LAYOUT_STORAGE_LIMITS,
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

  it('measures the document as compact JSON', () => {
    const doc = staged();
    expect(layoutDocBytes(doc)).toBe(Buffer.byteLength(JSON.stringify(doc), 'utf8'));
    expect(layoutDocBytes(doc)).toBeLessThan(LAYOUT_STORAGE_LIMITS.docBytes);
  });

  it('leaves a document room in a request', () => {
    expect(LAYOUT_STORAGE_LIMITS.requestBytes).toBeGreaterThan(LAYOUT_STORAGE_LIMITS.docBytes);
    // Vercel refuses a function's request body above 4.5 MB before the route sees it.
    expect(LAYOUT_STORAGE_LIMITS.requestBytes).toBeLessThan(4_500_000);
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
