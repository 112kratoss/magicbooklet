// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendRateLimitError, MEDIA_GENERATION_RATE_LIMIT } from '@/lib/backend-rate-limit';
import { getSoundEffectCost, getVoiceoverCost } from '@/lib/models';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import { EDIT_MADE_SOUND_LIMITS, EDIT_VOICES, editSoundCost, editSoundName, editSoundRoom, editVoiceSample } from '@/lib/video-edit-made-sounds';
import { editSoundPrices, postEditSoundForRoute, startEditSoundForRoute } from '@/lib/video-edit-sound-start-service';

// What a voice or a sound costs, and that one press makes and charges for one of them, at the price shown.

const USER = '00000000-0000-4000-9000-000000000001';
const QUEUED = '00000000-0000-4000-9000-0000000000c1';
const SARAH = 'EXAVITQu4vr4xnSDxMaL';
const VOICE = { kind: 'voice', words: '  Somebody has to go first. ', voice: 'Sarah', expectedCostCredits: 1 };
const EFFECT = { kind: 'effect', words: 'A heavy door slams in a stairwell', expectedCostCredits: 3 };

type Row = Record<string, unknown>;

/** The service role's client as a start uses it: the count, the claim, the lock, and the creations kept. */
function database() {
  const generations: Row[] = [];
  const claims = new Map<string, string>();
  const rpc = vi.fn(async (fn: string, args: Row) => {
    if (fn === 'check_backend_rate_limit') return { data: { allowed: true, limit: 30, remaining: 29, retryAfterSeconds: 0, resetAt: '2026-12-27T00:00:00.000Z' }, error: null };
    if (fn === 'claim_generation_start_request') {
      const key = String(args.p_key_hash);
      const kept = claims.get(key) ?? String(args.p_request_hash);
      claims.set(key, kept);
      return { data: kept === args.p_request_hash ? 'claimed' : 'payload_mismatch', error: null };
    }
    return { data: true, error: null };
  });
  const from = (table: string) => {
    const wanted: Array<[string, unknown]> = [];
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => {
        wanted.push([column, value]);
        return query;
      },
      maybeSingle: async () => ({
        data: table === 'profiles' ? { credits: 40 } : table === 'generations' ? generations.find((row) => wanted.every(([column, value]) => row[column] === value)) ?? null : null,
        error: null,
      }),
    };
    return query;
  };
  return { client: { rpc, from } as never, rpc, generations };
}

function setup() {
  const { client, rpc, generations } = database();
  /** A start as the hub's: it keeps the creation under the key's hash and answers with the provider's id. */
  const start = (cost: number) => vi.fn(async (given: Row) => {
    const id = `gen-${generations.length + 1}`;
    generations.push({ id, user_id: given.userId, prediction_id: `task-${id}`, status: 'processing', cost, client_request_key_hash: given.clientRequestKeyHash });
    return { predictionId: `task-${id}`, generationId: id, remainingCredits: 100 - cost, cost };
  });
  const startVoice = start(1);
  const startEffect = start(3);
  const press = (body: Row, { key = 'press-1', callerIsGuest = false } = {}) => startEditSoundForRoute({
    request: new Request('https://magicbooklet.test/api/edits/sounds', { method: 'POST', headers: { 'Idempotency-Key': key } }),
    body, userId: USER, callerIsGuest, supabase: {} as never, adminSupabase: client, startVoice: startVoice as never, startEffect: startEffect as never,
  });
  return { press, rpc, generations, startVoice, startEffect };
}

describe('what a sound costs', () => {
  it('is said once for every length of line, each at the price it is charged', () => {
    const prices = editSoundPrices();
    for (let characters = 1; characters <= EDIT_MADE_SOUND_LIMITS.voiceWords; characters += 1) {
      const words = 'a'.repeat(characters);
      const cost = editSoundCost(prices, { kind: 'voice', words });
      if (cost !== getVoiceoverCost('text-to-speech-v4', { text: words })) expect({ characters, cost }).toEqual({ characters, cost: getVoiceoverCost('text-to-speech-v4', { text: words }) });
    }
    expect(prices.voice[0]).toEqual({ characters: 89, costCredits: 1 });
    expect(prices.voice.at(-1)).toEqual({ characters: 5000, costCredits: 56 });
    expect(prices.effect).toBe(3);
    expect(prices.effect).toBe(getSoundEffectCost('suno-sounds', 5));
    // Nothing written yet, and the room around a line, change no price.
    expect(editSoundCost(prices, { kind: 'voice', words: '  ' })).toBe(1);
    expect(editSoundCost(prices, { kind: 'voice', words: ` ${'a'.repeat(89)} ` })).toBe(1);
    expect(editSoundCost(prices, { kind: 'voice', words: 'a'.repeat(5001) })).toBeNull();
    expect(editSoundCost(prices, { kind: 'effect', words: '' })).toBe(3);
  });
});

