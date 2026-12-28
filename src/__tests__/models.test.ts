import { describe, it, expect } from 'vitest';
import { IDEOGRAM_4_6_IMAGE_SIZES, IMAGE_MODELS, VIDEO_MODELS, getDefaultVideoDuration, getMotionCost, getImageCost, getImageResolutionOptions, getSoundEffectCost, getVideoCost, getVideoDurationRange, getVoiceoverCost, isAudioModel, isImageModel, isMotionModel, isSoundEffectModel, isVideoModel, isVoiceoverModel, isValidImageResolution, isValidVideoDuration, kling3VideoResolution, supportsImageResolutionControl } from '@/lib/models';

describe('Model Pricing', () => {
    describe('getMotionCost', () => {
        it('calculates Kling 2.6 720p cost', () => {
            expect(getMotionCost('kling-2.6', '720p', 10)).toBe(126);
        });
        it('calculates Kling 2.6 1080p cost', () => {
            expect(getMotionCost('kling-2.6', '1080p', 10)).toBe(202);
        });
        it('calculates Kling 3.0 720p cost', () => {
            expect(getMotionCost('kling-3.0', '720p', 10)).toBe(227);
        });
        it('calculates Kling 3.0 1080p cost', () => {
            expect(getMotionCost('kling-3.0', '1080p', 10)).toBe(302);
        });
        it('rounds up fractional costs', () => {
            expect(getMotionCost('kling-2.6', '720p', 3.5)).toBe(45); // 3.5 * 12.6 = 44.1
        });
    });

    describe('getImageCost', () => {
        it('nano-banana-2 at 1K costs 8 credits', () => {
            expect(getImageCost('nano-banana-2', '1K')).toBe(8);
        });
        it('nano-banana-2 at 2K costs 12 credits', () => {
            expect(getImageCost('nano-banana-2', '2K')).toBe(12);
        });
        it('nano-banana-2 at 4K costs 18 credits', () => {
            expect(getImageCost('nano-banana-2', '4K')).toBe(18);
        });
        it('nano-banana-pro at 1K costs 18 credits', () => {
            expect(getImageCost('nano-banana-pro', '1K')).toBe(18);
        });
        it('nano-banana-pro at 4K costs 24 credits', () => {
            expect(getImageCost('nano-banana-pro', '4K')).toBe(24);
        });
        it('gpt-image-2 has GPT Image 2 pricing tiers', () => {
            expect(getImageCost('gpt-image-2', '1K')).toBe(6);
            expect(getImageCost('gpt-image-2', '2K')).toBe(10);
            expect(getImageCost('gpt-image-2', '4K')).toBe(16);
        });
        it('prices both GPT Image 2.5 tiers like GPT Image 2, with no per-reference charge', () => {
            // kie.ai/gpt-image-2-5 and kie.ai/pricing, read 2026-09-11: 6 / 10 / 16 credits
            // for Flare and Sunburst alike, text-to-image and image-to-image alike.
            for (const modelId of ['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst'] as const) {
                expect(getImageCost(modelId, '1K')).toBe(6);
                expect(getImageCost(modelId, '2K')).toBe(10);
                expect(getImageCost(modelId, '4K')).toBe(16);
                expect(getImageCost(modelId, '1K', { referenceCount: 16 })).toBe(6);
            }
        });
        it('prices the new Kie image models and rounds Seedream reference surcharges', () => {
            expect(getImageCost('nano-banana-2-lite', '1K')).toBe(4);
            expect(getImageCost('seedream-5-pro', '1K')).toBe(7);
            expect(getImageCost('seedream-5-pro', '1K', { referenceCount: 2 })).toBe(8);
            expect(getImageCost('seedream-5-pro', '1K', { referenceCount: 3 })).toBe(8);
            expect(getImageCost('seedream-5-pro', '2K', { referenceCount: 4 })).toBe(16);
            expect(getImageCost('flux-2-pro', '1K')).toBe(5);
            expect(getImageCost('flux-2-pro', '2K')).toBe(7);
            expect(getImageCost('z-image', '1K')).toBe(1);
        });
        it('bills every Qwen reference, unlike Seedream which bundles the first', () => {
            // Kie: "Input images are charged at 0.5 credits per image" — no free first
            // image, which is the one way Qwen diverges from the Seedream surcharge shape.
            // The surcharge path rounds to whole credits, so a 4.8-credit base bills as 5 —
            // the same value the catalog quote produces, which the parity test pins.
            expect(getImageCost('qwen3', '1K')).toBe(5);
            expect(getImageCost('qwen3', '2K')).toBe(5);
            expect(getImageCost('qwen3', '1K', { referenceCount: 1 })).toBe(6); // ceil(4.8 + 0.5)
            expect(getImageCost('qwen3', '1K', { referenceCount: 4 })).toBe(7); // ceil(4.8 + 2.0)
            // Seedream at the same reference count is cheaper because one ride free.
            expect(getImageCost('seedream-5-pro', '1K', { referenceCount: 1 })).toBe(7);
        });
        it('prices the Qwen Pro tier by resolution', () => {
            expect(getImageCost('qwen3-pro', '1K')).toBe(7); // ceil(6.4)
            expect(getImageCost('qwen3-pro', '2K')).toBe(12);
            expect(getImageCost('qwen3-pro', '2K', { referenceCount: 2 })).toBe(13); // ceil(12 + 1.0)
        });
        it('prices Ideogram Character by rendering speed', () => {
            expect(getImageCost('ideogram-character', '1K', { qualityMode: 'turbo' })).toBe(12);
            expect(getImageCost('ideogram-character', '1K', { qualityMode: 'balanced' })).toBe(18);
            expect(getImageCost('ideogram-character', '1K', { qualityMode: 'quality' })).toBe(24);
        });
        it('prices Grok Imagine 2.0 flat regardless of aspect ratio', () => {
            expect(getImageCost('grok-imagine-image-2', '1K')).toBe(4);
        });
        it('grok image pricing follows quality and reference mode', () => {
            expect(getImageCost('grok-imagine-image', '1K')).toBe(4);
            expect(getImageCost('grok-imagine-image', '1K', { qualityMode: 'quality' })).toBe(5);
            expect(getImageCost('grok-imagine-image', '1K', { qualityMode: 'quality', referenceCount: 1 })).toBe(4);
        });
        it('prices Seedream 5 Flash flat and Qwen Image 2.1 by resolution, references free on both', () => {
            // docs/model-api-references/seedream-5-flash.md and qwen-image-2-1.md, read 2026-10-08:
            // neither page states a per-input-image charge, where Qwen 3's does.
            expect(getImageCost('seedream-5-flash', '1K')).toBe(3.24);
            expect(getImageCost('seedream-5-flash', '2K')).toBe(3.24);
            expect(getImageCost('seedream-5-flash', '2K', { referenceCount: 10 })).toBe(3.24);
            expect(getImageCost('qwen-image-2.1', '1K')).toBe(4);
            expect(getImageCost('qwen-image-2.1', '2K')).toBe(8);
            expect(getImageCost('qwen-image-2.1', '2K', { referenceCount: 10 })).toBe(8);
        });
        it('prices Nano Banana 2.1 and FLUX.3 Klein by resolution, references free on both', () => {
            // docs/model-api-references/nano-banana-2-1.md and flux-3-klein.md, read 2026-11-05.
            // FLUX.3 Klein's fractional rates are the catalog's figures; a run is charged them
            // rounded up to whole credits (kie-models-2026-11-manifest.test.ts quotes 2 / 3 / 7).
            expect(getImageCost('nano-banana-2.1', '1K')).toBe(4);
            expect(getImageCost('nano-banana-2.1', '2K')).toBe(6);
            expect(getImageCost('nano-banana-2.1', '4K', { referenceCount: 10 })).toBe(9);
            expect(getImageCost('flux-3-klein', '1K')).toBe(1.6);
            expect(getImageCost('flux-3-klein', '2K')).toBe(2.5);
            expect(getImageCost('flux-3-klein', '4K', { referenceCount: 10 })).toBe(6.5);
        });
        it('prices the expanded non-Runway image catalog', () => {
            expect(getImageCost('seedream-5-lite', '3K')).toBe(5.5);
            expect(getImageCost('wan-2.7-image', '2K')).toBe(4.8);
            expect(getImageCost('wan-2.7-image-pro', '4K')).toBe(12);
            expect(getImageCost('imagen-4-fast', '1K')).toBe(4);
            expect(getImageCost('imagen-4', '1K')).toBe(8);
            expect(getImageCost('imagen-4-ultra', '1K')).toBe(12);
            expect(getImageCost('ideogram-v3', '1K', { qualityMode: 'turbo' })).toBe(3.5);
            expect(getImageCost('ideogram-v3', '1K', { qualityMode: 'balanced' })).toBe(7);
            expect(getImageCost('ideogram-v3', '1K', { qualityMode: 'quality' })).toBe(10);
        });
    });

    describe('image resolution metadata', () => {
        it("limits GPT Image 2's resolutions by shape as Kie's pages do", () => {
            // docs/model-api-references/kie-resolution-rules-2026-12-16.md: 2K does not take 5:4,
            // 4:5, 3:1, 1:3 or 9:21; 4K does not take 3:1, 1:3 or 9:21. `auto` stays at 1K and 1:1
            // below 4K (the April pages); the other ratios keep the full ladder.
            expect(getImageResolutionOptions('gpt-image-2', 'auto')).toEqual(['1K']);
            expect(getImageResolutionOptions('gpt-image-2', '1:1')).toEqual(['1K', '2K']);
            expect(getImageResolutionOptions('gpt-image-2', '4:5')).toEqual(['1K', '4K']);
            expect(getImageResolutionOptions('gpt-image-2', '5:4')).toEqual(['1K', '4K']);
            for (const ratio of ['3:1', '1:3', '9:21']) {
                expect(getImageResolutionOptions('gpt-image-2', ratio), ratio).toEqual(['1K']);
            }
            for (const ratio of ['16:9', '2:1', '1:2', '21:9']) {
                expect(getImageResolutionOptions('gpt-image-2', ratio), ratio).toEqual(['1K', '2K', '4K']);
            }
            expect(isValidImageResolution('gpt-image-2', '4K', '1:1')).toBe(false);
            expect(isValidImageResolution('gpt-image-2', '2K', '4:5')).toBe(false);
            expect(isValidImageResolution('gpt-image-2', '4K', '4:5')).toBe(true);
            expect(isValidImageResolution('gpt-image-2', '2K', '9:21')).toBe(false);
            expect(isValidImageResolution('gpt-image-2', '4K', '16:9')).toBe(true);
        });

        it('renders the four GPT Image 2.5-only ratios at 1K and the common ratios at every tier', () => {
            // Kie's spec states these two halves outright; `auto` and 1:1 are decided in
            // getGptImage25ResolutionOptions and pinned in the test below.
            for (const modelId of ['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst'] as const) {
                for (const ratio of ['27:16', '16:27', '9:8', '8:9']) {
                    expect(getImageResolutionOptions(modelId, ratio), `${modelId} ${ratio}`).toEqual(['1K']);
                }
                for (const ratio of ['3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '21:9']) {
                    expect(getImageResolutionOptions(modelId, ratio), `${modelId} ${ratio}`).toEqual(['1K', '2K', '4K']);
                }
                expect(isValidImageResolution(modelId, '2K', '27:16')).toBe(false);
                expect(isValidImageResolution(modelId, '4K', '16:9')).toBe(true);
                expect(supportsImageResolutionControl(modelId)).toBe(true);
            }
        });

        it("keeps GPT Image 2's auto and square caps on GPT Image 2.5 until a run proves otherwise", () => {
            // The 2.5 spec is silent on both; offering a combination Kie cannot render fails
            // at task creation, so the caps stay until a real 2K-auto or 4K-square run lands.
            for (const modelId of ['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst'] as const) {
                expect(getImageResolutionOptions(modelId, 'auto')).toEqual(['1K']);
                expect(getImageResolutionOptions(modelId, '1:1')).toEqual(['1K', '2K']);
                expect(getImageResolutionOptions(modelId)).toEqual(['1K']);
                expect(isValidImageResolution(modelId, '4K', '1:1')).toBe(false);
            }
        });

        it('keeps existing image model resolution options unchanged', () => {
            expect(getImageResolutionOptions('nano-banana-2', 'auto')).toEqual(['1K', '2K', '4K']);
            expect(isValidImageResolution('nano-banana-pro', '4K', '1:1')).toBe(true);
        });

        it('hides Grok image resolution controls behind a fixed backend placeholder', () => {
            expect(getImageResolutionOptions('grok-imagine-image', '3:2')).toEqual(['1K']);
            expect(isValidImageResolution('grok-imagine-image', '2K', '3:2')).toBe(false);
            expect(supportsImageResolutionControl('grok-imagine-image')).toBe(false);
        });
    });

    describe('getVideoCost', () => {
        it('std mode without sound', () => {
            expect(getVideoCost('kling-3.0-video', { mode: 'std', sound: false, durationSeconds: 5 })).toBe(76);
        });
        it('std mode with sound', () => {
            expect(getVideoCost('kling-3.0-video', { mode: 'std', sound: true, durationSeconds: 5 })).toBe(114);
        });
        it('pro mode without sound', () => {
            expect(getVideoCost('kling-3.0-video', { mode: 'pro', sound: false, durationSeconds: 10 })).toBe(202);
        });
        it('pro mode with sound', () => {
            expect(getVideoCost('kling-3.0-video', { mode: 'pro', sound: true, durationSeconds: 10 })).toBe(302);
        });
        it('stores the resolution Kling 3.0 Cinematic\'s mode renders at', () => {
            expect(kling3VideoResolution('std')).toBe('720p');
            expect(kling3VideoResolution('pro')).toBe('1080p');
            expect(kling3VideoResolution('4K')).toBe('4k');
            expect(kling3VideoResolution(undefined)).toBe('720p');
        });
        it('4K mode bills 75.5 a second with or without sound', () => {
            // Kie's Kling 3.0 page, re-read 2026-12-16 (docs/model-api-references/kie-sync-2026-12-16.md).
            expect(getVideoCost('kling-3.0-video', { mode: '4K', sound: false, durationSeconds: 5 })).toBe(378);
            expect(getVideoCost('kling-3.0-video', { mode: '4K', sound: true, durationSeconds: 15 })).toBe(1133);
        });
        it('supports variable Kling durations within the allowed range', () => {
            expect(isValidVideoDuration('kling-3.0-video', 7)).toBe(true);
            expect(getVideoCost('kling-3.0-video', { mode: 'std', sound: false, durationSeconds: 7 })).toBe(106);
        });
        it('seedance 720p 8s without sound', () => {
            expect(getVideoCost('seedance-1.5-pro', { resolution: '720p', sound: false, durationSeconds: 8 })).toBe(28);
        });
        it('seedance 1080p 12s with sound', () => {
            expect(getVideoCost('seedance-1.5-pro', { resolution: '1080p', sound: true, durationSeconds: 12 })).toBe(180);
        });
        it('seedance 1.5 480p 12s follows Kie per-second rates (1.75 / 3.5)', () => {
            expect(getVideoCost('seedance-1.5-pro', { resolution: '480p', sound: false, durationSeconds: 12 })).toBe(21);
            expect(getVideoCost('seedance-1.5-pro', { resolution: '480p', sound: true, durationSeconds: 12 })).toBe(42);
        });
        it('seedance 2 720p 12s without reference video uses the base tier', () => {
            expect(getVideoCost('seedance-2', { resolution: '720p', durationSeconds: 12 })).toBe(492);
        });
        it('seedance 2 quotes the current Kie 1080p and 4K tiers', () => {
            expect(getVideoCost('seedance-2', { resolution: '1080p', durationSeconds: 7 })).toBe(714);
            expect(getVideoCost('seedance-2', { resolution: '4k', durationSeconds: 7 })).toBe(1456);
            expect(getVideoCost('seedance-2', { resolution: '1080p', durationSeconds: 7, hasReferenceVideo: true })).toBe(434);
            expect(getVideoCost('seedance-2', { resolution: '4k', durationSeconds: 7, hasReferenceVideo: true })).toBe(896);
        });
        it('seedance 2 fast 480p 12s with reference video uses the lower tier', () => {
            // Kie's list rate since its offer ended (6.8/s with video, re-read 2026-10-20).
            expect(getVideoCost('seedance-2-fast', { resolution: '480p', durationSeconds: 12, hasReferenceVideo: true })).toBe(82);
            expect(getVideoCost('seedance-2-fast', { resolution: '720p', durationSeconds: 12 })).toBe(298);
        });
        it('prices seedance 2.5 from its own 480p/720p tiers', () => {
            // 720p noVideo 63/s, withVideo 38/s; 480p 28/s and 17/s.
            expect(getVideoCost('seedance-2-5', { resolution: '720p', durationSeconds: 10 })).toBe(630);
            expect(getVideoCost('seedance-2-5', { resolution: '720p', durationSeconds: 10, hasReferenceVideo: true })).toBe(380);
            expect(getVideoCost('seedance-2-5', { resolution: '480p', durationSeconds: 4 })).toBe(112);
            expect(getVideoCost('seedance-2-5', { resolution: '480p', durationSeconds: 4, hasReferenceVideo: true })).toBe(68);
        });
        it('prices seedance 2.5 across its full 30-second range', () => {
            // Regression guard: 2.5 generates up to 30s where the rest of the family stops at 15.
            expect(getVideoCost('seedance-2-5', { resolution: '480p', durationSeconds: 30 })).toBe(840);
        });
        it('prices kling o3 by resolution and native audio', () => {
            expect(getVideoCost('kling-o3', { resolution: '720p', durationSeconds: 3 })).toBe(46);
            expect(getVideoCost('kling-o3', { resolution: '1080p', durationSeconds: 10, sound: true })).toBe(252);
            expect(getVideoCost('kling-o3', { resolution: '1080p', durationSeconds: 10 })).toBe(202);
            // 4K bills the same with or without audio.
            expect(getVideoCost('kling-o3', { resolution: '4k', durationSeconds: 5, sound: true })).toBe(378);
            expect(getVideoCost('kling-o3', { resolution: '4k', durationSeconds: 5 })).toBe(378);
        });
        it('undercuts kling 3.0 at 1080p with sound, which is why o3 exists', () => {
            const o3 = getVideoCost('kling-o3', { resolution: '1080p', durationSeconds: 10, sound: true });
            const kling3 = getVideoCost('kling-3.0-video', { mode: 'pro', durationSeconds: 10, sound: true });
            expect(o3).toBeLessThan(kling3);
        });
        it('prices minimax h3 from its uppercase resolution enum', () => {
            expect(getVideoCost('minimax-h3', { resolution: '768P', durationSeconds: 6 })).toBe(48);
            expect(getVideoCost('minimax-h3', { resolution: '2K', durationSeconds: 6 })).toBe(78);
        });
        it('never falls through new video models to Veo pricing', () => {
            // getVideoCost has no default branch: an unmatched id silently bills at Veo
            // rates, which are an order of magnitude higher than these models.
            for (const modelId of ['seedance-2-5', 'kling-o3', 'minimax-h3'] as const) {
                const veoFallthrough = getVideoCost('veo-3.1', { resolution: '720p', durationSeconds: 1 });
                expect(getVideoCost(modelId, { durationSeconds: 1 })).not.toBe(veoFallthrough);
            }
        });
        it('prices the new Kie video models from their provider tiers', () => {
            // Seedance 2 Mini at Kie's list rate since its offer ended (8.2/s and 2.4/s,
            // re-read 2026-10-20).
            expect(getVideoCost('seedance-2-mini', { resolution: '720p', durationSeconds: 10 })).toBe(82);
            expect(getVideoCost('seedance-2-mini', { resolution: '480p', durationSeconds: 10, hasReferenceVideo: true })).toBe(24);
            expect(getVideoCost('kling-3.0-turbo', { resolution: '1080p', durationSeconds: 5 })).toBe(126);
            expect(getVideoCost('wan-2.7', { resolution: '720p', durationSeconds: 5 })).toBe(80);
            expect(getVideoCost('hailuo-2.3', { mode: 'standard', resolution: '768P', durationSeconds: 10 })).toBe(50);
            expect(getVideoCost('hailuo-2.3', { mode: 'pro', resolution: '1080P', durationSeconds: 6 })).toBe(80);
        });
        it('prices HappyHorse per second and Gemini Omni by input mode', () => {
            // Gemini Omni Video bills a run with a clip for the whole clip file at the same rate,
            // and a start with no measured length at the 30 s cap
            // (docs/model-api-references/gemini-omni-video.md, 2026-12-16).
            expect(getVideoCost('happyhorse-1.1', { resolution: '720p', durationSeconds: 5 })).toBe(113);
            expect(getVideoCost('happyhorse-1.1', { resolution: '1080p', durationSeconds: 5 })).toBe(145);
            expect(getVideoCost('gemini-omni-video', { resolution: '1080p', durationSeconds: 8 })).toBe(80);
            expect(getVideoCost('gemini-omni-video', { resolution: '4k', durationSeconds: 10 })).toBe(220);
            expect(getVideoCost('gemini-omni-video', { resolution: '720p', durationSeconds: 4, hasReferenceVideo: true, referenceVideoSeconds: [12] })).toBe(108);
            expect(getVideoCost('gemini-omni-video', { resolution: '1080p', durationSeconds: 4, hasReferenceVideo: true, referenceVideoSeconds: [7.5] })).toBe(75);
            expect(getVideoCost('gemini-omni-video', { resolution: '4k', durationSeconds: 4, hasReferenceVideo: true, referenceVideoSeconds: [12.3] })).toBe(271);
            expect(getVideoCost('gemini-omni-video', { resolution: '720p', durationSeconds: 4, hasReferenceVideo: true })).toBe(270);
            expect(getVideoCost('gemini-omni-video', { resolution: '4k', durationSeconds: 10, hasReferenceVideo: true })).toBe(660);
        });
        it('veo 3.1 has one tier, Lite, priced by resolution', () => {
            // Kie retired Fast and Quality on 2026-12-09 and lists Lite alone: 30 / 35 / 150 a video,
            // with or without a picture (docs/model-api-references/veo-3-1.md, read 2026-12-14).
            expect(getVideoCost('veo-3.1', { mode: 'veo3_lite' })).toBe(30);
            expect(getVideoCost('veo-3.1', { mode: 'veo3_lite', resolution: '1080p' })).toBe(35);
            expect(getVideoCost('veo-3.1', { mode: 'veo3_lite', resolution: '4k' })).toBe(150);
            expect(getVideoCost('veo-3.1', { mode: 'veo3_lite', resolution: '4k', hasReferenceImage: true })).toBe(150);
            expect(VIDEO_MODELS['veo-3.1'].modeOptions).toEqual([{ value: 'veo3_lite', label: 'Lite' }]);
            expect(Object.keys(VIDEO_MODELS['veo-3.1'].pricing)).toEqual(['veo3_lite']);
        });
        it('grok video scales by duration and resolution at Kie\'s 2.4 / 4.5 per-second rates', () => {
            expect(getVideoCost('grok-imagine-video', { resolution: '480p', durationSeconds: 6 })).toBe(15);
            expect(getVideoCost('grok-imagine-video', { resolution: '720p', durationSeconds: 10 })).toBe(45);
            // 1080p at 8 a second from 2026-12-16 (kie-resolution-rules-2026-12-16.md).
            expect(getVideoCost('grok-imagine-video', { resolution: '1080p', durationSeconds: 6 })).toBe(48);
        });
        it("prices Gemini Omni 1.1 Flash per second, for the clip's seconds when it has one", () => {
            // Kie's per-second rates, re-read 2026-12-16: 4 / 9 / 10 / 22 a second at 360P / 720P /
            // 1080P / 4K (docs/model-api-references/kie-sync-2026-12-16.md).
            expect(getVideoCost('gemini-omni-1.1-flash', { resolution: '360p', durationSeconds: 4 })).toBe(16);
            expect(getVideoCost('gemini-omni-1.1-flash', { resolution: '1080p', durationSeconds: 10 })).toBe(100);
            expect(getVideoCost('gemini-omni-1.1-flash', { resolution: '4k', durationSeconds: 6 })).toBe(132);
            // The paid edit of 2026-12-16: a 12 s clip at 720p, trimmed to 6 s, cost Kie's 108
            // (docs/model-api-references/gemini-omni-1-1-flash.md). The trim and the duration
            // play no part; a clip with no measured length is priced at the 30 s cap.
            expect(getVideoCost('gemini-omni-1.1-flash', { resolution: '720p', durationSeconds: 6, hasReferenceVideo: true, referenceVideoSeconds: [12] })).toBe(108);
            expect(getVideoCost('gemini-omni-1.1-flash', { resolution: '720p', durationSeconds: 10, hasReferenceVideo: true, referenceVideoSeconds: [12] })).toBe(108);
            expect(getVideoCost('gemini-omni-1.1-flash', { resolution: '360p', durationSeconds: 4, hasReferenceVideo: true, referenceVideoSeconds: [30] })).toBe(120);
            expect(getVideoCost('gemini-omni-1.1-flash', { resolution: '1080p', durationSeconds: 8, hasReferenceVideo: true })).toBe(300);
            expect(getVideoCost('gemini-omni-1.1-flash', { resolution: '4k', durationSeconds: 8, hasReferenceVideo: true })).toBe(660);
        });
        it('prices Wan 3.0 and Prime per second at 8 / 16 / 32 and 12.2 / 25.2 / 50.4', () => {
            // docs/model-api-references/wan-3-0.md (2026-10-08).
            expect(getVideoCost('wan-3.0', { resolution: '480P', durationSeconds: 5 })).toBe(40);
            expect(getVideoCost('wan-3.0', { resolution: '1080P', durationSeconds: 30 })).toBe(960);
            expect(getVideoCost('wan-3.0-prime', { resolution: '480P', durationSeconds: 5 })).toBe(61);
            expect(getVideoCost('wan-3.0-prime', { resolution: '720P', durationSeconds: 10 })).toBe(252);
            expect(getVideoCost('wan-3.0-prime', { resolution: '1080P', durationSeconds: 2 })).toBe(101);
            // A model-chosen length (-1) is not a duration the registry accepts.
            expect(isValidVideoDuration('wan-3.0', -1)).toBe(false);
            expect(isValidVideoDuration('wan-3.0', 30)).toBe(true);
            expect(isValidVideoDuration('wan-3.0', 31)).toBe(false);
        });
        it('prices Grok Imagine Video 1.5 at the 2.4 / 4.5 / 8 per-second rates', () => {
            // docs/model-api-references/grok-imagine-video-1-5.md (2026-10-08); 1080p priced and
            // offered from 2026-12-16 (kie-resolution-rules-2026-12-16.md).
            expect(getVideoCost('grok-imagine-video-1.5', { resolution: '480p', durationSeconds: 1 })).toBe(3);
            expect(getVideoCost('grok-imagine-video-1.5', { resolution: '720p', durationSeconds: 15 })).toBe(68);
            expect(getVideoCost('grok-imagine-video-1.5', { resolution: '1080p', durationSeconds: 15 })).toBe(120);
            expect(VIDEO_MODELS['grok-imagine-video-1.5'].resolutions).toEqual(['480p', '720p', '1080p']);
            expect(getVideoDurationRange('grok-imagine-video-1.5')).toEqual({ min: 1, max: 15, default: 8 });
        });
        it('prices PixVerse V6 by resolution and audio, references included', () => {
            // docs/model-api-references/pixverse-v6.md. Kie dropped the 12.5 % reference-to-video
            // uplift (81 and 108 below until the 2026-10-20 re-check).
            expect(getVideoCost('pixverse-v6', { resolution: '360p', durationSeconds: 5 })).toBe(20);
            expect(getVideoCost('pixverse-v6', { resolution: '360p', durationSeconds: 5, sound: true })).toBe(28);
            expect(getVideoCost('pixverse-v6', { resolution: '1080p', durationSeconds: 10 })).toBe(144);
            expect(getVideoCost('pixverse-v6', { resolution: '1080p', durationSeconds: 10, sound: true })).toBe(184);
            expect(getVideoCost('pixverse-v6', { resolution: '720p', durationSeconds: 10, hasReusableReference: true })).toBe(72);
            expect(getVideoCost('pixverse-v6', { resolution: '720p', durationSeconds: 10, sound: true, hasReusableReference: true })).toBe(96);
            // Frames are not references: a start frame or a frame pair bills the base table.
            expect(getVideoCost('pixverse-v6', { resolution: '540p', durationSeconds: 5, hasReferenceImage: true })).toBe(28);
        });
        it('prices PixVerse V6 Max, Kling 4.0 and Vidu Q4 per second of output', () => {
            // docs/model-api-references/pixverse-v6-max.md, kling-4-0.md and vidu-q4.md (2026-11-05).
            expect(getVideoCost('pixverse-v6-max', { resolution: '360p', durationSeconds: 5 })).toBe(24);
            expect(getVideoCost('pixverse-v6-max', { resolution: '360p', durationSeconds: 5, sound: true })).toBe(36);
            expect(getVideoCost('pixverse-v6-max', { resolution: '720p', durationSeconds: 15 })).toBe(132);
            expect(getVideoCost('pixverse-v6-max', { resolution: '1080p', durationSeconds: 15, sound: true })).toBe(336);
            // Kling 4.0 bills its no-clip rate on both endpoints, with no audio surcharge:
            // audio is always generated. 28.5 × 5 = 142.5 is charged 143.
            expect(getVideoCost('kling-4.0', { resolution: '720p', durationSeconds: 5 })).toBe(143);
            expect(getVideoCost('kling-4.0', { resolution: '720p', durationSeconds: 5, sound: true, hasReferenceImage: true })).toBe(143);
            expect(getVideoCost('kling-4.0', { resolution: '1080p', durationSeconds: 30, hasReusableReference: true })).toBe(1275);
            // Vidu Q4: one rate per resolution, audio or not.
            expect(getVideoCost('vidu-q4', { resolution: '540p', durationSeconds: 5 })).toBe(36);
            expect(getVideoCost('vidu-q4', { resolution: '720p', durationSeconds: 5, sound: true })).toBe(76);
            expect(getVideoCost('vidu-q4', { resolution: '2k', durationSeconds: 3 })).toBe(92);
            expect(getVideoCost('vidu-q4', { resolution: '4k', durationSeconds: 16 })).toBe(999);
            expect(getVideoDurationRange('kling-4.0')).toEqual({ min: 3, max: 30, default: 5 });
            expect(getVideoDurationRange('vidu-q4')).toEqual({ min: 3, max: 16, default: 5 });
        });
        it('prices Seedream 5.5 with a charge for every input picture, and GPT Image 2.6 flat at 1K', () => {
            // docs/model-api-references/seedream-5-5.md and gpt-image-2-6.md, read 2026-11-14.
            // Seedream 5.5 bills 1.44 for each input picture, the first included, and a run is
            // charged whole credits: the page's 2K example of two pictures, 9.18, is 10.
            expect(getImageCost('seedream-5.5', '1K')).toBe(4);
            expect(getImageCost('seedream-5.5', '2K')).toBe(7);
            expect(getImageCost('seedream-5.5', '1K', { referenceCount: 1 })).toBe(6);
            expect(getImageCost('seedream-5.5', '2K', { referenceCount: 2 })).toBe(10);
            expect(getImageCost('seedream-5.5', '1K', { referenceCount: 10 })).toBe(18);
            expect(getImageCost('seedream-5.5', '2K', { referenceCount: 10 })).toBe(21);
            expect(getImageCost('gpt-image-2.6', '1K')).toBe(5);
            expect(getImageCost('gpt-image-2.6', '1K', { referenceCount: 16 })).toBe(5);
            expect(getImageResolutionOptions('gpt-image-2.6', 'auto')).toEqual(['1K']);
        });
        it('prices MiniMax H3 Image by tier with 0.5 for every input picture, rounded up', () => {
            // docs/model-api-references/minimax-h3-image.md, read 2026-11-14.
            expect(getImageCost('minimax-h3-image', '1K')).toBe(2);
            expect(getImageCost('minimax-h3-image', '2K')).toBe(2);
            expect(getImageCost('minimax-h3-image', '4K')).toBe(6);
            expect(getImageCost('minimax-h3-image', '2K', { referenceCount: 1 })).toBe(3);
            expect(getImageCost('minimax-h3-image', '4K', { referenceCount: 1 })).toBe(6);
            expect(getImageCost('minimax-h3-image', '4K', { referenceCount: 16 })).toBe(14);
        });
        it('prices Kling 4.0 Flash and Gemini Omni 1.2 Flash per second of output', () => {
            // docs/model-api-references/kling-4-0-flash.md and gemini-omni-1-2-flash.md (2026-11-14).
            expect(getVideoCost('kling-4.0-flash', { resolution: '720p', durationSeconds: 5 })).toBe(85);
            expect(getVideoCost('kling-4.0-flash', { resolution: '720p', durationSeconds: 20, hasReusableReference: true })).toBe(340);
            expect(getVideoCost('gemini-omni-1.2-flash', { resolution: '360p', durationSeconds: 3 })).toBe(12);
            expect(getVideoCost('gemini-omni-1.2-flash', { resolution: '720p', durationSeconds: 6 })).toBe(54);
            expect(getVideoCost('gemini-omni-1.2-flash', { resolution: '1080p', durationSeconds: 10, hasReferenceImage: true })).toBe(100);
            expect(getVideoCost('gemini-omni-1.2-flash', { resolution: '4k', durationSeconds: 15 })).toBe(330);
            expect(getVideoDurationRange('kling-4.0-flash')).toEqual({ min: 3, max: 20, default: 5 });
            expect(getVideoDurationRange('gemini-omni-1.2-flash')).toEqual({ min: 3, max: 15, default: 6 });
        });
        it('prices Nano Banana 3 by tier, and Kling Image 4.0 with 0.5 for every picture, rounded up', () => {
            // docs/model-api-references/nano-banana-3.md and kling-4-0-image.md, read 2026-12-12.
            expect(getImageCost('nano-banana-3', '1K')).toBe(4);
            expect(getImageCost('nano-banana-3', '2K')).toBe(6);
            expect(getImageCost('nano-banana-3', '4K', { referenceCount: 14 })).toBe(9);
            expect(getImageCost('kling-4.0-image', '2K')).toBe(12);
            expect(getImageCost('kling-4.0-image', '4K')).toBe(17);
            expect(getImageCost('kling-4.0-image', '2K', { referenceCount: 1 })).toBe(12);
            expect(getImageCost('kling-4.0-image', '2K', { referenceCount: 2 })).toBe(13);
            expect(getImageCost('kling-4.0-image', '4K', { referenceCount: 10 })).toBe(22);
            expect(getImageResolutionOptions('kling-4.0-image', '1:1')).toEqual(['2K', '4K']);
        });
        it('prices HappyWan, its Prime tier and LTX 2.5 per second of output, with their own lengths', () => {
            // docs/model-api-references/happywan.md and ltx-2-5.md, read 2026-12-12.
            expect(getVideoCost('happywan', { resolution: '480P', durationSeconds: 5 })).toBe(50);
            expect(getVideoCost('happywan', { resolution: '1080P', durationSeconds: 45 })).toBe(1800);
            expect(getVideoCost('happywan-prime', { resolution: '480P', durationSeconds: 5 })).toBe(68);
            expect(getVideoCost('happywan-prime', { resolution: '720P', durationSeconds: 45 })).toBe(1260);
            expect(getVideoCost('happywan-prime', { resolution: '1080P', durationSeconds: 2 })).toBe(112);
            // 4K: 102 a second, read 2026-12-26 (happywan.md).
            expect(getVideoCost('happywan-prime', { resolution: '4K', durationSeconds: 5 })).toBe(510);
            expect(getVideoDurationRange('happywan')).toEqual({ min: 2, max: 45, default: 5 });
            expect(isValidVideoDuration('happywan-prime', 45)).toBe(true);
            expect(isValidVideoDuration('happywan-prime', 46)).toBe(false);

            expect(getVideoCost('ltx-2.5-fast', { resolution: '720p', durationSeconds: 6 })).toBe(65);
            expect(getVideoCost('ltx-2.5-fast', { resolution: '1080p', durationSeconds: 20 })).toBe(312);
            expect(getVideoCost('ltx-2.5-pro', { resolution: '720p', durationSeconds: 6 })).toBe(87);
            expect(getVideoCost('ltx-2.5-pro', { resolution: '1080p', durationSeconds: 10 })).toBe(204);
            // Fast runs 6–20 s in steps of two, Pro 6, 8 or 10 (no 1440p, whose cap is 10 s).
            expect(isValidVideoDuration('ltx-2.5-fast', 20)).toBe(true);
            expect(isValidVideoDuration('ltx-2.5-fast', 7)).toBe(false);
            expect(isValidVideoDuration('ltx-2.5-pro', 10)).toBe(true);
            expect(isValidVideoDuration('ltx-2.5-pro', 12)).toBe(false);
        });

        it("prices Kling 4.5 Preview per second of output at Kie's rates of 2026-12-24", () => {
            // docs/model-api-references/kling-4-5-preview.md: 11.8 credits/s at 480p, 44.2 at 1080p,
            // text and frames alike; 3–45 s in whole seconds. (8.8 / 35.4 while Kie's offer ran.)
            expect(getVideoCost('kling-4.5-preview', { resolution: '480p', durationSeconds: 5 })).toBe(59);
            expect(getVideoCost('kling-4.5-preview', { resolution: '1080p', durationSeconds: 5 })).toBe(221);
            expect(getVideoCost('kling-4.5-preview', { resolution: '480p', durationSeconds: 3 })).toBe(36);
            expect(getVideoCost('kling-4.5-preview', { resolution: '1080p', durationSeconds: 45 })).toBe(1989);
            // Every length costs the exact product rounded up, never a credit more where floating
            // point lands a hair over a whole number (review of #1104, finding 1). Tenths of a
            // credit stay whole.
            for (let seconds = 3; seconds <= 45; seconds += 1) {
                expect(getVideoCost('kling-4.5-preview', { resolution: '480p', durationSeconds: seconds })).toBe(Math.ceil((118 * seconds) / 10));
                expect(getVideoCost('kling-4.5-preview', { resolution: '1080p', durationSeconds: seconds })).toBe(Math.ceil((442 * seconds) / 10));
            }
            // The lowest resolution and the 5-second default when the run names neither.
            expect(getVideoCost('kling-4.5-preview', {})).toBe(59);
            expect(getVideoDurationRange('kling-4.5-preview')).toEqual({ min: 3, max: 45, default: 5 });
            expect(isValidVideoDuration('kling-4.5-preview', 45)).toBe(true);
            expect(isValidVideoDuration('kling-4.5-preview', 46)).toBe(false);
            expect(isValidVideoDuration('kling-4.5-preview', 2)).toBe(false);
        });
        it('prices PixVerse V7 per second of output by resolution, sound on or off (2026-12-19)', () => {
            // docs/model-api-references/pixverse-v7.md: 7.2 / 14.2 / 28.4 / 53.4 credits/s at 480p /
            // 720p / 1080p / 2K, generated audio at no extra charge; 3–60 s in whole seconds.
            expect(getVideoCost('pixverse-v7', { resolution: '480p', durationSeconds: 5 })).toBe(36);
            expect(getVideoCost('pixverse-v7', { resolution: '720p', durationSeconds: 5, sound: true })).toBe(71);
            expect(getVideoCost('pixverse-v7', { resolution: '1080p', durationSeconds: 10, sound: false })).toBe(284);
            expect(getVideoCost('pixverse-v7', { resolution: '2k', durationSeconds: 60, sound: true })).toBe(3204);
            for (let seconds = 3; seconds <= 60; seconds += 1) {
                expect(getVideoCost('pixverse-v7', { resolution: '480p', durationSeconds: seconds })).toBe(Math.ceil((72 * seconds) / 10));
                expect(getVideoCost('pixverse-v7', { resolution: '720p', durationSeconds: seconds })).toBe(Math.ceil((142 * seconds) / 10));
                expect(getVideoCost('pixverse-v7', { resolution: '1080p', durationSeconds: seconds })).toBe(Math.ceil((284 * seconds) / 10));
                expect(getVideoCost('pixverse-v7', { resolution: '2k', durationSeconds: seconds })).toBe(Math.ceil((534 * seconds) / 10));
            }
            expect(getVideoCost('pixverse-v7', {})).toBe(36);
            expect(getVideoDurationRange('pixverse-v7')).toEqual({ min: 3, max: 60, default: 5 });
            expect(isValidVideoDuration('pixverse-v7', 60)).toBe(true);
            expect(isValidVideoDuration('pixverse-v7', 61)).toBe(false);
            expect(isValidVideoDuration('pixverse-v7', 2)).toBe(false);
        });

        it('prices Muse Video 2.0 at 6 credits per second of 720p output (2026-12-19)', () => {
            // docs/model-api-references/muse-video-2-0.md: 6 credits/s at 720p; 4–30 s in whole
            // seconds, never Kie's -1, with ten seconds the default.
            expect(getVideoCost('muse-video-2.0', { resolution: '720p', durationSeconds: 4 })).toBe(24);
            expect(getVideoCost('muse-video-2.0', { resolution: '720p', durationSeconds: 30 })).toBe(180);
            expect(getVideoCost('muse-video-2.0', {})).toBe(60);
            expect(getVideoDurationRange('muse-video-2.0')).toEqual({ min: 4, max: 30, default: 10 });
            expect(isValidVideoDuration('muse-video-2.0', 3)).toBe(false);
            expect(isValidVideoDuration('muse-video-2.0', 31)).toBe(false);
            expect(isValidVideoDuration('muse-video-2.0', -1)).toBe(false);
        });

        it('prices Ideogram 4.6 Dev by its output size tier, with no per-picture charge (2026-12-19)', () => {
            // docs/model-api-references/ideogram-4-6-dev.md: 5 credits up to 2048×2048 pixels, 10 above.
            expect(getImageCost('ideogram-4.6-dev', '2K')).toBe(5);
            expect(getImageCost('ideogram-4.6-dev', '4K')).toBe(10);
            expect(getImageCost('ideogram-4.6-dev', '2K', { referenceCount: 5 })).toBe(5);
            expect(getImageResolutionOptions('ideogram-4.6-dev', '16:9')).toEqual(['2K', '4K']);
            expect(isValidImageResolution('ideogram-4.6-dev', '1K', '1:1')).toBe(false);
        });

        it('sends Ideogram 4.6 Dev a size Kie bills at the tier the app charges, in multiples of 32', () => {
            for (const [ratio, tiers] of Object.entries(IDEOGRAM_4_6_IMAGE_SIZES)) {
                for (const [tier, { width, height }] of Object.entries(tiers)) {
                    expect(width % 32, `${ratio} ${tier} width`).toBe(0);
                    expect(height % 32, `${ratio} ${tier} height`).toBe(0);
                    expect(Math.max(width, height), `${ratio} ${tier}`).toBeLessThanOrEqual(4096);
                    expect(Math.min(width, height), `${ratio} ${tier}`).toBeGreaterThanOrEqual(256);
                    // Kie: "outputs up to 2048×2048 pixels are billed at the 2K tier, larger outputs at the 4K tier".
                    expect(width * height > 2048 * 2048, `${ratio} ${tier}`).toBe(tier === '4K');
                    const [w, h] = ratio.split(':').map(Number);
                    expect(Math.abs(width / height - w / h), `${ratio} ${tier} shape`).toBeLessThan(0.01);
                }
            }
            expect(Object.keys(IDEOGRAM_4_6_IMAGE_SIZES).sort()).toEqual([...IMAGE_MODELS['ideogram-4.6-dev'].aspectRatios].sort());
        });

        it('prices Seedance 2.6 per second by resolution, at the lower rate with a clip (2026-12-21)', () => {
            // docs/model-api-references/seedance-2-6.md: 66.5 / 167.5 / 267 credits/s at 720p /
            // 1080p / 4k without a clip, 40.5 / 100.5 / 165.5 with one; the total rounds up.
            expect(getVideoCost('seedance-2-6', { resolution: '720p', durationSeconds: 5 })).toBe(333);
            expect(getVideoCost('seedance-2-6', { resolution: '720p', durationSeconds: 5, hasReferenceVideo: true })).toBe(203);
            expect(getVideoCost('seedance-2-6', { resolution: '1080p', durationSeconds: 10 })).toBe(1675);
            expect(getVideoCost('seedance-2-6', { resolution: '1080p', durationSeconds: 10, hasReferenceVideo: true })).toBe(1005);
            expect(getVideoCost('seedance-2-6', { resolution: '4k', durationSeconds: 30 })).toBe(8010);
            expect(getVideoCost('seedance-2-6', { resolution: '4k', durationSeconds: 5, hasReferenceVideo: true })).toBe(828);
            expect(getVideoCost('seedance-2-6', {})).toBe(333);
            expect(VIDEO_MODELS['seedance-2-6'].resolutions).toEqual(['720p', '1080p', '4k']);
            expect(getVideoDurationRange('seedance-2-6')).toEqual({ min: 4, max: 30, default: 5 });
            expect(isValidVideoDuration('seedance-2-6', 3)).toBe(false);
            expect(isValidVideoDuration('seedance-2-6', 31)).toBe(false);
            expect(isValidVideoDuration('seedance-2-6', -1)).toBe(false);
        });

        it('prices Seedance 2.5 Flash per second at 480p and 720p, at the lower rate with a clip (2026-12-21)', () => {
            // docs/model-api-references/seedance-2-6.md: 18.5 / 41 credits/s at 480p / 720p without a
            // clip, 11.5 / 25.5 with one; the total rounds up.
            expect(getVideoCost('seedance-2-5-flash', { resolution: '480p', durationSeconds: 5 })).toBe(93);
            expect(getVideoCost('seedance-2-5-flash', { resolution: '480p', durationSeconds: 4 })).toBe(74);
            expect(getVideoCost('seedance-2-5-flash', { resolution: '480p', durationSeconds: 5, hasReferenceVideo: true })).toBe(58);
            expect(getVideoCost('seedance-2-5-flash', { resolution: '720p', durationSeconds: 30 })).toBe(1230);
            expect(getVideoCost('seedance-2-5-flash', { resolution: '720p', durationSeconds: 5, hasReferenceVideo: true })).toBe(128);
            expect(VIDEO_MODELS['seedance-2-5-flash'].resolutions).toEqual(['480p', '720p']);
            expect(getVideoDurationRange('seedance-2-5-flash')).toEqual({ min: 4, max: 30, default: 5 });
            expect(isValidVideoDuration('seedance-2-5-flash', 31)).toBe(false);
        });

        it('prices Seedance 2.6 Flash at Kie\'s regular rates, not its offer until 2027-01-31 (2026-12-24)', () => {
            // docs/model-api-references/seedance-2-6-flash.md: "(Regular: 720P 16.5 | 27.5 credits/s,
            // 1080P 34 | 56.5 credits/s)", with a clip | without; the offer is 20% under both.
            expect(getVideoCost('seedance-2-6-flash', { resolution: '720p', durationSeconds: 5 })).toBe(138);
            expect(getVideoCost('seedance-2-6-flash', { resolution: '720p', durationSeconds: 5, hasReferenceVideo: true })).toBe(83);
            expect(getVideoCost('seedance-2-6-flash', { resolution: '1080p', durationSeconds: 5 })).toBe(283);
            expect(getVideoCost('seedance-2-6-flash', { resolution: '1080p', durationSeconds: 10, hasReferenceVideo: true })).toBe(340);
            expect(getVideoCost('seedance-2-6-flash', { resolution: '1080p', durationSeconds: 30 })).toBe(1695);
            expect(getVideoCost('seedance-2-6-flash', {})).toBe(138);
            expect(VIDEO_MODELS['seedance-2-6-flash'].resolutions).toEqual(['720p', '1080p']);
            expect(getVideoDurationRange('seedance-2-6-flash')).toEqual({ min: 4, max: 30, default: 5 });
            expect(isValidVideoDuration('seedance-2-6-flash', 3)).toBe(false);
            expect(isValidVideoDuration('seedance-2-6-flash', 31)).toBe(false);
            expect(isValidVideoDuration('seedance-2-6-flash', -1)).toBe(false);
        });

        it('prices MAGI-2 at 17.6 credits per second of 1080p output, whatever it is sent (2026-12-24)', () => {
            // docs/model-api-references/magi-2.md: 17.6 credits/s on all three endpoints, "audio
            // included; reference images, videos and audio do not add to the price"; 4–30 s.
            for (let seconds = 4; seconds <= 30; seconds += 1) {
                expect(getVideoCost('magi-2', { resolution: '1080p', durationSeconds: seconds })).toBe(Math.ceil((176 * seconds) / 10));
            }
            const run = { resolution: '1080p', durationSeconds: 5 };
            expect(getVideoCost('magi-2', run)).toBe(88);
            expect(getVideoCost('magi-2', { ...run, sound: true, hasReferenceVideo: true, hasReferenceImage: true, hasReusableReference: true })).toBe(88);
            expect(getVideoCost('magi-2', {})).toBe(88);
            expect(VIDEO_MODELS['magi-2'].resolutions).toEqual(['1080p']);
            expect(getVideoDurationRange('magi-2')).toEqual({ min: 4, max: 30, default: 5 });
            expect(isValidVideoDuration('magi-2', 3)).toBe(false);
            expect(isValidVideoDuration('magi-2', 31)).toBe(false);
        });
    });

    describe('video duration metadata', () => {
        it('exposes the Kling single-shot range and default duration', () => {
            expect(getVideoDurationRange('kling-3.0-video')).toEqual({ min: 3, max: 15, default: 5 });
            expect(getDefaultVideoDuration('kling-3.0-video')).toBe(5);
        });

        it('exposes the Seedance 2 single-shot range and default duration', () => {
            expect(getVideoDurationRange('seedance-2')).toEqual({ min: 4, max: 15, default: 15 });
            expect(getDefaultVideoDuration('seedance-2-fast')).toBe(15);
            expect(isValidVideoDuration('seedance-2', 16)).toBe(false);
        });

        it('exposes the Grok Imagine Video duration range and default duration', () => {
            expect(getVideoDurationRange('grok-imagine-video')).toEqual({ min: 6, max: 30, default: 6 });
            expect(getDefaultVideoDuration('grok-imagine-video')).toBe(6);
            expect(isValidVideoDuration('grok-imagine-video', 31)).toBe(false);
        });
    });

    describe('getVoiceoverCost', () => {
        it('turbo rounds up character-based cost', () => {
            expect(getVoiceoverCost('text-to-speech-turbo-2-5', { text: 'a'.repeat(1001) })).toBe(7);
        });

        it('multilingual uses its higher per-1k rate', () => {
            expect(getVoiceoverCost('text-to-speech-multilingual-v2', { text: 'a'.repeat(1000) })).toBe(12);
        });

        // docs/model-api-references/elevenlabs/text-to-speech-v4.md: billed by the characters sent.
        it('prices v4 by its characters, and a whole price stays whole', () => {
            expect(getVoiceoverCost('text-to-speech-v4', { text: 'a'.repeat(60) })).toBe(1);
            expect(getVoiceoverCost('text-to-speech-v4', { text: 'a'.repeat(90) })).toBe(2);
            // 625 x 11.2 / 1000 is 7, which floating point may land a hair above.
            expect(getVoiceoverCost('text-to-speech-v4', { text: 'a'.repeat(625) })).toBe(7);
            expect(getVoiceoverCost('text-to-speech-v4', { text: 'a'.repeat(626) })).toBe(8);
        });

        it('dialogue sums turn text only', () => {
            expect(getVoiceoverCost('text-to-dialogue-v3', {
                dialogueTurns: [
                    { text: 'Hello there' },
                    { text: 'General Kenobi' },
                ],
            })).toBe(1);
        });
    });

    describe('getSoundEffectCost', () => {
        it('rounds up per-minute SFX pricing', () => {
            expect(getSoundEffectCost('sound-effect-v2', 5)).toBe(2);
        });

        // docs/model-api-references/suno-sounds.md: 2.5 credits a request.
        it('prices a Suno sound the same however long it is', () => {
            expect([1, 5, 60].map((seconds) => getSoundEffectCost('suno-sounds', seconds))).toEqual([3, 3, 3]);
        });
    });
});

describe('Model Type Checks', () => {
    it('identifies image models correctly', () => {
        expect(isImageModel('nano-banana-2-lite')).toBe(true);
        expect(isImageModel('nano-banana-2')).toBe(true);
        expect(isImageModel('nano-banana-pro')).toBe(true);
        expect(isImageModel('gpt-image-2')).toBe(true);
        expect(isImageModel('gpt-image-2.5-flare')).toBe(true);
        expect(isImageModel('gpt-image-2.5-sunburst')).toBe(true);
        expect(isImageModel('seedream-5-pro')).toBe(true);
        expect(isImageModel('flux-2-pro')).toBe(true);
        expect(isImageModel('z-image')).toBe(true);
        expect(isImageModel('grok-imagine-image')).toBe(true);
        expect(isImageModel('kling-2.6')).toBe(false);
    });

    it('identifies motion models correctly', () => {
        expect(isMotionModel('kling-2.6')).toBe(true);
        expect(isMotionModel('kling-3.0')).toBe(true);
        expect(isMotionModel('nano-banana-2')).toBe(false);
    });

    it('identifies audio models correctly', () => {
        expect(isAudioModel('text-to-speech-turbo-2-5')).toBe(true);
        expect(isAudioModel('elevenlabs/text-to-dialogue-v3')).toBe(true);
        expect(['text-to-speech-v4', 'elevenlabs/text-to-speech-v4', 'suno-sounds', 'ai-music-api/sounds'].every(isAudioModel)).toBe(true);
        expect(isAudioModel('kling-3.0/video')).toBe(false);
    });

    it('tells voiceover models from sound-effect models, by app or provider id', () => {
        expect(isVoiceoverModel('text-to-speech-turbo-2-5')).toBe(true);
        expect(isVoiceoverModel('elevenlabs/text-to-speech-multilingual-v2')).toBe(true);
        expect(isVoiceoverModel('elevenlabs/text-to-dialogue-v3')).toBe(true);
        expect(isVoiceoverModel('sound-effect-v2')).toBe(false);
        expect(isVoiceoverModel('elevenlabs/sound-effect-v2')).toBe(false);

        expect(isVoiceoverModel('elevenlabs/text-to-speech-v4')).toBe(true);
        expect(isVoiceoverModel('ai-music-api/sounds')).toBe(false);
        expect(isSoundEffectModel('ai-music-api/sounds')).toBe(true);
        expect(isSoundEffectModel('sound-effect-v2')).toBe(true);
        expect(isSoundEffectModel('elevenlabs/sound-effect-v2')).toBe(true);
        expect(isSoundEffectModel('text-to-dialogue-v3')).toBe(false);
        expect(isSoundEffectModel('elevenlabs/text-to-speech-turbo-2-5')).toBe(false);

        expect(isVoiceoverModel('kling-3.0/video')).toBe(false);
        expect(isSoundEffectModel('kling-3.0/video')).toBe(false);
    });

    it('identifies video models correctly', () => {
        expect(isVideoModel('grok-imagine-video')).toBe(true);
        expect(isVideoModel('seedance-2-mini')).toBe(true);
        expect(isVideoModel('kling-3.0-turbo')).toBe(true);
        expect(isVideoModel('wan-2.7')).toBe(true);
        expect(isVideoModel('hailuo-2.3')).toBe(true);
        expect(isVideoModel('grok-imagine-image')).toBe(false);
    });
});
