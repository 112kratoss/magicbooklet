import { describe, expect, it } from 'vitest';

import {
  IMAGE_MODELS,
  MOTION_MODELS,
  SOUND_EFFECT_MODELS,
  VIDEO_MODELS,
  VOICEOVER_MODELS,
} from '@/lib/models';
import {
  ENHANCER_PLAYBOOKS,
  MODEL_ALIASES,
  getEnhancerPlaybookById,
} from '@/lib/prompt-enhancer-playbooks';
import {
  applyPromptEnhancementSafeguardsWithMetadata,
  buildEnhancerSystemPrompt,
  buildPromptEnhancementArtifacts,
  resolvePromptEnhancementAgent,
} from '@/lib/prompt-enhancer';
import { inspectPromptQuality } from '@/lib/prompt-quality';
import {
  WAN_VIDEO_DEFAULT_NEGATIVE_PROMPT,
  promptLocksExactText,
} from '@/lib/generation-services';

const imageIds = Object.keys(IMAGE_MODELS);
const videoIds = Object.keys(VIDEO_MODELS);
const motionIds = Object.keys(MOTION_MODELS);
const audioIds = [...Object.keys(VOICEOVER_MODELS), ...Object.keys(SOUND_EFFECT_MODELS)];

/**
 * The 2026-08-24 research pass found 13+ live models riding cross-provider
 * playbook aliases (Hailuo on Kling's grammar, Seedance 2.5 on Seedance 2's
 * no-timestamp rule, and so on) and 91% of enhancement traffic running under
 * the generic fallback agent. This suite pins the fixes.
 */
