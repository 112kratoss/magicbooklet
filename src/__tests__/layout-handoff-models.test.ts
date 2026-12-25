// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GenerationModelDescriptor } from '@/lib/generation-model-catalog';
import { createLayoutDoc } from '@/lib/layout-doc';
import { layoutClipModelsFromCatalog } from '@/lib/layout-deliver-catalog';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { layoutClipProblems, planLayoutExport } from '@/lib/layout-export-plan';
import { buildLayoutHandoff, type LayoutHandoff } from '@/lib/layout-handoff';
import { layoutHandoffModel } from '@/lib/layout-handoff-model';
import { applyLayoutOps } from '@/lib/layout-ops';
import type { AspectId } from '@/vendor/blockout/engine/types';

// What the handoff says fits a model, started on that model: the catalog's quote, the adapter and the
// video start are the real ones, and only the provider is stubbed. A layout's agent does the same
// with the answer: these settings, these inputs, this prompt. And what Deliver's clip panel offers of a
// clip, started the same way.

const picture = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
const NAMES = ['JUNE', 'MARCO', 'LIN', 'ANA', 'BEN', 'CARA', 'DAN', 'EVE', 'FINN', 'GUS', 'HAL'];
/** People in a row, the first of them with a picture each, in a shot of this length and shape. */
function shot({ seconds, aspect = '16:9', pictures = 0, words = '', cues = [], after = [] }: { seconds: number; aspect?: string; pictures?: number; words?: string; cues?: unknown[]; after?: unknown[] }): LayoutDoc {
  const people = NAMES.slice(0, Math.max(1, pictures)).flatMap((label, index) => [
    { op: 'add_entity', sceneId: 'sc1', entityId: `p${index}`, assetId: index % 2 ? 'person.man' : 'person.woman', x: index - 5, z: 0, label },
    ...(index < pictures ? [{ op: 'set_look', entityId: `p${index}`, generationId: picture(index + 1), ...(words ? { words } : {}) }] : []),
  ]);
  const staged = applyLayoutOps(createLayoutDoc(), [
    { op: 'update_shot', shotId: 'sh1', durationS: seconds, aspect },
    { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.5, z: 12, panDeg: 0, tiltDeg: 0, focalLengthMm: 20 } },
    ...people,
    ...(cues.length > 0 ? [{ op: 'set_cues', shotId: 'sh1', cues }] : []),
    ...after,
  ]);
  if (!staged.ok) throw new Error(JSON.stringify(staged.errors));
  return staged.doc;
}

/** What is told and stops no run: the model hears of the layout in words, of a look in words, and makes no sound. */
const ONLY_SAID = /reaches it only (?:as these words|in words)|makes no sound: what is heard|has no setting for the shape|does not offer the shot's shape|so the times here would not hold|reference pictures at most: none is sent/u;
const stops = (handoff: LayoutHandoff) => handoff.does_not_fit.filter((line) => !ONLY_SAID.test(line));

