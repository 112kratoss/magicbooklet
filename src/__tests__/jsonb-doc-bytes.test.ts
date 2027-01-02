// @vitest-environment node
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { JSONB_DOC_MAX_DEPTH, JsonbDocTooDeepError, jsonbDocBytes } from '@/lib/jsonb-doc-bytes';

describe('how the server counts a stored document', () => {
  // The database records a document's size as the bytes of its jsonb text, and the server's cap
  // and the table's check count that one measure. This document holds the
  // cases where that text is not the JSON that was sent; video_edits.test.sql asks Postgres
  // for octet_length of the same literal and expects the same 545.
  const HARD_CASES = String.raw`{"name":"Bytes","tiny":5e-324,"sin":1.2246467991473532e-16,"big":1e21,"neg":-2.5e-7,"list":[0,1,0,-1.5,true,false,null],"text":"\u00e9\ud83d\ude00\"\\\n","nested":{"a":{},"b":[]}}`;

  it('measures a document as the database writes it: 545 bytes for the hard cases, as Postgres says', () => {
    const doc = JSON.parse(HARD_CASES) as unknown;
    expect(jsonbDocBytes(doc)).toBe(545);
    // Up to the depth a document may have, and no deeper: the count is made before the
    // validator runs, on whatever was sent.
    const nested = (levels: number) => Array.from({ length: levels }).reduce<unknown>((inner) => [inner], 0);
    expect(jsonbDocBytes(nested(JSONB_DOC_MAX_DEPTH))).toBe(2 * JSONB_DOC_MAX_DEPTH + 1);
    expect(() => jsonbDocBytes(nested(JSONB_DOC_MAX_DEPTH + 1))).toThrow(JsonbDocTooDeepError);
    expect(() => jsonbDocBytes(nested(50_000))).toThrow(JsonbDocTooDeepError);
    // Sent, it is 165 characters: the measure is of what is stored.
    expect(JSON.stringify(doc)).toHaveLength(165);
    expect(readFileSync('supabase/tests/database/video_edits.test.sql', 'utf8')).toContain(`'${HARD_CASES}'::jsonb::text`);
  });

  it('counts a number at the length jsonb prints it, with no exponent', () => {
    const stored = (value: unknown) => jsonbDocBytes([value]) - 2;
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

  it('counts a text in UTF-8 bytes as an encoder does, with no encoder', () => {
    for (const text of ['', 'plain', 'café', 'नमस्ते', '日本語', '🎬 take 2', 'a\u{1F600}b', '\ud83d']) {
      expect(jsonbDocBytes(text), JSON.stringify(text)).toBe(new TextEncoder().encode(JSON.stringify(text)).length);
    }
    expect(jsonbDocBytes({ label: 'नमस्ते 🎬', empty: {}, none: [], gone: undefined })).toBe(
      Buffer.byteLength('{"label": "नमस्ते 🎬", "empty": {}, "none": []}', 'utf8'),
    );
  });
});