describe('prompt enhancer playbook contract', () => {
  it.each([...imageIds, ...videoIds, ...motionIds, ...audioIds])(
    '%s resolves to a model-specific agent, not the generic fallback',
    (id) => {
      expect(resolvePromptEnhancementAgent(id).id).not.toBe('generic-media-enhancer');
    },
  );

  it.each([...imageIds, ...videoIds, ...motionIds, ...audioIds])(
    '%s has a playbook with a word budget',
    (id) => {
      const playbook = getEnhancerPlaybookById(id);
      expect(playbook).not.toBeNull();
      expect(playbook!.budget.targetWords[0]).toBeGreaterThan(0);
      expect(playbook!.budget.targetWords[1]).toBeGreaterThanOrEqual(playbook!.budget.targetWords[0]);
    },
  );

  it('keeps aliases pointing at same-grammar targets only', () => {
    // Grammar twins verified against Kie endpoint schemas — anything else must
    // earn its own playbook instead of borrowing a neighbor's.
    expect(MODEL_ALIASES).toEqual({
      'kling-3.0-video': 'kling-3.0/video',
      'qwen3-pro': 'qwen3',
      'wan-2.7-image-pro': 'wan-2.7-image',
      'imagen-4-fast': 'imagen-4',
      'imagen-4-ultra': 'imagen-4',
      'seedance-2-mini': 'seedance-2-fast',
      // docs.kie.ai/market/gpt/gpt-image-2-5-*.md, read 2026-09-11: the same prompt /
      // aspect_ratio / resolution / input_urls body as GPT Image 2 (plus an unsent
      // `background`), from the same OpenAI model family.
      'gpt-image-2.5-flare': 'gpt-image-2',
      'gpt-image-2.5-sunburst': 'gpt-image-2',
      // docs.kie.ai/market/qwen2-1/*.md, read 2026-10-08: the Qwen-Image family's rules;
      // `aspect_ratio` where Qwen 3 says `image_size`, plus unsent background/seed/mask.
      'qwen-image-2.1': 'qwen3',
      // docs.kie.ai/market/google/gemini-omni-flash-1-1.md, read 2026-10-08: Gemini Omni
      // Video's body plus first_frame_url/last_frame_url and a 360p tier.
      'gemini-omni-1.1-flash': 'gemini-omni-video',
      // docs.kie.ai/market/wan/3-0-video-prime.md, read 2026-10-08: the identical body.
      'wan-3.0-prime': 'wan-3.0',
      // docs.kie.ai/market/grok-imagine/1-5-preview.md, re-read 2026-10-29: Grok Imagine's
      // body without `mode`, plus first_frame_url/last_frame_url (as Gemini Omni 1.1 Flash's
      // adds a frame pair); audio is still generated with every clip.
      'grok-imagine-video-1.5': 'grok-imagine-video',
      // docs.kie.ai/market/google/nanobanana-2-1.md, read 2026-11-05: a line-by-line diff
      // against Nano Banana 2's page differs only in the title, the model enum and examples.
      'nano-banana-2.1': 'nano-banana-2',
      // docs.kie.ai/market/pixverse/v6-max-{text,image}-to-video.md, read 2026-11-05: V6's
      // text and image bodies without generate_multi_clip_switch, prompt 1–5,000.
      'pixverse-v6-max': 'pixverse-v6',
      // docs.kie.ai/market/gpt/gpt-image-2-6-economy-*.md, read 2026-11-14: GPT Image 2's
      // prompt / aspect_ratio / input_urls body without `resolution`, the same model family.
      'gpt-image-2.6': 'gpt-image-2',
      // docs.kie.ai/market/kling/v4-flash-*.md, read 2026-11-14: Kling 4.0's bodies with 720p
      // only, 3–20 s and no last frame, keyframes or voices; the same @image_N grammar.
      'kling-4.0-flash': 'kling-4.0',
      // docs.kie.ai/market/google/gemini-omni-flash-1-2.md, read 2026-11-14: 1.1's body with an
      // integer duration and six image_urls.
      'gemini-omni-1.2-flash': 'gemini-omni-video',
      // docs.kie.ai/market/happywan/video-prime.md, read 2026-12-12: HappyWan's body unchanged.
      'happywan-prime': 'happywan',
      // docs.kie.ai/market/ltx/2-5-pro-*.md, read 2026-12-12: Fast's bodies with 720p/1080p and
      // 6–10 s, the same prompt grammar and always-on audio.
      'ltx-2.5-pro': 'ltx-2.5-fast',
      // docs.kie.ai/market/bytedance/seedance-2-6.md and seedance-2-5-flash.md, read 2026-12-21:
      // Seedance 2.5's body field for field (2.6 without 480p and draft; Flash at 480p/720p with
      // 10 pictures, 5 clips and 5 tracks), the same ByteDance prompt guide.
      'seedance-2-6': 'seedance-2-5',
      'seedance-2-5-flash': 'seedance-2-5',
      // docs.kie.ai/market/bytedance/seedance-2-6-flash.md, read 2026-12-24: Seedance 2.6's body
      // field for field, at 720p and 1080p with 10 pictures, 5 clips and 5 tracks.
      'seedance-2-6-flash': 'seedance-2-5',
      // docs.kie.ai/market/elevenlabs/text-to-speech-v4.md, read 2026-12-27: v3's inline audio tags
      // in `text`, for one speaker or a dialogue.
      'text-to-speech-v4': 'text-to-dialogue-v3',
      // docs.kie.ai/suno-api/generate-sounds.md, read 2026-12-27: `prompt`, "Description of the
      // sound (max 500 characters)", as Sound Effect V2's `text` was.
      'suno-sounds': 'sound-effect-v2',
    });
  });

  it('gives Wan 3.0 and PixVerse V6 playbooks of their own', () => {
    // Wan 3.0's body drops Wan 2.7's prompt_extend and negative_prompt and addresses
    // references positionally; PixVerse is a new family with @name references.
    expect(getEnhancerPlaybookById('wan-3.0')?.modelId).toBe('wan-3.0');
    expect(getEnhancerPlaybookById('wan-3.0')?.audioBehavior).toBe('optional');
    expect(getEnhancerPlaybookById('pixverse-v6')?.modelId).toBe('pixverse-v6');
    expect(buildEnhancerSystemPrompt('video', 'wan-3.0', { duration: 12 }, 'a chef plates a dish')).toContain('Image1');
    expect(buildEnhancerSystemPrompt('video', 'pixverse-v6', { duration: 5 }, '@hero waves')).toContain('@name');
  });

  it('gives the formerly mis-aliased models their own grammars', () => {
    // Each of these previously borrowed a cross-provider playbook.
    expect(getEnhancerPlaybookById('hailuo-2.3')?.compilerProfile).toBe('bracket-camera');
    expect(getEnhancerPlaybookById('minimax-h3')?.compilerProfile).toBe('h3-fields');
    expect(getEnhancerPlaybookById('seedance-2-5')?.compilerProfile).toBe('shot-script');
    expect(getEnhancerPlaybookById('kling-4.0')?.compilerProfile).toBe('shot-script');
    expect(getEnhancerPlaybookById('magi-2')?.compilerProfile).toBe('shot-script');
    expect(getEnhancerPlaybookById('kling-4.5-preview')?.compilerProfile).toBe('sectioned-brief');
    expect(getEnhancerPlaybookById('happyhorse-1.1')?.compilerProfile).toBe('single-clip');
    expect(getEnhancerPlaybookById('kling-3.0-turbo')?.compilerProfile).toBe('single-clip');
    expect(getEnhancerPlaybookById('gemini-omni-video')?.compilerProfile).toBe('single-clip');
    expect(getEnhancerPlaybookById('grok-imagine-image-2')?.compilerProfile).toBe('design-brief');
    expect(getEnhancerPlaybookById('imagen-4')?.compilerProfile).toBe('caption-tail');
    expect(getEnhancerPlaybookById('gpt-image-2')?.compilerProfile).toBe('labeled-sections');
  });

  it('teaches each model family its own camera and structure dialect', () => {
    const hailuo = buildEnhancerSystemPrompt('video', 'hailuo-2.3', { duration: 6 }, 'she turns her head');
    expect(hailuo).toContain('[Push in]');
    expect(hailuo).toContain('motion delta');

    const h3 = buildEnhancerSystemPrompt('video', 'minimax-h3', { duration: 10 }, 'product demo');
    // MiniMax's own three fields; the app writes their labels, the shot marks and the cut times.
    expect(h3).toContain('the three fields its own prompt guide defines');
    expect(h3).toContain('the shot marks and the cut times');
    expect(h3).toContain('audioCue is the soundscape');

    const seedance25 = buildEnhancerSystemPrompt('video', 'seedance-2-5', { duration: 30 }, 'story ad');
    // ByteDance's shot list, "Shot 1 (0-3s):", which the app writes (guide updated 2026-12-15).
    expect(seedance25).toContain('The app writes the shot list');

    const kling4 = buildEnhancerSystemPrompt('video', 'kling-4.0', { duration: 15 }, 'story ad');
    // Kling's own layout: the overall setting, then a sequence of events in segments of seconds.
    expect(kling4).toContain('the sequence of events as one beat per segment');

    const seedance2 = buildEnhancerSystemPrompt('video', 'seedance-2', { duration: 10 }, 'story ad');
    // Not "never": ByteDance's guide calls exact timing unreliable on this generation, no more.
    expect(seedance2).toContain('Do not rely on time stamps');

    const happyhorse = buildEnhancerSystemPrompt('video', 'happyhorse-1.1', { duration: 8 }, 'woman talks');
    expect(happyhorse).toContain('the language named');
  });

  it('marks always-on audio models so the soundscape is always scripted', () => {
    for (const id of ['grok-imagine-video', 'wan-2.7', 'minimax-h3', 'happyhorse-1.1', 'veo-3.1']) {
      expect(getEnhancerPlaybookById(id)?.audioBehavior, id).toBe('always');
      expect(buildEnhancerSystemPrompt('video', id, { duration: 8 }, 'a demo')).toContain(
        'generates audio unconditionally'
      );
    }
    // Kie's Turbo endpoints "always include an audio track" (read 2026-12-14); it was held silent
    // until then, and Enhance took a creator's spoken line out (prompt-enhancer-audio-switch.test.ts).
    expect(getEnhancerPlaybookById('kling-3.0-turbo')?.audioBehavior).toBe('always');
    expect(getEnhancerPlaybookById('hailuo-2.3')?.audioBehavior).toBe('none');
  });

  it('keeps motion-control prompts away from choreography', () => {
    for (const id of motionIds) {
      const guidance = buildEnhancerSystemPrompt('motion', id, { hasReferenceVideo: true }, 'make her dance');
      expect(guidance.toLowerCase(), id).toContain('never describe the motion');
    }

    const inspection = inspectPromptQuality({
      medium: 'motion',
      selectedModel: 'kling-3.0',
      prompt: 'She dances wildly and does a backflip on the beach',
      context: {},
    });
    expect(inspection.warnings.map((warning) => warning.code)).toContain('motion_choreography_in_prompt');
  });

  it('covers the audio models with script-focused playbooks', () => {
    const tts = buildEnhancerSystemPrompt('audio', 'text-to-speech-turbo-2-5', undefined, 'Our serum is $4.99');
    expect(tts).toContain('script normalization');
    expect(tts).toContain('Never inject emotional stage directions');

    const dialogue = buildEnhancerSystemPrompt('audio', 'text-to-dialogue-v3', undefined, 'two people argue');
    expect(dialogue).toContain('[whispers]');
    expect(dialogue).toContain('Do not use SSML');

    const sfx = buildEnhancerSystemPrompt('audio', 'sound-effect-v2', undefined, 'a door closing');
    expect(sfx).toContain('foley');
  });

  it('blocks Kling 3.0 multi-shot above the 5-shot endpoint cap and O3 above 6', () => {
    const kling = inspectPromptQuality({
      medium: 'video',
      selectedModel: 'kling-3.0-video',
      prompt: 'A creator walks through the set as the camera tracks alongside',
      context: { isMultiShot: true, shotCount: 6, duration: 15 },
    });
    expect(kling.warnings.map((warning) => warning.code)).toContain('kling_too_many_shots');

    const o3AtSix = inspectPromptQuality({
      medium: 'video',
      selectedModel: 'kling-o3',
      prompt: 'A creator walks through the set as the camera tracks alongside',
      context: { isMultiShot: true, shotCount: 6, duration: 15 },
    });
    expect(o3AtSix.warnings.map((warning) => warning.code)).not.toContain('kling_too_many_shots');
  });

  it('flags prompts that exceed a model hard cap', () => {
    const inspection = inspectPromptQuality({
      medium: 'image',
      selectedModel: 'z-image',
      prompt: `A photorealistic photo of a cat. ${'Detailed fur and lighting. '.repeat(60)}`,
      context: {},
    });
    expect(inspection.warnings.map((warning) => warning.code)).toContain('over_model_length_cap');
  });

  it('routes Ideogram Magic Prompt off when the prompt locks exact text', () => {
    expect(promptLocksExactText('A poster with the headline "GLOW FASTER" at the top')).toBe(true);
    expect(promptLocksExactText('A poster of a serum bottle in soft light')).toBe(false);
  });

  it('restores quoted text the enhancement dropped — the hard user contract', () => {
    // Reproduces the live eval failure where the planner paraphrased the
    // headline into "space for a headline overlay" and the copy vanished.
    const result = applyPromptEnhancementSafeguardsWithMetadata(
      'poster of our serum with the headline "GLOW FASTER"',
      'Scene: a beauty studio.\nSubject: a serum bottle poster with space for a headline overlay.',
      {}
    );
    expect(result.enhancedPrompt).toContain('"GLOW FASTER"');
    expect(result.appliedSafeguards.map((safeguard) => safeguard.code)).toContain('restored_exact_text');

    // No-op when the copy survived.
    const untouched = applyPromptEnhancementSafeguardsWithMetadata(
      'poster with the headline "GLOW FASTER"',
      'A poster with the headline "GLOW FASTER" in bold sans-serif.',
      {}
    );
    expect(untouched.appliedSafeguards).toEqual([]);
  });

  it('filters literal None placeholders out of compiled prompts', () => {
    const artifacts = buildPromptEnhancementArtifacts(
      'video',
      'kling-3.0-video',
      JSON.stringify({
        sceneGoal: 'demo',
        subjectAction: 'a creator lifts the serum',
        environment: 'a bright kitchen',
        cameraMovement: 'slow push-in',
        continuityAnchors: [],
        ambience: 'daylight',
        audioCue: '',
        pacing: '',
        dialogue: '',
        durationBudget: '5s',
        shots: [{ index: 1, title: '', startState: '', actionBeat: 'lifts the serum', endState: '', camera: 'push-in', transition: 'None' }],
      }),
      { duration: 5 },
      'serum demo'
    );
    expect(artifacts.compiledPrompt).not.toMatch(/\bNone\b/);
  });

  it('keeps the Wan default negative prompt inside the 500-character field cap', () => {
    expect(WAN_VIDEO_DEFAULT_NEGATIVE_PROMPT.length).toBeLessThanOrEqual(500);
    expect(WAN_VIDEO_DEFAULT_NEGATIVE_PROMPT).toContain('subtitles');
    expect(WAN_VIDEO_DEFAULT_NEGATIVE_PROMPT).toContain('watermark');
  });

  it('has no orphan playbooks for models that no longer exist', () => {
    const liveIds = new Set([
      ...imageIds, ...videoIds, ...motionIds, ...audioIds,
      // Provider-id spellings reachable via aliases.
      'kling-3.0/video',
    ]);
    for (const playbookId of Object.keys(ENHANCER_PLAYBOOKS)) {
      expect(liveIds.has(playbookId), `playbook ${playbookId} has no live model`).toBe(true);
    }
  });
});