describe('a sound started', () => {
  it('sends a voice its words, who speaks and how, and an effect its description', async () => {
    const { press, startVoice, startEffect, rpc } = setup();

    await expect(press(VOICE)).resolves.toEqual({ success: true, predictionId: 'task-gen-1', generationId: 'gen-1', status: 'processing', remainingCredits: 99, cost: 1 });
    expect(startVoice).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      userId: USER, model: 'text-to-speech-v4', text: 'Somebody has to go first.', voice: SARAH, stability: 0.5, similarityBoost: 0.75, clientRequestKeyHash: expect.stringMatching(/^[0-9a-f]{64}$/u),
    }));
    await expect(press(EFFECT, { key: 'press-2' })).resolves.toMatchObject({ generationId: 'gen-2', cost: 3 });
    expect(startEffect).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ model: 'suno-sounds', prompt: 'A heavy door slams in a stairwell' }));
    // Counted with every other paid run of the account.
    expect(rpc).toHaveBeenCalledWith('check_backend_rate_limit', expect.objectContaining({ p_scope: MEDIA_GENERATION_RATE_LIMIT.scope, p_subject_key: USER, p_limit: 30 }));
  });

  it('is made once however often its press is sent, whatever price the later one shows', async () => {
    const { press, startEffect, generations } = setup();
    await press(EFFECT);
    await expect(press({ ...EFFECT, expectedCostCredits: 1 })).resolves.toMatchObject({ generationId: 'gen-1', cost: 3, remainingCredits: 40, idempotentReplay: true });
    expect(startEffect).toHaveBeenCalledTimes(1);
    expect(generations).toHaveLength(1);
    // The same key for something else is refused, and starts nothing.
    await expect(press({ ...EFFECT, words: 'Rain' })).rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });
    expect(startEffect).toHaveBeenCalledTimes(1);
  });

  it('is never charged above the price that was shown', async () => {
    const { press, startVoice, startEffect } = setup();
    await expect(press({ ...EFFECT, expectedCostCredits: 2 })).rejects.toMatchObject({ status: 409, failureCode: 'cost_changed' });
    await expect(press({ ...VOICE, words: 'a'.repeat(400) }, { key: 'press-1b' })).rejects.toMatchObject({ failureCode: 'cost_changed' });
    expect(startVoice).not.toHaveBeenCalled();
    expect(startEffect).not.toHaveBeenCalled();
    // Shown more than it costs: charged what it costs.
    await expect(press({ ...EFFECT, expectedCostCredits: 9 }, { key: 'press-2' })).resolves.toMatchObject({ cost: 3 });
  });

  it('is refused in one sentence beside its field, before anything is counted', async () => {
    const { press, rpc, startVoice, startEffect } = setup();
    for (const [body, field] of [
      [{ ...VOICE, kind: 'music' }, 'kind'],
      [{ ...VOICE, words: '   ' }, 'words'],
      [{ ...VOICE, words: 7 }, 'words'],
      [{ ...VOICE, words: 'a'.repeat(5001) }, 'words'],
      [{ ...EFFECT, words: 'a'.repeat(501) }, 'words'],
      [{ ...VOICE, voice: SARAH }, 'voice'],
      [{ ...VOICE, voice: 'toString' }, 'voice'],
      [{ ...VOICE, expectedCostCredits: undefined }, 'expectedCostCredits'],
      [{ ...EFFECT, expectedCostCredits: 0 }, 'expectedCostCredits'],
      [{ ...EFFECT, expectedCostCredits: '3' }, 'expectedCostCredits'],
    ] as Array<[Row, string]>) {
      await expect(press(body), `${field}: ${JSON.stringify(body).slice(0, 80)}`).rejects.toMatchObject({ status: 422, fieldErrors: { [field]: expect.stringMatching(/^[A-Z].+\.$/u) } });
    }
    await expect(press(VOICE, { callerIsGuest: true })).rejects.toMatchObject({ status: 403 });
    expect(rpc).not.toHaveBeenCalled();
    expect(startVoice).not.toHaveBeenCalled();
    expect(startEffect).not.toHaveBeenCalled();
  });

  it('says it is waiting when it is queued behind others', async () => {
    const { press, startEffect } = setup();
    startEffect.mockResolvedValueOnce({ predictionId: QUEUED, generationId: QUEUED, remainingCredits: 97, cost: 3 });
    await expect(press(EFFECT)).resolves.toMatchObject({ status: 'waiting', queued: true, generationId: QUEUED });
  });

  it('asks nothing while the account has made too many', async () => {
    const { press, rpc, startEffect } = setup();
    rpc.mockResolvedValueOnce({ data: { allowed: false, limit: 30, remaining: 0, retryAfterSeconds: 60, resetAt: '2026-12-27T00:00:00.000Z' }, error: null } as never);
    await expect(press(EFFECT)).rejects.toBeInstanceOf(BackendRateLimitError);
    expect(startEffect).not.toHaveBeenCalled();
  });

  it('still answers a press that was sent before the account had made too many: it is paid for already', async () => {
    const { press, rpc, startEffect } = setup();
    await press(EFFECT);
    const tooMany = { data: { allowed: false, limit: 30, remaining: 0, retryAfterSeconds: 60, resetAt: '2026-12-27T00:00:00.000Z' }, error: null } as never;
    rpc.mockResolvedValueOnce(tooMany);
    await expect(press(EFFECT)).resolves.toMatchObject({ generationId: 'gen-1', idempotentReplay: true });
    // Another press is a new sound, and is turned away.
    rpc.mockResolvedValueOnce(tooMany);
    await expect(press(EFFECT, { key: 'press-2' })).rejects.toBeInstanceOf(BackendRateLimitError);
    expect(startEffect).toHaveBeenCalledTimes(1);
  });
});