describe('what the studio says fits, started', () => {
  let models: GenerationModelDescriptor[];
  let revision: string;
  let start: (handoff: Pick<LayoutHandoff, 'model_id' | 'prompt' | 'settings' | 'inputs'>, seconds: number) => Promise<{ refused: string | null; prompt: string | null }>;

  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv('KIE_AI_API_KEY', 'test-key');
    vi.stubEnv('KIE_PROVIDER_WEBHOOK_SECRET', 'test-webhook-secret');
    vi.stubEnv('KIE_WEBHOOK_HMAC_KEY', 'hmac-key');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://magicbooklet.com');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
    vi.stubEnv('GENERATION_MODEL_CATALOG_SOURCE', 'code');
    // The start says once a run that it has no provider queue to ask: there is no database here.
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { startUnifiedGenerationForRoute } = await import('@/lib/unified-generation-start-service');
    const { startVideoGeneration } = await import('@/lib/generation-services');
    const { loadPublishedGenerationModelCatalog } = await import('@/lib/generation-model-catalog-store');
    const { catalog } = await loadPublishedGenerationModelCatalog({ platform: 'web', schemaVersion: 2 });
    models = catalog.models.filter((model) => model.kind === 'video');
    revision = catalog.revision;
    let sent: string | null = null;
    vi.stubGlobal('fetch', vi.fn(async (_address: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      sent = body.input?.prompt ?? body.prompt ?? null;
      return { ok: true, json: async () => ({ code: 200, data: { taskId: 'provider-task-1' } }) } as Response;
    }));
    let runs = 0;
    start = async (handoff, seconds) => {
      sent = null;
      const nothing = { select: () => nothing, eq: () => nothing, maybeSingle: async () => ({ data: null, error: null }) };
      try {
        await startUnifiedGenerationForRoute(
          {
            request: new Request('http://localhost/api/generations', { method: 'POST', headers: { 'Idempotency-Key': `layout-handoff-${++runs}` } }),
            body: {
              kind: 'video',
              modelId: handoff.model_id,
              catalogRevision: revision,
              prompt: handoff.prompt,
              settings: handoff.settings,
              inputs: handoff.inputs.map((input) => ({
                slot: input.slot,
                kind: input.kind,
                url: `https://signed.example.com/uploads/user-1/${input.kind === 'video' ? 'clip.mp4' : `${input.generation_id}.png`}`,
                ...(input.kind === 'video' ? { storagePath: 'uploads/user-1/clip.mp4', durationSeconds: seconds } : { handle: input.handle, label: input.label }),
              })),
            },
            userId: 'user-1',
            callerIsGuest: false,
            supabase: {} as never,
            adminSupabase: {
              rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
                if (name === 'claim_generation_start_request') return { data: 'claimed', error: null };
                if (name === 'start_generation') return { data: { status: 'started', generation_id: 'generation-1', remaining_credits: 100, cost: args.p_cost }, error: null };
                if (name === 'attach_generation_provider_task') return { data: { status: 'attached', generation_id: 'generation-1' }, error: null };
                return { data: true, error: null };
              }),
              from: vi.fn(() => nothing),
            } as never,
          },
          {
            resolveSource: vi.fn(async () => null) as never,
            enforceRateLimit: vi.fn(async () => undefined) as never,
            resolveInputSource: vi.fn(async (...call: [unknown, string]) => call[1]) as never,
            probeInputDuration: vi.fn(async () => seconds),
            startVideo: (params) => startVideoGeneration({ ...params, persistInputMedia: false }),
          },
        );
        return { refused: null, prompt: sent };
      } catch (error) {
        const { message, fieldErrors } = error as Error & { fieldErrors?: Record<string, string> };
        return { refused: `${message} ${JSON.stringify(fieldErrors ?? {})}`, prompt: sent };
      }
    };
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('is taken by every video model, in every length, shape and number of pictures, and what is not is said', async () => {
    expect(models.length).toBeGreaterThan(25);
    const shots = [
      // 1.96, 15.04 and 30.04 s are a frame past what some models take of a clip.
      ...[1, 1.96, 3, 5, 8, 10, 12, 15, 15.04, 20, 30, 30.04, 45, 60].flatMap((seconds) => [0, 7].map((pictures) => ({ seconds, pictures }))),
      ...['9:16', '1:1', '4:3', '2.39:1'].map((aspect) => ({ seconds: 8, aspect, pictures: 1 })),
      { seconds: 8, pictures: 11 },
      { seconds: 8, pictures: 2, cues: [{ cueId: 'a', kind: 'line', atS: 1, by: 'p0', text: 'Taxi!' }] },
    ].map((one) => ({ one, doc: shot(one) }));
    const unsaid: string[] = [];
    const taken = new Set<string>();
    for (const descriptor of models) {
      const model = layoutHandoffModel(descriptor)!;
      for (const { one, doc } of shots) {
        const handoff = buildLayoutHandoff(doc, 'sh1', model);
        const { refused } = await start(handoff, one.seconds);
        if (refused === null) taken.add(model.id);
        else if (stops(handoff).length === 0) unsaid.push(`${model.id} ${JSON.stringify(one)}: ${refused}`);
      }
    }
    expect(unsaid).toEqual([]);
    // Every model was started, but for the one that always needs a picture a layout does not hold.
    expect(models.map(({ id }) => id).filter((id) => !taken.has(id))).toEqual(['hailuo-2.3']);
  }, 120_000);

  it("takes a clip of each length and shape Deliver's clip panel offers, on every video model, and of no other", async () => {
    const wrong: string[] = [];
    const offered = new Set<string>();
    for (const descriptor of models) {
      const [model] = layoutClipModelsFromCatalog([descriptor]);
      // No clip of a layout can be made for it here: it has no plain slot for one.
      if (!model) continue;
      offered.add(model.id);
      const { lengths } = layoutHandoffModel(descriptor)!;
      const compare = async (seconds: number, aspect: AspectId) => {
        const shot = { duration: seconds, fps: 24, aspect };
        const fits = layoutClipProblems(shot, model).length === 0;
        const { refused } = await start(
          {
            model_id: model.id,
            prompt: 'Follow the layout.',
            settings: { duration: lengths.find((length) => length.seconds === Math.round(seconds))?.value ?? Math.round(seconds), aspectRatio: aspect },
            inputs: [{ slot: 'videoReferences', kind: 'video', from: 'request_layout_export', shot_id: 'sh1' }],
          },
          planLayoutExport(shot).durationS,
        );
        if (fits !== (refused === null)) wrong.push(`${model.id}, ${seconds.toFixed(2)} s, ${aspect}: ${fits ? `offered, and refused: ${refused}` : 'not offered, and it starts'}`);
      };
      // One past the longest run the model has at all: a shot may be longer than any of them.
      const longest = Math.max(...lengths.map((length) => length.seconds));
      for (let seconds = 1; seconds <= longest + 1; seconds++) await compare(seconds, '16:9');
      // And a frame to either side of the shortest and the longest clip it takes: the run measures the clip.
      for (const edge of [model.minClipSeconds, model.maxClipSeconds]) {
        for (const frame of edge === null ? [] : [-1, 1]) await compare(edge! + frame / 24, '16:9');
      }
      for (const aspect of ['9:16', '1:1', '4:3', '2.39:1'] as const) await compare(8, aspect);
    }
    expect(wrong).toEqual([]);
    expect(offered.size).toBeGreaterThan(12);
    expect(offered).toContain('wan-2.7');
  }, 60_000);

  it("writes no \"@\" but the names of the pictures, whatever the creator's words hold, and measures the prompt that is sent", async () => {
    const doc = shot({
      seconds: 8,
      pictures: 2,
      words: 'a coat from a@b.com, @noon light',
      cues: [{ cueId: 'a', kind: 'line', atS: 1, by: 'p0', text: '@@foo, @JUNE, wait @ noon', delivery: '@whisper' }],
      after: [
        { op: 'update_shot', shotId: 'sh1', notes: 'Ping @@foo now, @JUNE waves @ noon' },
        // A label that reads like the name the other one's picture is given.
        { op: 'set_label', entityId: 'p1', label: '@june', color: '#e5484d' },
        { op: 'set_label', entityId: 'p0', label: ' JUNE ', color: '#3b82f6' },
        { op: 'set_marks', shotId: 'sh1', entityId: 'p1', marks: [{ time: 0, x: -4, z: 0, gait: 'walk' }, { time: 5, x: 2, z: 0, gait: 'walk' }] },
      ],
    });
    let started = 0;
    for (const descriptor of models) {
      const model = layoutHandoffModel(descriptor)!;
      const handoff = buildLayoutHandoff(doc, 'sh1', model);
      const pictures = handoff.inputs.flatMap((input) => (input.kind === 'image' ? [{ generationId: input.generation_id, handle: input.handle, label: input.label }] : []));
      expect(pictures.map(({ handle }) => handle), model.id).toEqual(model.pictures ? ['@june', '@june_2'] : []);
      const names = handoff.prompt.match(/@\S*/gu) ?? [];
      expect(names.filter((name) => name !== '@june' && name !== '@june_2'), model.id).toEqual([]);
      // Her name is on her picture alone: his moves are told by his own, with no "@".
      expect(handoff.parts.action, model.id).toMatch(/^[\d.]+ to [\d.]+ s, june walks /u);
      expect(handoff.parts.goal, model.id).toContain('Ping foo now, JUNE waves at noon.');
      if (stops(handoff).length > 0) continue;
      const { refused, prompt } = await start(handoff, 8);
      expect(refused, model.id).toBeNull();
      expect(prompt, model.id).toBe(model.asSent(handoff.prompt, pictures));
      started++;
    }
    expect(started).toBeGreaterThan(25);
  }, 60_000);

  it('counts a prompt as the start does, to the character, with the lines the start adds for the pictures', async () => {
    // A row of lines with this many characters in them all together: each one more makes the prompt one longer.
    const talk = (pictures: number, characters: number) =>
      shot({
        seconds: 8,
        pictures,
        words: 'x'.repeat(200),
        cues: Array.from({ length: 24 }, (_, index) => ({ cueId: `c${index}`, kind: 'line', atS: index * 0.3, by: 'p0', text: 'x'.repeat(Math.max(1, Math.min(200, characters - index * 200))) })),
      });
    const measured: string[] = [];
    for (const descriptor of models) {
      const model = layoutHandoffModel(descriptor)!;
      const written = (characters: number) => buildLayoutHandoff(talk(Math.min(3, model.pictures?.max ?? 0), characters), 'sh1', model);
      const tooLong = (handoff: LayoutHandoff) => handoff.does_not_fit.find((line) => line.startsWith('The prompt is '));
      let [fits, over] = [0, 4800];
      if (!tooLong(written(over)) || tooLong(written(fits))) continue;
      while (over - fits > 1) {
        const middle = Math.floor((fits + over) / 2);
        if (tooLong(written(middle))) over = middle;
        else fits = middle;
      }
      if (stops(written(fits)).length > 0) continue;
      expect((await start(written(fits), 8)).refused, `${model.id} at its limit`).toBeNull();
      expect((await start(written(over), 8)).refused, `${model.id} one past its limit`).toMatch(/prompts support up to [\d,]+ characters/u);
      measured.push(model.id);
      if (model.id === 'kling-o3') expect(tooLong(written(over))).toMatch(/ of them the lines a run adds to say which picture is whose, and Kling O3 takes 3072: shorten it by 1\.$/u);
    }
    // Kling O3 is one the start adds the pictures' lines for. The models not measured take more than a layout can say.
    expect(measured).toContain('kling-o3');
    expect(measured.length).toBeGreaterThan(8);
  }, 60_000);
});