describe('dialect compilers', () => {
  const imagePlan = JSON.stringify({
    subject: 'a founder holding a serum bottle',
    setting: 'a bright daylight studio',
    composition: 'centered composition',
    cameraFraming: 'eye-level medium shot',
    lighting: 'soft window light',
    materialDetail: 'natural skin texture',
    readableText: null,
    referenceAnchors: [],
    constraints: [],
    finish: 'polished commercial finish',
  });

  it('hard-trims Z-Image output to its 1,000-character cap on sentence boundaries', () => {
    const longPlan = JSON.stringify({
      subject: `a founder holding a serum bottle ${'with intricate detail '.repeat(30)}`,
      setting: `a bright daylight studio ${'full of props '.repeat(30)}`,
      composition: 'centered composition',
      cameraFraming: 'eye-level medium shot',
      lighting: 'soft window light',
      materialDetail: `natural skin texture ${'and fine surface detail '.repeat(20)}`,
      readableText: null,
      referenceAnchors: [],
      constraints: [],
      finish: 'polished finish',
    });

    const artifacts = buildPromptEnhancementArtifacts('image', 'z-image', longPlan, {}, 'founder photo');
    expect(artifacts.compiledPrompt.length).toBeLessThanOrEqual(990);
    expect(artifacts.compiledPrompt.endsWith('.')).toBe(true);
  });

  it('compiles imagen through the caption-and-tail dialect', () => {
    const artifacts = buildPromptEnhancementArtifacts('image', 'imagen-4-ultra', imagePlan, {}, 'founder photo');
    expect(artifacts.playbookId).toBe('imagen-4');
    // Caption first, then a comma-separated modifier tail — not narrative sentences.
    expect(artifacts.compiledPrompt).toMatch(/^a founder holding a serum bottle in a bright daylight studio, centered composition/);
  });

  it('compiles the timeline dialect into timestamped beats with an audio line', () => {
    // The timeline's one user since Seedance 2.5 took a shot list: MiniMax H3 from a frame.
    const artifacts = buildPromptEnhancementArtifacts(
      'video',
      'minimax-h3',
      JSON.stringify({
        sceneGoal: 'product demo',
        subjectAction: 'a creator lifts the serum',
        environment: 'a bright bathroom',
        cameraMovement: 'slow push-in',
        continuityAnchors: ['the same creator'],
        ambience: 'morning light',
        audioCue: 'soft room tone',
        pacing: 'calm',
        dialogue: '',
        durationBudget: '10-second clip',
        shots: [
          { index: 1, title: '', startState: 'she notices the serum', actionBeat: 'she lifts it', endState: 'she smiles', camera: 'push-in', transition: '' },
          { index: 2, title: '', startState: 'close on the bottle', actionBeat: 'label catches the light', endState: 'hold', camera: 'static shot', transition: '' },
        ],
      }),
      { duration: 10, sound: true, hasStartImage: true },
      'serum demo'
    );

    expect(artifacts.compiledPrompt).toContain('0-5s:');
    expect(artifacts.compiledPrompt).toContain('5-10s:');
    expect(artifacts.compiledPrompt).toContain('Audio: soft room tone.');
    expect(artifacts.compiledPrompt).toContain('Preserve the same creator.');
  });

  it('always scripts audio on always-on models even when the plan omits it', () => {
    const artifacts = buildPromptEnhancementArtifacts(
      'video',
      'grok-imagine-video',
      JSON.stringify({
        sceneGoal: 'creator demo',
        subjectAction: 'a creator waves at the camera',
        environment: 'a sunny kitchen',
        cameraMovement: 'gentle push-in',
        continuityAnchors: [],
        ambience: 'warm daylight',
        audioCue: '',
        pacing: 'upbeat',
        dialogue: '',
        durationBudget: '6-second clip',
        shots: [],
      }),
      { duration: 6 },
      'creator wave'
    );

    expect(artifacts.compiledPrompt).toContain('Audio: natural ambient sound only, no music.');
  });

  // Hailuo 2.3 is the one silent route left, and its bracket prompt has no place for speech or
  // sound; Kling 3.0 Turbo, which this ran on, always returns audio (prompt-enhancer-audio-switch.test.ts).
  it('writes no speech and no sound into Hailuo\'s bracket prompt', () => {
    const artifacts = buildPromptEnhancementArtifacts(
      'video',
      'hailuo-2.3',
      JSON.stringify({
        sceneGoal: 'creator demo',
        subjectAction: 'a creator lifts the serum',
        environment: 'a bright kitchen',
        cameraMovement: 'slow push-in',
        continuityAnchors: [],
        ambience: 'morning light',
        audioCue: 'upbeat music',
        pacing: 'calm',
        dialogue: 'Creator says: buy now',
        durationBudget: '6-second clip',
        shots: [],
      }),
      { duration: 6 },
      'serum demo'
    );

    expect(artifacts.compiledPrompt).not.toContain('buy now');
    expect(artifacts.compiledPrompt).not.toContain('upbeat music');
  });

  it('keeps the Veo compiler scripting ambience even when the plan omits audio', () => {
    const artifacts = buildPromptEnhancementArtifacts(
      'video',
      'veo-3.1',
      JSON.stringify({
        sceneGoal: 'creator demo',
        subjectAction: 'a creator lifts the serum and smiles',
        environment: 'a bright bathroom',
        cameraMovement: 'gentle push-in',
        continuityAnchors: [],
        ambience: 'clean daylight',
        audioCue: '',
        pacing: 'one focused beat',
        dialogue: '',
        durationBudget: '8-second clip',
        shots: [],
      }),
      { duration: 8 },
      'serum reveal'
    );

    expect(artifacts.compiledPrompt).toContain('Ambient noise:');
  });
});