describe('the route', () => {
  const input = {
    request: new Request('https://magicbooklet.test/api/edits/sounds', { method: 'POST' }),
    createUserSupabase: () => ({ auth: { getUser: async () => ({ data: { user: null }, error: null }) } }),
    createAdminSupabase: () => ({}),
    readRequestBody: async () => EFFECT,
  };
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('starts nothing for a visitor, or while the provider’s key is missing', async () => {
    await expect(postEditSoundForRoute({ ...input, kieApiKey: 'kie' } as never)).resolves.toMatchObject({ ok: false, status: 401 });
    const signedIn = { ...input, createUserSupabase: () => ({ auth: { getUser: async () => ({ data: { user: { id: USER } }, error: null }) } }) };
    await expect(postEditSoundForRoute({ ...signedIn, kieApiKey: undefined } as never)).resolves.toMatchObject({ ok: false, status: 503 });
  });
});

describe('the voices offered', () => {
  it('are the ones on the provider’s page, each with words of its own and a sample', () => {
    const page = readFileSync('docs/model-api-references/elevenlabs/text-to-speech-v4.md', 'utf8');
    expect(page).toContain('https://static.aiquickdraw.com/elevenlabs/voice/<voice_id>.mp3');
    expect(EDIT_VOICES).toHaveLength(20);
    expect(new Set(EDIT_VOICES.map(({ id }) => id)).size).toBe(20);
    for (const voice of EDIT_VOICES) {
      expect(voice.id, voice.name).toMatch(/^[A-Za-z0-9]{20}$/u);
      expect(editVoiceSample(voice)).toBe(`https://static.aiquickdraw.com/elevenlabs/voice/${voice.id}.mp3`);
      expect(VIDEO_EDIT_WORDS.make.voices[voice.name], voice.name).toMatch(/^[A-Z][a-z, ]+$/u);
    }
    expect(Object.keys(VIDEO_EDIT_WORDS.make.voices).sort()).toEqual(EDIT_VOICES.map(({ name }) => name).sort());
    // Every model the editor asks for has its evidence written down.
    for (const file of ['elevenlabs/text-to-speech-v4.md', 'suno-sounds.md']) expect(existsSync(`docs/model-api-references/${file}`), file).toBe(true);
  });

  it('stand on the row for about as long as they will speak', () => {
    expect(editSoundRoom({ kind: 'voice', words: 'a'.repeat(150) })).toBe(10);
    expect(editSoundRoom({ kind: 'voice', words: 'Go.' })).toBe(1);
    expect(editSoundRoom({ kind: 'effect', words: 'Rain' })).toBe(4);
    // One letter is a whole syllable there, or two.
    for (const letter of ['か', 'カ', '漢', '한']) expect(editSoundRoom({ kind: 'voice', words: letter.repeat(30) }), letter).toBe(6);
    // How a line is said takes no time, and is no part of what it is called.
    expect(editSoundRoom({ kind: 'voice', words: `[whispers] ${'a'.repeat(30)}` })).toBe(2);
    expect(editSoundName({ words: ' [whispers]  Somebody has\nto go. [sighs]' })).toBe('Somebody has to go.');
    expect(editSoundName({ words: '[laughs]' })).toBe('[laughs]');
  });
});
