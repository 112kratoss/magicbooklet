/**
 * Centralized Model & Pricing Configuration.
 *
 * Single source of truth for all AI model definitions, pricing,
 * and constraints used across both backend API routes and frontend pages.
 */

// ─── Motion Models (Kling) ────────────────────────────────────────────────────

export const MOTION_MODELS = {
    'kling-2.6': {
        id: 'kling-2.6' as const,
        displayName: 'Kling 2.6',
        description: 'Reliable motion transfer with smooth character animation',
        badge: 'Stable',
        badgeColor: 'from-sky-500 to-blue-500',
        apiModelId: 'kling-2.6/motion-control',
        maxDuration: 30,
        characterOrientations: ['video', 'image'] as const,
        resolutions: ['720p', '1080p'] as const,
        /**
         * Credits per second of output video. Kie raised both tiers after 2026-10-20 (12.6 /
         * 20.2, "about 10% below Kling's official pricing", re-read 2026-12-16).
         */
        pricing: {
            '720p': 12.6,
            '1080p': 20.2,
        },
    },
    'kling-3.0': {
        id: 'kling-3.0' as const,
        displayName: 'Kling 3.0',
        description: 'Latest model — enhanced fidelity and motion accuracy',
        badge: 'New',
        badgeColor: 'from-[#ff7a59] to-orange-500',
        apiModelId: 'kling-3.0/motion-control',
        maxDuration: 30,
        characterOrientations: ['video', 'image'] as const,
        resolutions: ['720p', '1080p'] as const,
        /** Credits per second of output; Kie's 22.7 / 30.2 since after 2026-10-20 (re-read 2026-12-16). */
        pricing: {
            '720p': 22.7,
            '1080p': 30.2,
        },
    },
} as const;

export type MotionModelId = keyof typeof MOTION_MODELS;

// ─── Image Models ─────────────────────────────────────────────────────────────

export const IMAGE_MODELS = {
    'nano-banana-2-lite': {
        id: 'nano-banana-2-lite' as const,
        displayName: 'Nano Banana 2 Lite',
        description: 'Fast 1K generation and edits for high-volume creative iteration',
        badge: 'Fast',
        badgeColor: 'from-cyan-500 to-blue-500',
        accentColor: 'blue',
        maxImages: 10,
        supportsGoogleSearch: false,
        supportsOutputFormat: false,
        aspectRatios: ['auto', '1:1', '1:4', '1:8', '2:3', '3:2', '3:4', '4:1', '4:3', '4:5', '5:4', '8:1', '9:16', '16:9', '21:9'] as const,
        resolutions: ['1K'] as const,
        outputFormats: ['jpg'] as const,
        pricing: {
            '1K': 4,
            '2K': 4,
            '4K': 4,
        },
    },
    // docs/model-api-references/nano_banana2.0.md: `image_input` is maxItems 14 again (read
    // 2026-12-26; it was 10 on 2026-10-20), and `google_search` is gone from the input schema since
    // 2026-10-20, so there is no grounding to offer and no Google Search control to show.
    'nano-banana-2': {
        id: 'nano-banana-2' as const,
        displayName: 'Nano Banana 2.0',
        description: 'Versatile generation and multi-image edits up to 4K',
        badge: 'Recommended',
        badgeColor: 'from-blue-500 to-cyan-500',
        accentColor: 'blue',
        maxImages: 14,
        supportsGoogleSearch: false,
        supportsOutputFormat: true,
        aspectRatios: ['auto', '1:1', '1:4', '1:8', '2:3', '3:2', '3:4', '4:1', '4:3', '4:5', '5:4', '8:1', '9:16', '16:9', '21:9'] as const,
        resolutions: ['1K', '2K', '4K'] as const,
        outputFormats: ['jpg', 'png'] as const,
        pricing: {
            '1K': 8,
            '2K': 12,
            '4K': 18,
        },
    },
    'nano-banana-pro': {
        id: 'nano-banana-pro' as const,
        displayName: 'Nano Banana Pro',
        description: 'High-fidelity generation with multi-image reference',
        badge: 'Pro',
        badgeColor: 'from-sky-500 to-blue-500',
        accentColor: 'blue',
        maxImages: 8,
        supportsGoogleSearch: false,
        supportsOutputFormat: true,
        aspectRatios: ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9', 'auto'] as const,
        resolutions: ['1K', '2K', '4K'] as const,
        outputFormats: ['jpg', 'png'] as const,
        pricing: {
            '1K': 18,
            '2K': 18,
            '4K': 24,
        },
    },
    'gpt-image-2': {
        id: 'gpt-image-2' as const,
        displayName: 'GPT Image 2',
        description: 'ChatGPT image generation with fast, high-quality edits',
        badge: 'New',
        badgeColor: 'from-amber-500 to-orange-500',
        accentColor: 'amber',
        maxImages: 16,
        supportsGoogleSearch: false,
        supportsOutputFormat: false,
        // 2:1, 1:2, 3:1, 1:3 and 9:21 added 2026-12-16 with Kie's resolution rules for them
        // (docs/model-api-references/kie-resolution-rules-2026-12-16.md).
        aspectRatios: ['auto', '1:1', '5:4', '9:16', '21:9', '16:9', '4:3', '3:2', '4:5', '3:4', '2:3', '2:1', '1:2', '3:1', '1:3', '9:21'] as const,
        resolutions: ['1K', '2K', '4K'] as const,
        outputFormats: ['jpg'] as const,
        pricing: {
            '1K': 6,
            '2K': 10,
            '4K': 16,
        },
    },
    'seedream-5-pro': {
        id: 'seedream-5-pro' as const,
        displayName: 'Seedream 5 Pro',
        description: 'Production-ready portraits, products, typography, and precise edits',
        badge: 'Creator',
        badgeColor: 'from-blue-500 to-indigo-500',
        accentColor: 'blue',
        maxImages: 10,
        supportsGoogleSearch: false,
        supportsOutputFormat: true,
        aspectRatios: ['1:1', '4:3', '3:4', '16:9', '9:16', '2:3', '3:2', '21:9'] as const,
        resolutions: ['1K', '2K'] as const,
        outputFormats: ['jpg', 'png'] as const,
        pricing: {
            '1K': 7,
            '2K': 14,
            '4K': 14,
        },
        additionalReferenceCredit: 0.5,
    },
    'seedream-5-lite': {
        id: 'seedream-5-lite' as const,
        displayName: 'Seedream 5 Lite',
        description: 'Fast, low-cost generation and multi-image editing up to 3K',
        badge: 'Value',
        badgeColor: 'from-cyan-500 to-blue-500',
        accentColor: 'blue',
        maxImages: 14,
        supportsGoogleSearch: false,
        supportsOutputFormat: true,
        aspectRatios: ['1:1', '4:3', '3:4', '16:9', '9:16', '2:3', '3:2', '21:9'] as const,
        resolutions: ['2K', '3K'] as const,
        outputFormats: ['jpg', 'png'] as const,
        pricing: { '2K': 5.5, '3K': 5.5 },
    },
    'wan-2.7-image': {
        id: 'wan-2.7-image' as const,
        displayName: 'Wan 2.7 Image',
        description: 'Affordable text generation and editing with up to nine references',
        badge: 'Value',
        badgeColor: 'from-emerald-500 to-cyan-500',
        accentColor: 'blue',
        maxImages: 9,
        supportsGoogleSearch: false,
        supportsOutputFormat: false,
        aspectRatios: ['auto'] as const,
        resolutions: ['1K', '2K'] as const,
        outputFormats: ['jpg'] as const,
        pricing: { '1K': 4.8, '2K': 4.8 },
    },
    'wan-2.7-image-pro': {
        id: 'wan-2.7-image-pro' as const,
        displayName: 'Wan 2.7 Image Pro',
        description: 'High-fidelity Wan generation and editing with optional 4K output',
        badge: 'Pro',
        badgeColor: 'from-blue-500 to-indigo-500',
        accentColor: 'blue',
        maxImages: 9,
        supportsGoogleSearch: false,
        supportsOutputFormat: false,
        aspectRatios: ['auto'] as const,
        resolutions: ['1K', '2K', '4K'] as const,
        outputFormats: ['jpg'] as const,
        pricing: { '1K': 12, '2K': 12, '4K': 12 },
    },
    // Imagen 4 family: retired (RETIRED_MODEL_IDS in generation-model-catalog.ts),
    // so no catalog offers it and no start holds credits for it. Google sunset the
    // upstream Imagen API on 2026-08-17 and live Kie probes failed with provider
    // 500s (task ids in the changeNote of release imagen-family-disable-20260824,
    // which published the three with both platforms off). Kept here for old runs,
    // their prices and a clean re-enable if Kie restores fulfillment.
    'imagen-4-fast': {
        id: 'imagen-4-fast' as const,
        displayName: 'Imagen 4 Fast',
        description: 'Fast Google image generation for polished everyday creative',
        badge: 'Fast',
        badgeColor: 'from-cyan-500 to-blue-500',
        accentColor: 'blue',
        maxImages: 0,
        supportsGoogleSearch: false,
        supportsOutputFormat: false,
        aspectRatios: ['auto', '1:1', '16:9', '9:16', '3:4', '4:3'] as const,
        resolutions: ['1K'] as const,
        outputFormats: ['jpg'] as const,
        pricing: { '1K': 4 },
    },
    'imagen-4': {
        id: 'imagen-4' as const,
        displayName: 'Imagen 4',
        description: 'Balanced Google image generation with stronger detail and typography',
        badge: 'Quality',
        badgeColor: 'from-blue-500 to-indigo-500',
        accentColor: 'blue',
        maxImages: 0,
        supportsGoogleSearch: false,
        supportsOutputFormat: false,
        aspectRatios: ['auto', '1:1', '16:9', '9:16', '3:4', '4:3'] as const,
        resolutions: ['1K'] as const,
        outputFormats: ['jpg'] as const,
        pricing: { '1K': 8 },
    },
    'imagen-4-ultra': {
        id: 'imagen-4-ultra' as const,
        displayName: 'Imagen 4 Ultra',
        description: 'Highest-quality Imagen 4 output for final production assets',
        badge: 'Ultra',
        badgeColor: 'from-violet-500 to-fuchsia-500',
        accentColor: 'blue',
        maxImages: 0,
        supportsGoogleSearch: false,
        supportsOutputFormat: false,
        aspectRatios: ['auto', '1:1', '16:9', '9:16', '3:4', '4:3'] as const,
        resolutions: ['1K'] as const,
        outputFormats: ['jpg'] as const,
        pricing: { '1K': 12 },
    },
    'ideogram-v3': {
        id: 'ideogram-v3' as const,
        displayName: 'Ideogram V3',
        description: 'Strong typography, logos, posters, and single-image remixing',
        badge: 'Design',
        badgeColor: 'from-fuchsia-500 to-violet-500',
        accentColor: 'amber',
        maxImages: 1,
        supportsGoogleSearch: false,
        supportsOutputFormat: false,
        aspectRatios: ['1:1', '4:3', '3:4', '16:9', '9:16'] as const,
        resolutions: ['1K'] as const,
        outputFormats: ['jpg'] as const,
        qualityModes: ['turbo', 'balanced', 'quality'] as const,
        qualityPricing: { turbo: 3.5, balanced: 7, quality: 10 },
    },
    'flux-2-pro': {
        id: 'flux-2-pro' as const,
        displayName: 'FLUX.2 Pro',
        description: 'Photoreal product work with strong multi-reference consistency',
        badge: 'Studio',
        badgeColor: 'from-sky-500 to-cyan-500',
        accentColor: 'blue',
        maxImages: 8,
        supportsGoogleSearch: false,
        supportsOutputFormat: false,
        aspectRatios: ['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3'] as const,
        resolutions: ['1K', '2K'] as const,
        outputFormats: ['jpg'] as const,
        pricing: {
            '1K': 5,
            '2K': 7,
            '4K': 7,
        },
    },
    'z-image': {
        id: 'z-image' as const,
        displayName: 'Z-Image',
        description: 'Low-cost photoreal generation for drafts and rapid exploration',
        badge: 'Economy',
        badgeColor: 'from-emerald-500 to-cyan-500',
        accentColor: 'blue',
        maxImages: 0,
        supportsGoogleSearch: false,
        supportsOutputFormat: false,
        aspectRatios: ['1:1', '4:3', '3:4', '16:9', '9:16'] as const,
        resolutions: ['1K'] as const,
        outputFormats: ['jpg'] as const,
        pricing: {
            '1K': 1,
            '2K': 1,
            '4K': 1,
        },
    },
    'grok-imagine-image': {
        id: 'grok-imagine-image' as const,
        displayName: 'Grok Imagine',
        description: 'xAI image generation and edits with multi-output results',
        badge: 'New',
        badgeColor: 'from-amber-500 to-orange-500',
        accentColor: 'amber',
        maxImages: 1,
        supportsGoogleSearch: false,
        supportsOutputFormat: false,
        aspectRatios: ['3:2', '2:3', '1:1', '9:16', '16:9'] as const,
        resolutions: ['1K'] as const,
        outputFormats: ['jpg'] as const,
        pricing: {
            '1K': 4,
            '2K': 4,
            '4K': 4,
        },
        qualityPricing: {
            standard: 4,
            quality: 5,
            imageToImage: 4,
        },
        qualityModes: ['standard', 'quality'] as const,
    },
    'grok-imagine-image-2': {
        id: 'grok-imagine-image-2' as const,
        displayName: 'Grok Imagine 2.0',
        description: 'Newer xAI generation with sharper prompt adherence',
        badge: 'New',
        badgeColor: 'from-amber-500 to-orange-500',
        accentColor: 'amber',
        // Text-to-image only: the provider's image-edit variant keys off a prior Kie task id
        // rather than an uploaded image, so there is no reference mode to expose.
        maxImages: 0,
        supportsGoogleSearch: false,
        supportsOutputFormat: false,
        aspectRatios: ['1:1', '2:3', '3:2', '16:9', '9:16'] as const,
        resolutions: ['1K'] as const,
        outputFormats: ['jpg'] as const,
        pricing: {
            '1K': 4,
            '2K': 4,
            '4K': 4,
        },
    },
    'qwen3': {
        id: 'qwen3' as const,
        displayName: 'Qwen Image 3.0',
        description: 'Low-cost generation and editing at a flat 1K/2K rate',
        badge: 'Value',
        badgeColor: 'from-emerald-500 to-teal-500',
        accentColor: 'blue',
        maxImages: 3,
        supportsGoogleSearch: false,
        supportsOutputFormat: true,
        aspectRatios: ['1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '21:9'] as const,
        resolutions: ['1K', '2K'] as const,
        outputFormats: ['jpg', 'png'] as const,
        pricing: {
            '1K': 4.8,
            '2K': 4.8,
            '4K': 4.8,
        },
        additionalReferenceCredit: 0.5,
        // Qwen bills every input image, unlike Seedream which lets the first one through free.
        referenceCreditIncludesFirst: true,
    },
    'qwen3-pro': {
        id: 'qwen3-pro' as const,
        displayName: 'Qwen Image 3.0 Pro',
        description: 'Higher-fidelity Qwen tier with 2K output',
        badge: 'Pro',
        badgeColor: 'from-teal-500 to-cyan-500',
        accentColor: 'blue',
        maxImages: 3,
        supportsGoogleSearch: false,
        supportsOutputFormat: true,
        aspectRatios: ['1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '21:9'] as const,
        resolutions: ['1K', '2K'] as const,
        outputFormats: ['jpg', 'png'] as const,
        pricing: {
            '1K': 6.4,
            '2K': 12,
            '4K': 12,
        },
        additionalReferenceCredit: 0.5,
        referenceCreditIncludesFirst: true,
    },
    'ideogram-character': {
        id: 'ideogram-character' as const,
        displayName: 'Ideogram Character',
        description: 'Keeps one character consistent across every shot',
        badge: 'Character',
        badgeColor: 'from-fuchsia-500 to-violet-500',
        accentColor: 'amber',
        maxImages: 1,
        supportsGoogleSearch: false,
        supportsOutputFormat: false,
        aspectRatios: ['1:1', '4:3', '3:4', '16:9', '9:16'] as const,
        resolutions: ['1K'] as const,
        outputFormats: ['jpg'] as const,
        qualityModes: ['turbo', 'balanced', 'quality'] as const,
        qualityPricing: { turbo: 12, balanced: 18, quality: 24 },
        /** The provider requires at least one character reference; there is no text-only mode. */
        requiresReference: true,
    },
    // GPT Image 2.5 ships as two tiers on one request schema (kie.ai/gpt-image-2-5,
    // read 2026-09-11): Flare for fast, high-volume work and Sunburst for premium
    // polish. Kie prices both 6/10/16 credits, the same as GPT Image 2, which stays.
    'gpt-image-2.5-flare': {
        id: 'gpt-image-2.5-flare' as const,
        displayName: 'GPT Image 2.5 Flare',
        description: 'Fast GPT Image 2.5 tier for high-volume generation and edits',
        badge: 'New',
        badgeColor: 'from-amber-500 to-orange-500',
        accentColor: 'amber',
        maxImages: 16,
        supportsGoogleSearch: false,
        supportsOutputFormat: false,
        aspectRatios: ['auto', '1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '21:9', '27:16', '16:27', '9:8', '8:9'] as const,
        resolutions: ['1K', '2K', '4K'] as const,
        outputFormats: ['jpg'] as const,
        pricing: {
            '1K': 6,
            '2K': 10,
            '4K': 16,
        },
    },
    'gpt-image-2.5-sunburst': {
        id: 'gpt-image-2.5-sunburst' as const,
        displayName: 'GPT Image 2.5 Sunburst',
        description: 'Premium GPT Image 2.5 tier for polished, campaign-ready images and edits',
        badge: 'Pro',
        badgeColor: 'from-orange-500 to-rose-500',
        accentColor: 'amber',
        maxImages: 16,
        supportsGoogleSearch: false,
        supportsOutputFormat: false,
        aspectRatios: ['auto', '1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '21:9', '27:16', '16:27', '9:8', '8:9'] as const,
        resolutions: ['1K', '2K', '4K'] as const,
        outputFormats: ['jpg'] as const,
        pricing: {
            '1K': 6,
            '2K': 10,
            '4K': 16,
        },
    },
    // docs/model-api-references/seedream-5-flash.md: one flat price at 1K and 2K, no
    // per-reference charge; the spec's 1.5K is left out (not an ImageResolution).
    'seedream-5-flash': {
        id: 'seedream-5-flash' as const,
        displayName: 'Seedream 5 Flash',
        description: 'Fastest Seedream tier: generation and multi-image editing at one flat price',
        badge: 'Value',
        badgeColor: 'from-cyan-500 to-sky-500',
        accentColor: 'blue',
        maxImages: 10,
        supportsGoogleSearch: false,
        supportsOutputFormat: true,
        aspectRatios: ['1:1', '4:3', '3:4', '16:9', '9:16', '2:3', '3:2', '21:9'] as const,
        resolutions: ['1K', '2K'] as const,
        outputFormats: ['jpg', 'png'] as const,
        pricing: {
            '1K': 3.24,
            '2K': 3.24,
        },
    },
    // docs/model-api-references/qwen-image-2-1.md: priced by resolution, no per-reference
    // charge (Qwen 3 bills 0.5 per input image; 2.1's page states none).
    'qwen-image-2.1': {
        id: 'qwen-image-2.1' as const,
        displayName: 'Qwen Image 2.1',
        description: 'Low-cost Qwen generation and editing with 2K output',
        badge: 'Value',
        badgeColor: 'from-emerald-500 to-teal-500',
        accentColor: 'blue',
        maxImages: 10,
        supportsGoogleSearch: false,
        supportsOutputFormat: true,
        aspectRatios: ['1:1', '4:3', '3:4', '3:2', '2:3', '16:9', '9:16', '21:9', '9:21'] as const,
        resolutions: ['1K', '2K'] as const,
        outputFormats: ['jpg', 'png'] as const,
        pricing: {
            '1K': 4,
            '2K': 8,
        },
    },
    // docs/model-api-references/nano-banana-2-1.md (read 2026-11-05): Nano Banana 2's body
    // field for field under its own id, at Kie's listed 4/6/9; "below official pricing" is
    // Kie's standing rate against Google's API, not a dated offer.
    'nano-banana-2.1': {
        id: 'nano-banana-2.1' as const,
        displayName: 'Nano Banana 2.1',
        description: 'Newest Nano Banana: generation and multi-image edits up to 4K at a lower price',
        badge: 'New',
        badgeColor: 'from-blue-500 to-cyan-500',
        accentColor: 'blue',
        maxImages: 10,
        supportsGoogleSearch: false,
        supportsOutputFormat: true,
        aspectRatios: ['auto', '1:1', '1:4', '1:8', '2:3', '3:2', '3:4', '4:1', '4:3', '4:5', '5:4', '8:1', '9:16', '16:9', '21:9'] as const,
        resolutions: ['1K', '2K', '4K'] as const,
        outputFormats: ['jpg', 'png'] as const,
        pricing: {
            '1K': 4,
            '2K': 6,
            '4K': 9,
        },
    },
    // docs/model-api-references/flux-3-klein.md (read 2026-11-05): 1.6 / 2.5 / 6.5 credits a
    // picture, references free. A run is charged whole credits, so people pay 2 / 3 / 7. The
    // edit endpoint's `auto` ratio is not offered: the text endpoint has none.
    'flux-3-klein': {
        id: 'flux-3-klein' as const,
        displayName: 'FLUX.3 Klein',
        description: 'Fast, low-cost FLUX generation and edits with up to ten references, up to 4K',
        badge: 'Value',
        badgeColor: 'from-sky-500 to-cyan-500',
        accentColor: 'blue',
        maxImages: 10,
        supportsGoogleSearch: false,
        supportsOutputFormat: false,
        aspectRatios: ['1:1', '4:3', '3:4', '3:2', '2:3', '16:9', '9:16', '21:9', '9:21'] as const,
        resolutions: ['1K', '2K', '4K'] as const,
        outputFormats: ['jpg'] as const,
        pricing: {
            '1K': 1.6,
            '2K': 2.5,
            '4K': 6.5,
        },
    },
    // docs/model-api-references/seedream-5-5.md (read 2026-11-14): Seedream 5 Flash's body plus
    // an unsent `background`, at Kie's standing 3.6 / 6.3, and 1.44 for every input picture, the
    // first included. The spec's 1.5K is left out (not an ImageResolution; 1K's price).
    'seedream-5.5': {
        id: 'seedream-5.5' as const,
        displayName: 'Seedream 5.5',
        description: 'Newest Seedream: realistic textures and dense small text, with edits from up to ten pictures',
        badge: 'New',
        badgeColor: 'from-blue-500 to-indigo-500',
        accentColor: 'blue',
        maxImages: 10,
        supportsGoogleSearch: false,
        supportsOutputFormat: true,
        aspectRatios: ['1:1', '4:3', '3:4', '16:9', '9:16', '2:3', '3:2', '21:9'] as const,
        // 3K (14.2 credits) was added on Kie after 2026-11-14 (market page re-read 2026-12-16);
        // 1.5K costs what 1K costs and is not an ImageResolution, so it stays out.
        resolutions: ['1K', '2K', '3K'] as const,
        outputFormats: ['jpg', 'png'] as const,
        pricing: {
            '1K': 3.6,
            '2K': 6.3,
            '3K': 14.2,
        },
        additionalReferenceCredit: 1.44,
        referenceCreditIncludesFirst: true,
    },
    // docs/model-api-references/gpt-image-2-6.md (read 2026-11-14): the Economy endpoints, the
    // only GPT Image 2.6 tier with a price per picture (Flare and Sunburst bill tokens). 1K only,
    // a flat 5 credits, with no `resolution` field to send.
    'gpt-image-2.6': {
        id: 'gpt-image-2.6' as const,
        displayName: 'GPT Image 2.6',
        description: 'Newest GPT Image at 1K: generation and edits with up to sixteen references',
        badge: 'New',
        badgeColor: 'from-amber-500 to-orange-500',
        accentColor: 'amber',
        maxImages: 16,
        supportsGoogleSearch: false,
        supportsOutputFormat: false,
        aspectRatios: ['auto', '1:1', '16:9', '9:16', '3:2', '2:3', '21:9', '4:3'] as const,
        resolutions: ['1K'] as const,
        outputFormats: ['jpg'] as const,
        pricing: {
            '1K': 5,
        },
    },
    // docs/model-api-references/minimax-h3-image.md (read 2026-11-14): 1.8 credits a picture at
    // 1K and 2K, 5.5 at 4K, and 0.5 for every input picture, the first included; Kie's own
    // prompt rewrite on. Width and height are not offered.
    'minimax-h3-image': {
        id: 'minimax-h3-image' as const,
        displayName: 'MiniMax H3 Image',
        description: 'Low-cost MiniMax generation and edits from up to sixteen pictures, up to 4K',
        badge: 'New',
        badgeColor: 'from-sky-500 to-indigo-500',
        accentColor: 'blue',
        maxImages: 16,
        supportsGoogleSearch: false,
        supportsOutputFormat: true,
        aspectRatios: ['auto', '1:1', '5:4', '4:3', '3:2', '16:9', '21:9', '4:5', '3:4', '2:3', '9:16'] as const,
        resolutions: ['1K', '2K', '4K'] as const,
        outputFormats: ['jpg', 'png'] as const,
        pricing: {
            '1K': 1.8,
            '2K': 1.8,
            '4K': 5.5,
        },
        additionalReferenceCredit: 0.5,
        referenceCreditIncludesFirst: true,
    },
    // docs/model-api-references/nano-banana-3.md (read 2026-12-12): Nano Banana 2.1's fields
    // under its own id, 14 references, at Kie's standing 4 / 6 / 9. 8K (18) is left out until an
    // 8K picture has been through the import and the previews.
    'nano-banana-3': {
        id: 'nano-banana-3' as const,
        displayName: 'Nano Banana 3',
        description: 'Newest Nano Banana: generation and edits from up to fourteen pictures, up to 4K',
        badge: 'New',
        badgeColor: 'from-blue-500 to-cyan-500',
        accentColor: 'blue',
        maxImages: 14,
        supportsGoogleSearch: false,
        supportsOutputFormat: true,
        aspectRatios: ['auto', '1:1', '1:4', '1:8', '2:3', '3:2', '3:4', '4:1', '4:3', '4:5', '5:4', '8:1', '9:16', '16:9', '21:9'] as const,
        resolutions: ['1K', '2K', '4K'] as const,
        outputFormats: ['jpg', 'png'] as const,
        pricing: {
            '1K': 4,
            '2K': 6,
            '4K': 9,
        },
    },
    // docs/model-api-references/kling-4-0-image.md (read 2026-12-12): 11.3 credits a picture at
    // 2K and 17 at 4K, and 0.5 for every reference picture, the first included. A run is charged
    // whole credits. 8K is left out for Nano Banana 3's reason.
    'kling-4.0-image': {
        id: 'kling-4.0-image' as const,
        displayName: 'Kling Image 4.0',
        description: 'Kling stills at 2K or 4K from text or up to ten reference pictures',
        badge: 'New',
        badgeColor: 'from-emerald-500 to-teal-500',
        accentColor: 'blue',
        maxImages: 10,
        supportsGoogleSearch: false,
        supportsOutputFormat: false,
        aspectRatios: ['auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9'] as const,
        resolutions: ['2K', '4K'] as const,
        outputFormats: ['jpg'] as const,
        pricing: {
            '2K': 11.3,
            '4K': 17,
        },
        additionalReferenceCredit: 0.5,
        referenceCreditIncludesFirst: true,
    },
    // docs/model-api-references/ideogram-4-6-dev.md (read 2026-12-19): text on
    // ideogram/v4-6-dev-text-to-image, an edit on ideogram/v4-6-dev-edit, which takes the first
    // picture as `image_url` and up to four more as `reference_image_urls`. Billed per picture by
    // its output size: 5 credits up to 2048×2048 pixels, 10 above. The size always goes as a custom
    // width and height for the ratio and tier (IDEOGRAM_4_6_IMAGE_SIZES), so the quote is the bill;
    // Kie's `auto` is not offered, since an edit's `auto` takes the source picture's size, and with
    // it the price tier, which the quote cannot measure.
    'ideogram-4.6-dev': {
        id: 'ideogram-4.6-dev' as const,
        displayName: 'Ideogram 4.6 Dev',
        description: 'Ideogram 4.6 type and design at 2K or 4K, from text or an edit of up to five pictures',
        badge: 'Design',
        badgeColor: 'from-fuchsia-500 to-violet-500',
        accentColor: 'amber',
        maxImages: 5,
        supportsGoogleSearch: false,
        supportsOutputFormat: false,
        aspectRatios: ['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3'] as const,
        resolutions: ['2K', '4K'] as const,
        outputFormats: ['jpg'] as const,
        pricing: {
            '2K': 5,
            '4K': 10,
        },
    },
    // docs/model-api-references/muse-image-2-0.md (read 2026-12-26): Meta's Muse Image 2.0 on
    // muse/image-2-0, one id for text, an edit and a mix of up to ten pictures, which the prompt
    // reads as @Image1 … in the order sent (the start rewrites each picture's @name to its place).
    // One credit a picture at 1K or 2K. `auto` lets the model pick the shape, where `resolution`
    // "has no effect", so it is offered at 1K alone (getImageResolutionOptions). `image_size` is
    // not offered.
    'muse-image-2.0': {
        id: 'muse-image-2.0' as const,
        displayName: 'Muse Image 2.0',
        description: 'Meta’s Muse Image 2.0 from text, or an edit or mix of up to ten pictures, with clean lettering, up to 2K',
        badge: 'New',
        badgeColor: 'from-emerald-500 to-teal-500',
        accentColor: 'blue',
        maxImages: 10,
        supportsGoogleSearch: false,
        supportsOutputFormat: true,
        aspectRatios: ['auto', '1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9', '1:4', '4:1'] as const,
        resolutions: ['1K', '2K'] as const,
        outputFormats: ['jpg', 'png'] as const,
        pricing: {
            '1K': 1,
            '2K': 1,
        },
    },
} as const;

/**
 * The width and height Ideogram 4.6 Dev is sent for each ratio and tier. Kie's custom size takes
 * each side from 256 to 4096 pixels in multiples of 32, and bills an output of at most 2048×2048
 * pixels at the 2K tier and anything larger at the 4K tier (docs/model-api-references/
 * ideogram-4-6-dev.md), so every 2K size here holds at most 4,194,304 pixels and every 4K size more.
 * 3:2 and 2:3 take the largest exact sizes in multiples of 32 under each tier's long side.
 */
export const IDEOGRAM_4_6_IMAGE_SIZES: Readonly<Record<
    (typeof IMAGE_MODELS)['ideogram-4.6-dev']['aspectRatios'][number],
    Readonly<Record<'2K' | '4K', { width: number; height: number }>>
>> = {
    '1:1': { '2K': { width: 2048, height: 2048 }, '4K': { width: 4096, height: 4096 } },
    '4:3': { '2K': { width: 2048, height: 1536 }, '4K': { width: 4096, height: 3072 } },
    '3:4': { '2K': { width: 1536, height: 2048 }, '4K': { width: 3072, height: 4096 } },
    '16:9': { '2K': { width: 2048, height: 1152 }, '4K': { width: 4096, height: 2304 } },
    '9:16': { '2K': { width: 1152, height: 2048 }, '4K': { width: 2304, height: 4096 } },
    '3:2': { '2K': { width: 2016, height: 1344 }, '4K': { width: 4032, height: 2688 } },
    '2:3': { '2K': { width: 1344, height: 2016 }, '4K': { width: 2688, height: 4032 } },
};

export type ImageModelId = keyof typeof IMAGE_MODELS;
export type ImageResolution = '1K' | '2K' | '3K' | '4K';
export type ImageOutputFormat = 'jpg' | 'png';
export type ImageQualityMode = 'standard' | 'turbo' | 'balanced' | 'quality';

const GPT_IMAGE_2_ONE_K_RESOLUTIONS = ['1K'] as const satisfies readonly ImageResolution[];
const GPT_IMAGE_2_SQUARE_RESOLUTIONS = ['1K', '2K'] as const satisfies readonly ImageResolution[];
const GPT_IMAGE_2_NO_2K_RESOLUTIONS = ['1K', '4K'] as const satisfies readonly ImageResolution[];
/**
 * Kie's GPT Image 2 pages (both endpoints, read 2026-12-16): "for 2K resolution, the
 * following aspect ratios are not supported: 5:4, 4:5, 3:1, 1:3, and 9:21. for 4K
 * resolution, the following aspect ratios are not supported: 3:1, 1:3, and 9:21." So 3:1,
 * 1:3 and 9:21 render at 1K only, and 5:4 and 4:5 at 1K or 4K. `auto` stays at 1K and 1:1
 * below 4K: the April pages said so ("otherwise, the task will fail to create") and the
 * current ones neither restate nor lift it. Offering a size Kie refuses creates a task Kie
 * then fails. Evidence: docs/model-api-references/kie-resolution-rules-2026-12-16.md.
 */
const GPT_IMAGE_2_ONE_K_ONLY_ASPECT_RATIOS: readonly string[] = ['auto', '3:1', '1:3', '9:21'];
const GPT_IMAGE_2_NO_2K_ASPECT_RATIOS: readonly string[] = ['5:4', '4:5'];

export const GPT_IMAGE_2_5_MODEL_IDS = ['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst'] as const;
export type GptImage25ModelId = typeof GPT_IMAGE_2_5_MODEL_IDS[number];

export function isGptImage25ModelId(modelId: string): modelId is GptImage25ModelId {
    return (GPT_IMAGE_2_5_MODEL_IDS as readonly string[]).includes(modelId);
}

const GPT_IMAGE_2_5_ONE_K_RESOLUTIONS = ['1K'] as const satisfies readonly ImageResolution[];
const GPT_IMAGE_2_5_SQUARE_RESOLUTIONS = ['1K', '2K'] as const satisfies readonly ImageResolution[];
/** The four ratios Kie's spec names as 1K-only, plus `auto` (see below). */
const GPT_IMAGE_2_5_ONE_K_ONLY_ASPECT_RATIOS: readonly string[] = ['auto', '27:16', '16:27', '9:8', '8:9'];

/**
 * The resolutions Kie can render for GPT Image 2.5 at a given aspect ratio — both tiers
 * share one schema. The create pages, the start-path check in generation-services and the
 * catalog's quote rules (generation-model-runtime) all derive from this one function.
 *
 * Kie's spec (docs.kie.ai/market/gpt/gpt-image-2-5-*.md, read 2026-09-11): "The 27:16,
 * 16:27, 9:8 and 8:9 aspect ratios support 1K only. 2K and 4K are available for other
 * aspect ratios." GPT Image 2's spec also capped `auto` at 1K and 1:1 at 2K (the
 * GPT_IMAGE_2_* constants above), and the 2.5 spec says nothing about either, so both caps
 * carry over until a real run shows 2.5 renders them larger. The asymmetry decides it: an
 * uncapped combination Kie cannot render fails at task creation, while an extra cap only
 * hides a tier, and a catalog release can lift it.
 */
export function getGptImage25ResolutionOptions(aspectRatio: string): readonly ImageResolution[] {
    if (GPT_IMAGE_2_5_ONE_K_ONLY_ASPECT_RATIOS.includes(aspectRatio)) {
        return GPT_IMAGE_2_5_ONE_K_RESOLUTIONS;
    }
    if (aspectRatio === '1:1') {
        return GPT_IMAGE_2_5_SQUARE_RESOLUTIONS;
    }
    return IMAGE_MODELS['gpt-image-2.5-flare'].resolutions;
}

/**
 * Muse Image 2.0's sizes at a shape: with `aspect_ratio: auto` "`resolution` has no effect" and the
 * model picks the size (docs/model-api-references/muse-image-2-0.md), so 2K is offered on a named
 * shape only and nobody picks a size the picture may not have.
 */
const MUSE_IMAGE_AUTO_RESOLUTIONS = ['1K'] as const satisfies readonly ImageResolution[];

export function getImageResolutionOptions(
    modelId: ImageModelId,
    aspectRatio?: string
): readonly ImageResolution[] {
    const selectedAspectRatio = aspectRatio ?? IMAGE_MODELS[modelId].aspectRatios[0];

    if (modelId === 'grok-imagine-image') {
        return IMAGE_MODELS[modelId].resolutions;
    }

    if (isGptImage25ModelId(modelId)) {
        return getGptImage25ResolutionOptions(selectedAspectRatio);
    }

    if (modelId === 'muse-image-2.0' && selectedAspectRatio === 'auto') {
        return MUSE_IMAGE_AUTO_RESOLUTIONS;
    }

    if (modelId !== 'gpt-image-2') {
        return IMAGE_MODELS[modelId].resolutions;
    }

    if (GPT_IMAGE_2_ONE_K_ONLY_ASPECT_RATIOS.includes(selectedAspectRatio)) {
        return GPT_IMAGE_2_ONE_K_RESOLUTIONS;
    }

    if (GPT_IMAGE_2_NO_2K_ASPECT_RATIOS.includes(selectedAspectRatio)) {
        return GPT_IMAGE_2_NO_2K_RESOLUTIONS;
    }

    if (selectedAspectRatio === '1:1') {
        return GPT_IMAGE_2_SQUARE_RESOLUTIONS;
    }

    return IMAGE_MODELS[modelId].resolutions;
}

export function isValidImageResolution(
    modelId: ImageModelId,
    resolution: string,
    aspectRatio?: string
): resolution is ImageResolution {
    return getImageResolutionOptions(modelId, aspectRatio).includes(resolution as ImageResolution);
}

export function supportsImageResolutionControl(modelId: ImageModelId): boolean {
    return !['grok-imagine-image', 'ideogram-v3', 'imagen-4-fast', 'imagen-4', 'imagen-4-ultra'].includes(modelId);
}

export function isValidImageQualityMode(value: string): value is ImageQualityMode {
    return value === 'standard' || value === 'turbo' || value === 'balanced' || value === 'quality';
}

export function getImageQualityModes(modelId: ImageModelId): readonly ImageQualityMode[] {
    // Data-driven on purpose: the previous per-id list silently dropped
    // ideogram-character's declared modes, so its Speed selector never rendered.
    const model = IMAGE_MODELS[modelId];
    return 'qualityModes' in model ? model.qualityModes : [];
}

// ─── Video Models ─────────────────────────────────────────────────────────────

export const VIDEO_MODELS = {
    'kling-3.0-video': {
        id: 'kling-3.0-video' as const,
        displayName: 'Kling 3.0 Cinematic',
        description: 'Advanced video generation engine with single-shot and multi-shot support',
        provider: 'kling' as const,
        apiModelId: 'kling-3.0/video',
        enhancerModelId: 'kling-3.0/video',
        supportsMultiShot: true,
        supportsSound: true,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16', '1:1'] as const,
        durations: [5, 10] as const,
        singleShotDurationRange: {
            min: 3,
            max: 15,
            default: 5,
        } as const,
        resolutions: [] as const,
        modeOptions: [
            { value: 'std', label: 'Standard (720p)' },
            { value: 'pro', label: 'Pro (1080p, High Quality)' },
            { value: '4K', label: '4K' },
        ] as const,
        /**
         * Credits per second, keyed by mode + sound. Kie's market page, re-read 2026-12-16:
         * 720P (Standard) 15.1 / 22.7, 1080P (Pro) 20.2 / 30.2, "4K: 75.5 credits/s … with or
         * without audio" (the `4K` mode, added on Kie after 2026-10-20).
         */
        pricing: {
            std: { noSound: 15.1, withSound: 22.7 },
            pro: { noSound: 20.2, withSound: 30.2 },
            '4K': { noSound: 75.5, withSound: 75.5 },
        },
    },
    'kling-3.0-turbo': {
        id: 'kling-3.0-turbo' as const,
        displayName: 'Kling 3 Turbo',
        description: 'Fast Kling generation for text or a single animated start frame',
        provider: 'kling' as const,
        apiModelId: 'kling/v3-turbo-text-to-video',
        enhancerModelId: 'kling-3.0-video',
        supportsMultiShot: false,
        supportsSound: false,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16', '1:1'] as const,
        durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const,
        singleShotDurationRange: {
            min: 3,
            max: 15,
            default: 5,
        } as const,
        resolutions: ['720p', '1080p'] as const,
        modeOptions: [] as const,
        /** Credits per second; Kie's 20.2 / 25.2 since after 2026-10-20 (re-read 2026-12-16). */
        pricing: {
            '720p': 20.2,
            '1080p': 25.2,
        },
    },
    'seedance-1.5-pro': {
        id: 'seedance-1.5-pro' as const,
        displayName: 'Seedance 1.5 Pro',
        description: 'ByteDance video model with resolution, duration, and audio controls',
        provider: 'seedance' as const,
        apiModelId: 'bytedance/seedance-1.5-pro',
        enhancerModelId: 'seedance-1.5-pro',
        supportsMultiShot: false,
        supportsSound: true,
        supportsFixedLens: true,
        aspectRatios: ['1:1', '21:9', '4:3', '3:4', '16:9', '9:16'] as const,
        durations: [4, 8, 12] as const,
        modeOptions: [] as const,
        resolutions: ['480p', '720p', '1080p'] as const,
        // Kie prices this model per second (480p 1.75 / 3.5, 720p 3.5 / 7, 1080p 7.5 / 15
        // credits, no audio / with audio, re-read 2026-09-04); the table is those rates
        // multiplied out, so 480p 12s is 21 / 42, not the 19 / 38 an older capture listed.
        pricing: {
            '480p': {
                noSound: { 4: 7, 8: 14, 12: 21 },
                withSound: { 4: 14, 8: 28, 12: 42 },
            },
            '720p': {
                noSound: { 4: 14, 8: 28, 12: 42 },
                withSound: { 4: 28, 8: 56, 12: 84 },
            },
            '1080p': {
                noSound: { 4: 30, 8: 60, 12: 90 },
                withSound: { 4: 60, 8: 120, 12: 180 },
            },
        },
    },
    'seedance-2': {
        id: 'seedance-2' as const,
        displayName: 'Seedance 2',
        description: 'ByteDance video model with multimodal references, generated audio, and output up to 4K',
        provider: 'seedance' as const,
        apiModelId: 'bytedance/seedance-2',
        enhancerModelId: 'seedance-2',
        supportsMultiShot: false,
        supportsSound: true,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'] as const,
        durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const,
        singleShotDurationRange: {
            min: 4,
            max: 15,
            default: 15,
        } as const,
        modeOptions: [] as const,
        resolutions: ['480p', '720p', '1080p', '4k'] as const,
        pricing: {
            '480p': {
                noVideo: 19,
                withVideo: 11.5,
            },
            '720p': {
                noVideo: 41,
                withVideo: 25,
            },
            '1080p': {
                noVideo: 102,
                withVideo: 62,
            },
            '4k': {
                noVideo: 208,
                withVideo: 128,
            },
        },
    },
    'seedance-2-fast': {
        id: 'seedance-2-fast' as const,
        displayName: 'Seedance 2 Fast',
        description: 'Faster ByteDance video model with image, video, and audio references',
        provider: 'seedance' as const,
        apiModelId: 'bytedance/seedance-2-fast',
        enhancerModelId: 'seedance-2-fast',
        supportsMultiShot: false,
        supportsSound: true,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'] as const,
        durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const,
        singleShotDurationRange: {
            min: 4,
            max: 15,
            default: 15,
        } as const,
        modeOptions: [] as const,
        resolutions: ['480p', '720p'] as const,
        // Kie's list price (kie.ai/seedance-2-0, re-read 2026-10-20): the "until October 7"
        // offer ended and the price stayed, so 11.7 / 24.8 and 6.8 / 15 are the rate now
        // (docs/model-api-references/reference-audit-2026-09-04.md).
        pricing: {
            '480p': {
                noVideo: 11.7,
                withVideo: 6.8,
            },
            '720p': {
                noVideo: 24.8,
                withVideo: 15,
            },
        },
    },
    'seedance-2-mini': {
        id: 'seedance-2-mini' as const,
        displayName: 'Seedance 2 Mini',
        description: 'Lower-cost Seedance 2 generation with multimodal references and generated audio',
        provider: 'seedance' as const,
        apiModelId: 'bytedance/seedance-2-mini',
        enhancerModelId: 'seedance-2',
        supportsMultiShot: false,
        supportsSound: true,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'] as const,
        durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const,
        // 5 s, not 10: the default video, 19 credits at 480p (generation-model-catalog.ts).
        singleShotDurationRange: {
            min: 4,
            max: 15,
            default: 5,
        } as const,
        modeOptions: [] as const,
        resolutions: ['480p', '720p'] as const,
        // Kie's list price (kie.ai/seedance-2-0-mini, re-read 2026-10-20): the "until
        // October 7" offer ended and the price stayed (docs/model-api-references/
        // reference-audit-2026-09-04.md).
        pricing: {
            '480p': {
                noVideo: 3.8,
                withVideo: 2.4,
            },
            '720p': {
                noVideo: 8.2,
                withVideo: 5,
            },
        },
    },
    'wan-2.7': {
        id: 'wan-2.7' as const,
        displayName: 'Wan 2.7',
        description: 'Flexible text, frame, and multimodal reference-to-video generation',
        provider: 'wan' as const,
        apiModelId: 'wan/2-7-text-to-video',
        enhancerModelId: 'wan-2.7',
        supportsMultiShot: false,
        supportsSound: false,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'] as const,
        durations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const,
        singleShotDurationRange: {
            min: 2,
            max: 15,
            default: 5,
        } as const,
        resolutions: ['720p', '1080p'] as const,
        modeOptions: [] as const,
        pricing: {
            '720p': 16,
            '1080p': 24,
        },
    },
    'happyhorse-1.1': {
        id: 'happyhorse-1.1' as const,
        displayName: 'HappyHorse 1.1',
        description: 'Flexible text, image, and multi-reference video generation up to 1080p',
        provider: 'happyhorse' as const,
        apiModelId: 'happyhorse-1-1/text-to-video',
        enhancerModelId: 'happyhorse-1.1',
        supportsMultiShot: false,
        supportsSound: false,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '4:5', '5:4', '21:9', '9:21'] as const,
        durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const,
        singleShotDurationRange: { min: 3, max: 15, default: 5 } as const,
        resolutions: ['720p', '1080p'] as const,
        modeOptions: [] as const,
        pricing: { '720p': 22.5, '1080p': 29 },
    },
    'gemini-omni-video': {
        id: 'gemini-omni-video' as const,
        displayName: 'Gemini Omni Video',
        description: 'Google multimodal video creation from text, images, or one reference clip',
        provider: 'gemini-omni' as const,
        apiModelId: 'gemini-omni-video',
        enhancerModelId: 'gemini-omni-video',
        supportsMultiShot: false,
        supportsSound: false,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16'] as const,
        durations: [4, 6, 8, 10] as const,
        resolutions: ['720p', '1080p', '4k'] as const,
        modeOptions: [] as const,
        // Credits a second (docs/model-api-references/gemini-omni-video.md, 2026-12-16): Kie bills
        // a text or image run for the chosen duration and a run with a clip for the whole clip
        // file, whatever the trim, with no output seconds added (getVideoCost, and
        // clipSecondsPricing in generation-model-runtime.ts).
        pricing: { '720p': 9, '1080p': 10, '4k': 22 },
    },
    'hailuo-2.3': {
        id: 'hailuo-2.3' as const,
        displayName: 'Hailuo 2.3',
        description: 'Image-to-video generation with standard and high-fidelity Pro modes',
        provider: 'hailuo' as const,
        apiModelId: 'hailuo/2-3-image-to-video-standard',
        enhancerModelId: 'hailuo-2.3',
        supportsMultiShot: false,
        supportsSound: false,
        supportsFixedLens: false,
        aspectRatios: ['Auto'] as const,
        durations: [6, 10] as const,
        resolutions: ['768P', '1080P'] as const,
        modeOptions: [
            { value: 'standard', label: 'Standard' },
            { value: 'pro', label: 'Pro' },
        ] as const,
        pricing: {
            standard: {
                '768P': { 6: 30, 10: 50 },
                '1080P': { 6: 50 },
            },
            pro: {
                '768P': { 6: 45, 10: 90 },
                '1080P': { 6: 80 },
            },
        },
    },
    'veo-3.1': {
        id: 'veo-3.1' as const,
        displayName: 'Veo 3.1',
        description: 'Google-class video generation with native audio',
        provider: 'veo' as const,
        apiModelId: '' as const,
        enhancerModelId: 'veo-3.1',
        supportsMultiShot: false,
        supportsSound: false,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16', 'Auto'] as const,
        durations: [8] as const,
        resolutions: ['720p', '1080p', '4k'] as const,
        // Lite is the one tier Kie still runs: its spec says "veo3_fast and veo3 are no longer
        // available as of 2026-12-09; please use veo3_lite", and its market page prices Lite
        // alone (docs/model-api-references/veo-3-1.md, re-read 2026-12-14). The control stays,
        // with one option, so a saved draft's `mode` and the references gate keep their shape.
        modeOptions: [
            { value: 'veo3_lite', label: 'Lite' },
        ] as const,
        pricing: {
            veo3_lite: { '720p': 30, '1080p': 35, '4k': 150 },
        },
    },
    'grok-imagine-video': {
        id: 'grok-imagine-video' as const,
        displayName: 'Grok Imagine Video',
        description: 'xAI video generation with normal and fun modes',
        provider: 'grok' as const,
        apiModelId: 'grok-imagine/text-to-video',
        enhancerModelId: 'grok-imagine-video',
        supportsMultiShot: false,
        supportsSound: false,
        supportsFixedLens: false,
        aspectRatios: ['2:3', '3:2', '1:1', '9:16', '16:9'] as const,
        durations: [6, 10, 15, 30] as const,
        singleShotDurationRange: {
            min: 6,
            max: 30,
            default: 6,
        } as const,
        // 1080p takes one picture ("Only one is supported when the resolution is 1080p"): the
        // catalog's input constraint holds a 1080p run to one (videoInputConstraints).
        resolutions: ['480p', '720p', '1080p'] as const,
        modeOptions: [
            { value: 'normal', label: 'Normal' },
            { value: 'fun', label: 'Fun' },
        ] as const,
        // Kie raised these from 1.6 / 3 to 2.4 / 4.5 credits per second between the
        // 2026-04-27 evidence capture and 2026-09-04. Passing the old rate through
        // under-billed every run by a third. 1080p at 8 offered from 2026-12-16
        // (docs/model-api-references/kie-resolution-rules-2026-12-16.md).
        pricing: {
            '480p': 2.4,
            '720p': 4.5,
            '1080p': 8,
        },
    },
    'seedance-2-5': {
        id: 'seedance-2-5' as const,
        displayName: 'Seedance 2.5',
        description: 'Latest ByteDance model with 30-second output and audio references',
        provider: 'seedance' as const,
        apiModelId: 'bytedance/seedance-2-5',
        enhancerModelId: 'seedance-2-5',
        supportsMultiShot: false,
        supportsSound: true,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'] as const,
        durations: [4, 5, 6, 8, 10, 12, 15, 20, 25, 30] as const,
        singleShotDurationRange: {
            min: 4,
            max: 30,
            default: 5,
        } as const,
        modeOptions: [] as const,
        // 2.5 generates twice as long as Seedance 2. Its 4k tier (H.265 10-bit, as Seedance 2's
        // 4k is H.265) was added on Kie after 2026-10-20: 251 / 155 credits a second without and
        // with a clip (kie.ai/pricing, read 2026-12-16).
        // 'preview' is Kie's draft mode: a 480p run sent `draft: true`, which a later run on
        // bytedance/seedance-2-5-draft finishes at 1080p or 4k from its task id. Last, so the
        // default stays 480p. ByteDance bills a draft as a normal 480p video; Kie publishes no
        // draft price (docs/model-api-references/seedance-2-5-draft-2026-12-16.md).
        resolutions: ['480p', '720p', '1080p', '4k', 'preview'] as const,
        pricing: {
            '480p': {
                noVideo: 28,
                withVideo: 17,
            },
            preview: {
                noVideo: 28,
                withVideo: 17,
            },
            '720p': {
                noVideo: 63,
                withVideo: 38,
            },
            // Kie's listed price at every tier. The 1080p "Limited-Time 1080P Offer: 28% OFF"
            // ended on Oct 17, 2026 and Kie now lists 158 / 95 (re-read 2026-10-20); the
            // 159 / 96 billed until then was the offer's figures divided by 0.72, rounded up.
            '1080p': {
                noVideo: 158,
                withVideo: 95,
            },
            '4k': {
                noVideo: 251,
                withVideo: 155,
            },
        },
    },
    'kling-o3': {
        id: 'kling-o3' as const,
        displayName: 'Kling O3',
        description: 'Multi-shot Kling with named subjects and 4K output',
        provider: 'kling' as const,
        apiModelId: 'kling-3.0-omni/text-to-video',
        enhancerModelId: 'kling-3.0-video',
        supportsMultiShot: true,
        supportsSound: true,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16', '1:1'] as const,
        durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const,
        singleShotDurationRange: {
            min: 3,
            max: 15,
            default: 5,
        } as const,
        modeOptions: [] as const,
        resolutions: ['720p', '1080p', '4k'] as const,
        /**
         * Credits per second, keyed by resolution + native audio. Kie raised every tier after
         * 2026-10-20 (re-read 2026-12-16): 720p 15.1 / 20.2, 1080p 20.2 / 25.2, 4K 75.5.
         */
        pricing: {
            '720p': { noSound: 15.1, withSound: 20.2 },
            '1080p': { noSound: 20.2, withSound: 25.2 },
            '4k': { noSound: 75.5, withSound: 75.5 },
        },
    },
    'minimax-h3': {
        id: 'minimax-h3' as const,
        displayName: 'MiniMax H3',
        description: 'Hailuo H3 generation from text, a frame, or references',
        provider: 'minimax' as const,
        apiModelId: 'minimax-h3/text-to-video',
        enhancerModelId: 'minimax-h3',
        supportsMultiShot: false,
        supportsSound: false,
        supportsFixedLens: false,
        aspectRatios: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'] as const,
        durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const,
        singleShotDurationRange: {
            min: 4,
            max: 15,
            default: 6,
        } as const,
        modeOptions: [] as const,
        // The provider spells these with an uppercase P; the value is sent verbatim.
        resolutions: ['768P', '2K'] as const,
        // Kie's listed rate. Their "Pricing is 50% of the official price" line is a
        // standing discount against MiniMax's own API, not a dated offer.
        pricing: {
            '768P': 8,
            '2K': 13,
        },
    },
    'gemini-omni-1.1-flash': {
        id: 'gemini-omni-1.1-flash' as const,
        displayName: 'Gemini Omni 1.1 Flash',
        description: 'Faster Gemini Omni with start and end frames, references, and 360p to 4K output',
        provider: 'gemini-omni' as const,
        apiModelId: 'google/gemini-omni-flash-1-1',
        enhancerModelId: 'gemini-omni-video',
        supportsMultiShot: false,
        supportsSound: false,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16'] as const,
        durations: [4, 6, 8, 10] as const,
        resolutions: ['360p', '720p', '1080p', '4k'] as const,
        modeOptions: [] as const,
        // Credits a second (docs/model-api-references/gemini-omni-1-1-flash.md, re-read and
        // proved by a paid edit 2026-12-16): Kie bills a run without a clip for the chosen
        // duration and a run with a clip for the whole clip file, whatever the trim, with no
        // output seconds added (getVideoCost, and clipSecondsPricing in
        // generation-model-runtime.ts).
        pricing: { '360p': 4, '720p': 9, '1080p': 10, '4k': 22 },
    },
    'wan-3.0': {
        id: 'wan-3.0' as const,
        displayName: 'Wan 3.0',
        description: 'Wan 3.0 with frames, up to ten references, generated audio, and clips up to 30 seconds',
        provider: 'wan-3' as const,
        apiModelId: 'wan/3-0-video',
        enhancerModelId: 'wan-3.0',
        supportsMultiShot: false,
        supportsSound: true,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'] as const,
        durations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30] as const,
        singleShotDurationRange: {
            min: 2,
            max: 30,
            default: 5,
        } as const,
        // The provider spells these with an uppercase P; the value is sent verbatim.
        resolutions: ['480P', '720P', '1080P'] as const,
        modeOptions: [] as const,
        // Credits per second of output plus reference-clip seconds
        // (docs/model-api-references/wan-3-0.md, read 2026-10-08). Kie's "20% below official
        // pricing" is its standing rate against Alibaba's own API, not a dated offer.
        pricing: {
            '480P': 8,
            '720P': 16,
            '1080P': 32,
        },
    },
    'wan-3.0-prime': {
        id: 'wan-3.0-prime' as const,
        displayName: 'Wan 3.0 Prime',
        description: 'High-speed Wan 3.0 tier with the same frames, references, audio, and 30-second clips',
        provider: 'wan-3' as const,
        apiModelId: 'wan/3-0-video-prime',
        enhancerModelId: 'wan-3.0',
        supportsMultiShot: false,
        supportsSound: true,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'] as const,
        durations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30] as const,
        singleShotDurationRange: {
            min: 2,
            max: 30,
            default: 5,
        } as const,
        resolutions: ['480P', '720P', '1080P'] as const,
        modeOptions: [] as const,
        // docs/model-api-references/wan-3-0.md (read 2026-10-08); "10% below official pricing"
        // is the same standing rate.
        pricing: {
            '480P': 12.2,
            '720P': 25.2,
            '1080P': 50.4,
        },
    },
    'grok-imagine-video-1.5': {
        id: 'grok-imagine-video-1.5' as const,
        displayName: 'Grok Imagine Video 1.5',
        description: 'xAI preview tier with up to seven reference images and 1 to 15 second clips',
        provider: 'grok' as const,
        apiModelId: 'grok-imagine-video-1-5-preview',
        enhancerModelId: 'grok-imagine-video',
        supportsMultiShot: false,
        supportsSound: false,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16', '1:1', '3:2', '2:3', '4:3', '3:4'] as const,
        durations: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const,
        singleShotDurationRange: {
            min: 1,
            max: 15,
            default: 8,
        } as const,
        // 1080p, priced since (8 a second), takes text or a start frame alone: Kie refused a
        // picture and an end frame there in paid runs (2026-12-18), and the catalog's input
        // constraints hold a 1080p run to that (docs/model-api-references/kie-resolution-rules-2026-12-16.md).
        resolutions: ['480p', '720p', '1080p'] as const,
        modeOptions: [] as const,
        pricing: {
            '480p': 2.4,
            '720p': 4.5,
            '1080p': 8,
        },
    },
    'pixverse-v6': {
        id: 'pixverse-v6' as const,
        displayName: 'PixVerse V6',
        description: 'PixVerse video from text, a start frame, a frame pair, or named references, with optional audio',
        provider: 'pixverse' as const,
        apiModelId: 'pixverse-v6/text-to-video',
        enhancerModelId: 'pixverse-v6',
        supportsMultiShot: false,
        supportsSound: true,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9'] as const,
        durations: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const,
        singleShotDurationRange: {
            min: 1,
            max: 15,
            default: 5,
        } as const,
        resolutions: ['360p', '540p', '720p', '1080p'] as const,
        modeOptions: [] as const,
        /**
         * Credits per second, keyed by resolution + generated audio, for every shape: text,
         * start frame, frame pair and named references. Reference-to-video billed 12.5 %
         * more until Kie dropped that block (docs/model-api-references/pixverse-v6.md,
         * re-read 2026-10-20).
         */
        pricing: {
            '360p': { noSound: 4, withSound: 5.6 },
            '540p': { noSound: 5.6, withSound: 7.2 },
            '720p': { noSound: 7.2, withSound: 9.6 },
            '1080p': { noSound: 14.4, withSound: 18.4 },
        },
    },
    // docs/model-api-references/pixverse-v6-max.md (read 2026-11-05): V6's text and
    // image-to-video bodies under their own ids, with no frame pair or references.
    'pixverse-v6-max': {
        id: 'pixverse-v6-max' as const,
        displayName: 'PixVerse V6 Max',
        description: 'Top PixVerse tier from text or a start frame, up to 1080p, with optional audio',
        provider: 'pixverse' as const,
        apiModelId: 'pixverse-v6-max/text-to-video',
        enhancerModelId: 'pixverse-v6-max',
        supportsMultiShot: false,
        supportsSound: true,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9'] as const,
        durations: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const,
        singleShotDurationRange: {
            min: 1,
            max: 15,
            default: 5,
        } as const,
        resolutions: ['360p', '540p', '720p', '1080p'] as const,
        modeOptions: [] as const,
        /** Credits per second, keyed by resolution + generated audio, for text and a start frame alike. */
        pricing: {
            '360p': { noSound: 4.8, withSound: 7.2 },
            '540p': { noSound: 7.2, withSound: 8.8 },
            '720p': { noSound: 8.8, withSound: 12 },
            '1080p': { noSound: 17.6, withSound: 22.4 },
        },
    },
    // docs/model-api-references/kling-4-0.md (read 2026-11-05, re-read 2026-12-16): text and
    // reference pictures on kling-4.0/reference-to-video, a frame pair on
    // kling-4.0/keyframe-to-video. Audio is always generated, so there is no sound toggle. Clips
    // are left out: Kie bills a run with a clip `rate × (output + max(output, input))`, which the
    // catalog's pricing cannot express yet. 4K (99 credits/s) and the 4:3 and 3:4 shapes were
    // added on Kie after 2026-11-05; HDR (`dynamic_range`) is not offered.
    'kling-4.0': {
        id: 'kling-4.0' as const,
        displayName: 'Kling 4.0',
        description: 'Kling 4.0 with native audio from text, a frame pair, or up to ten reference pictures, up to 30 seconds',
        provider: 'kling' as const,
        apiModelId: 'kling-4.0/reference-to-video',
        enhancerModelId: 'kling-4.0',
        supportsMultiShot: false,
        supportsSound: false,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16', '1:1', '21:9', '4:3', '3:4'] as const,
        durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30] as const,
        singleShotDurationRange: {
            min: 3,
            max: 30,
            default: 5,
        } as const,
        resolutions: ['720p', '1080p', '4k'] as const,
        modeOptions: [] as const,
        /** Credits per second of output with no clip attached, both endpoints. */
        pricing: {
            '720p': 28.5,
            '1080p': 42.5,
            '4k': 99,
        },
    },
    // docs/model-api-references/vidu-q4.md (read 2026-11-05): a start frame on
    // vidu-q4/image-to-video or 1–15 pictures on vidu-q4/reference-to-video; there is no
    // text-only run. One rate per resolution, with or without audio; "20% below official
    // pricing" is Kie's standing rate, not a dated offer.
    'vidu-q4': {
        id: 'vidu-q4' as const,
        displayName: 'Vidu Q4',
        description: 'Vidu video from a start frame or up to fifteen reference pictures, with audio, up to 4K',
        provider: 'vidu' as const,
        apiModelId: 'vidu-q4/image-to-video',
        enhancerModelId: 'vidu-q4',
        supportsMultiShot: false,
        supportsSound: true,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'] as const,
        durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16] as const,
        singleShotDurationRange: {
            min: 3,
            max: 16,
            default: 5,
        } as const,
        resolutions: ['540p', '720p', '1080p', '2k', '4k'] as const,
        modeOptions: [] as const,
        pricing: {
            '540p': 7.2,
            '720p': 15.2,
            '1080p': 19.2,
            '2k': 30.4,
            '4k': 62.4,
        },
    },
    // docs/model-api-references/kling-4-0-flash.md (read 2026-11-14): Kling 4.0's two endpoints
    // with less in them — 720p only, 3–20 s, a first frame and no last (4:3 and 3:4 added on Kie
    // by 2026-12-16). Audio is always generated. Clips stay out for Kling 4.0's reason (their billing has a floor the catalog
    // cannot express).
    'kling-4.0-flash': {
        id: 'kling-4.0-flash' as const,
        displayName: 'Kling 4.0 Flash',
        description: 'Faster, lower-cost Kling 4.0 with native audio from text, a start frame, or up to ten reference pictures',
        provider: 'kling' as const,
        apiModelId: 'kling-4.0/flash-reference-to-video',
        enhancerModelId: 'kling-4.0',
        supportsMultiShot: false,
        supportsSound: false,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16', '1:1', '21:9', '4:3', '3:4'] as const,
        durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20] as const,
        singleShotDurationRange: {
            min: 3,
            max: 20,
            default: 5,
        } as const,
        resolutions: ['720p'] as const,
        modeOptions: [] as const,
        /** Credits per second of output with no clip attached, both endpoints. */
        pricing: {
            '720p': 17,
        },
    },
    // docs/model-api-references/gemini-omni-1-2-flash.md (read 2026-11-14): 1.1's endpoint shape
    // with an integer duration of 3–15 s (a frame pair 3–10), six reference pictures, and a price
    // per second of output. Its video edit is not offered: it bills the input clip's length.
    'gemini-omni-1.2-flash': {
        id: 'gemini-omni-1.2-flash' as const,
        displayName: 'Gemini Omni 1.2 Flash',
        description: 'Newest Gemini Omni Flash with native audio, frames or six references, 3 to 15 second clips up to 4K',
        provider: 'gemini-omni' as const,
        apiModelId: 'google/gemini-omni-flash-1-2',
        enhancerModelId: 'gemini-omni-video',
        supportsMultiShot: false,
        supportsSound: false,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16'] as const,
        durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const,
        singleShotDurationRange: {
            min: 3,
            max: 15,
            default: 6,
        } as const,
        resolutions: ['360p', '720p', '1080p', '4k'] as const,
        modeOptions: [] as const,
        /** Credits per second of output, by resolution. */
        pricing: {
            '360p': 4,
            '720p': 9,
            '1080p': 10,
            '4k': 22,
        },
    },
    // docs/model-api-references/happywan.md (read 2026-12-12): Wan 3.0's field names with wider
    // ranges (2–45 s, 21:9, 45 s of clips), so the `wan-3` request branch. Kie bills output
    // seconds plus reference-clip seconds at one rate per resolution; no discount wording.
    'happywan': {
        id: 'happywan' as const,
        displayName: 'HappyWan',
        description: 'Alibaba video up to 45 seconds from text, frames or reference pictures, clips and audio, with sound',
        provider: 'wan-3' as const,
        apiModelId: 'happywan/video',
        enhancerModelId: 'happywan',
        supportsMultiShot: false,
        supportsSound: true,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] as const,
        durations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45] as const,
        singleShotDurationRange: {
            min: 2,
            max: 45,
            default: 5,
        } as const,
        // The provider spells these with an uppercase P; the value is sent verbatim.
        resolutions: ['480P', '720P', '1080P'] as const,
        modeOptions: [] as const,
        /** Credits per second of output and of reference clips. */
        pricing: {
            '480P': 10,
            '720P': 20,
            '1080P': 40,
        },
    },
    // docs/model-api-references/happywan.md: the Prime tier's body is HappyWan's. Its clip seconds
    // bill at a rate of their own (8.16 / 16.8 / 33.6), which the catalog's reference pricing
    // cannot express, so Prime is offered without reference clips and bills output seconds only.
    // Kie added 4K by 2026-12-26 (102 a second): 10-bit H.265, as Seedance 2.5's 4k. Its HDR (118)
    // and the UHD and DCI shapes, which only 4K takes, are not offered.
    'happywan-prime': {
        id: 'happywan-prime' as const,
        displayName: 'HappyWan Prime',
        description: 'Higher-quality HappyWan up to 45 seconds from text, frames, reference pictures or audio, with sound',
        provider: 'wan-3' as const,
        apiModelId: 'happywan/video-prime',
        enhancerModelId: 'happywan',
        supportsMultiShot: false,
        supportsSound: true,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] as const,
        durations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45] as const,
        singleShotDurationRange: {
            min: 2,
            max: 45,
            default: 5,
        } as const,
        resolutions: ['480P', '720P', '1080P', '4K'] as const,
        modeOptions: [] as const,
        /** Credits per second of output. */
        pricing: {
            '480P': 13.6,
            '720P': 28,
            '1080P': 56,
            '4K': 102,
        },
    },
    // docs/model-api-references/ltx-2-5.md (read 2026-12-12): Lightricks' LTX 2.5 Fast, text on
    // ltx/2-5-fast-text-to-video and a start frame on ltx/2-5-fast-image-to-video. Native audio
    // is always generated. 1440p is left out: it caps the length at 10 s, a limit per resolution
    // the duration chips cannot show. "40% below official pricing" is Kie's standing rate.
    'ltx-2.5-fast': {
        id: 'ltx-2.5-fast' as const,
        displayName: 'LTX 2.5 Fast',
        description: 'Lightricks LTX video with native audio and dialogue, from text or a start frame, up to 20 seconds',
        provider: 'ltx' as const,
        apiModelId: 'ltx/2-5-fast-text-to-video',
        enhancerModelId: 'ltx-2.5-fast',
        supportsMultiShot: false,
        supportsSound: false,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16', '1:1', '3:2', '2:3'] as const,
        durations: [6, 8, 10, 12, 14, 16, 18, 20] as const,
        resolutions: ['720p', '1080p'] as const,
        modeOptions: [] as const,
        /** Credits per second of output, text and start frame alike. */
        pricing: {
            '720p': 10.8,
            '1080p': 15.6,
        },
    },
    // docs/model-api-references/ltx-2-5.md: LTX 2.5 Pro, the same two shapes at 720p or 1080p and
    // 6, 8 or 10 seconds.
    'ltx-2.5-pro': {
        id: 'ltx-2.5-pro' as const,
        displayName: 'LTX 2.5 Pro',
        description: 'Finer-detail LTX video with native audio and dialogue, from text or a start frame, up to 10 seconds',
        provider: 'ltx' as const,
        apiModelId: 'ltx/2-5-pro-text-to-video',
        enhancerModelId: 'ltx-2.5-fast',
        supportsMultiShot: false,
        supportsSound: false,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16', '1:1', '3:2', '2:3'] as const,
        durations: [6, 8, 10] as const,
        resolutions: ['720p', '1080p'] as const,
        modeOptions: [] as const,
        /** Credits per second of output, text and start frame alike. */
        pricing: {
            '720p': 14.4,
            '1080p': 20.4,
        },
    },
    // docs/model-api-references/kling-4-5-preview.md (read 2026-12-16): text on
    // kling-4.5-preview/text-to-video, a start frame (and optionally an end frame) on
    // kling-4.5-preview/image-to-video, which takes the first frame's shape and no aspect_ratio, or
    // one to nine reference pictures on kling-4.5-preview/reference-to-video (read 2026-12-26).
    // Audio is always generated, so there is no sound toggle. Kie's `auto` shape and an omitted
    // duration are not offered: neither can be priced before the run. The rates are Kie's
    // standing ones since its limited-time offer ended (11.8 / 44.2, re-read 2026-12-24; 8.8 /
    // 35.4 while the offer ran). 'preview' is Kie's draft mode, as Seedance 2.5's: a 480p run sent
    // `draft: true` at the 480p price, which a later run on kling-4.5-preview/draft-to-video
    // finishes at 1080p from its task id. Last, so the default stays 480p.
    'kling-4.5-preview': {
        id: 'kling-4.5-preview' as const,
        displayName: 'Kling 4.5 Preview',
        description: 'Kling 4.5 Preview with native audio from text or a start and end frame, clips up to 45 seconds',
        provider: 'kling' as const,
        apiModelId: 'kling-4.5-preview/text-to-video',
        enhancerModelId: 'kling-4.5-preview',
        supportsMultiShot: false,
        supportsSound: false,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16', '1:1', '21:9', '4:3', '3:4'] as const,
        durations: [
            3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24,
            25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45,
        ] as const,
        singleShotDurationRange: {
            min: 3,
            max: 45,
            default: 5,
        } as const,
        resolutions: ['480p', '1080p', 'preview'] as const,
        modeOptions: [] as const,
        /** Credits per second of output, text and frames alike. */
        pricing: {
            '480p': 11.8,
            preview: 11.8,
            '1080p': 44.2,
        },
    },
    // docs/model-api-references/pixverse-v7.md (read 2026-12-19): text on pixverse-v7/text-to-video,
    // one start frame on pixverse-v7/image-to-video (the clip takes the picture's shape), and named
    // pictures on pixverse-v7/reference-to-video as `image_references`, each `ref_name` the @name
    // the prompt mentions. One rate per second of output by resolution, sound on or off. Reference
    // clips and tracks are not offered yet: a clip adds its own seconds to the bill, and the app
    // sends neither. Kie takes 30 pictures; the app offers ten, as for Wan 3.0 and HappyWan.
    'pixverse-v7': {
        id: 'pixverse-v7' as const,
        displayName: 'PixVerse V7',
        description: 'PixVerse V7 from text, a start frame, or up to ten named references, 3 to 60 seconds up to 2K, with optional audio',
        provider: 'pixverse' as const,
        apiModelId: 'pixverse-v7/text-to-video',
        enhancerModelId: 'pixverse-v7',
        supportsMultiShot: false,
        supportsSound: true,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9'] as const,
        durations: [
            3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24,
            25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45,
            46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60,
        ] as const,
        singleShotDurationRange: {
            min: 3,
            max: 60,
            default: 5,
        } as const,
        resolutions: ['480p', '720p', '1080p', '2k'] as const,
        modeOptions: [] as const,
        /** Credits per second of output, every shape, with or without generated audio. */
        pricing: {
            '480p': 7.2,
            '720p': 14.2,
            '1080p': 28.4,
            '2k': 53.4,
        },
    },
    // docs/model-api-references/muse-video-2-0.md (read 2026-12-19): Meta's Muse Video 2.0 on
    // muse/video-2-0, from text or reference pictures, which the prompt reads as @Image1 … in the
    // order sent (the start rewrites each picture's @name to its place). 720p only, and audio is
    // always generated, so there is no sound toggle. Kie's `auto` shape and `duration: -1` are not
    // offered: neither can be priced before the run. Reference clips and tracks and
    // `previous_video` are not offered yet. Kie takes 20 pictures; the app offers ten.
    'muse-video-2.0': {
        id: 'muse-video-2.0' as const,
        displayName: 'Muse Video 2.0',
        description: 'Meta’s Muse Video 2.0 with native audio from text or up to ten reference pictures, 4 to 30 seconds at 720p',
        provider: 'muse' as const,
        apiModelId: 'muse/video-2-0',
        enhancerModelId: 'muse-video-2.0',
        supportsMultiShot: false,
        supportsSound: false,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] as const,
        durations: [
            4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25,
            26, 27, 28, 29, 30,
        ] as const,
        // Meta's own guide calls about ten seconds the sweet spot for quality and prompt-following.
        singleShotDurationRange: {
            min: 4,
            max: 30,
            default: 10,
        } as const,
        resolutions: ['720p'] as const,
        modeOptions: [] as const,
        /** Credits per second of output. */
        pricing: {
            '720p': 6,
        },
    },
    // Seedance 2.6 and 2.5 Flash take Seedance 2.5's request body field for field
    // (docs/model-api-references/seedance-2-6.md). 2.6 has no 480p and no draft mode; Flash
    // stops at 720p and takes a third of 2.5's references. Kie's listed prices, read
    // 2026-12-21, with no offer marked; the half-credit rates round up on the run's total.
    'seedance-2-6': {
        id: 'seedance-2-6' as const,
        displayName: 'Seedance 2.6',
        description: 'Newest ByteDance model, 720p to 4K with 30-second output',
        provider: 'seedance' as const,
        apiModelId: 'bytedance/seedance-2-6',
        enhancerModelId: 'seedance-2-5',
        supportsMultiShot: false,
        supportsSound: true,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'] as const,
        durations: [4, 5, 6, 8, 10, 12, 15, 20, 25, 30] as const,
        singleShotDurationRange: {
            min: 4,
            max: 30,
            default: 5,
        } as const,
        modeOptions: [] as const,
        resolutions: ['720p', '1080p', '4k'] as const,
        pricing: {
            '720p': {
                noVideo: 66.5,
                withVideo: 40.5,
            },
            '1080p': {
                noVideo: 167.5,
                withVideo: 100.5,
            },
            '4k': {
                noVideo: 267,
                withVideo: 165.5,
            },
        },
    },
    'seedance-2-5-flash': {
        id: 'seedance-2-5-flash' as const,
        displayName: 'Seedance 2.5 Flash',
        description: 'Faster, lower-cost Seedance 2.5 at 480p or 720p',
        provider: 'seedance' as const,
        apiModelId: 'bytedance/seedance-2-5-flash',
        enhancerModelId: 'seedance-2-5',
        supportsMultiShot: false,
        supportsSound: true,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'] as const,
        durations: [4, 5, 6, 8, 10, 12, 15, 20, 25, 30] as const,
        singleShotDurationRange: {
            min: 4,
            max: 30,
            default: 5,
        } as const,
        modeOptions: [] as const,
        resolutions: ['480p', '720p'] as const,
        pricing: {
            '480p': {
                noVideo: 18.5,
                withVideo: 11.5,
            },
            '720p': {
                noVideo: 41,
                withVideo: 25.5,
            },
        },
    },
    // docs/model-api-references/seedance-2-6-flash.md (read 2026-12-24): Seedance 2.6's request
    // body field for field, at 720p and 1080p with 10 pictures, 5 clips and 5 tracks. These are
    // Kie's regular rates; the page runs a "20% off" offer until 2027-01-31 (22 / 13.2 at 720p,
    // 45.2 / 27.2 at 1080p), and a release never reprices itself when an offer ends.
    'seedance-2-6-flash': {
        id: 'seedance-2-6-flash' as const,
        displayName: 'Seedance 2.6 Flash',
        description: 'Faster, lower-cost Seedance 2.6 at 720p or 1080p',
        provider: 'seedance' as const,
        apiModelId: 'bytedance/seedance-2-6-flash',
        enhancerModelId: 'seedance-2-5',
        supportsMultiShot: false,
        supportsSound: true,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'] as const,
        durations: [4, 5, 6, 8, 10, 12, 15, 20, 25, 30] as const,
        singleShotDurationRange: {
            min: 4,
            max: 30,
            default: 5,
        } as const,
        modeOptions: [] as const,
        resolutions: ['720p', '1080p'] as const,
        pricing: {
            '720p': {
                noVideo: 27.5,
                withVideo: 16.5,
            },
            '1080p': {
                noVideo: 56.5,
                withVideo: 34,
            },
        },
    },
    // docs/model-api-references/magi-2.md (read 2026-12-24): Sand AI's MAGI-2 on three endpoints,
    // text, a start frame with an optional end frame (the clip takes the first frame's shape), or
    // references. 1080p only; sound on or off at one price, and reference clips add nothing to it.
    'magi-2': {
        id: 'magi-2' as const,
        displayName: 'MAGI-2',
        description: 'Sand AI’s MAGI-2 at 1080p with sound, from text, frames, or picture, clip and audio references, 4 to 30 seconds',
        provider: 'magi' as const,
        apiModelId: 'magi-2/text-to-video',
        enhancerModelId: 'magi-2',
        supportsMultiShot: false,
        supportsSound: true,
        supportsFixedLens: false,
        aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] as const,
        durations: [
            4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25,
            26, 27, 28, 29, 30,
        ] as const,
        singleShotDurationRange: {
            min: 4,
            max: 30,
            default: 5,
        } as const,
        resolutions: ['1080p'] as const,
        modeOptions: [] as const,
        /** Credits per second of output, every shape, with or without sound. */
        pricing: {
            '1080p': 17.6,
        },
    },
} as const;

export type VideoModelId = keyof typeof VIDEO_MODELS;

/**
 * gemini-omni-flash-1-2: "First and last frame: required, 3–10" where a first frame alone or
 * text reaches 15 (docs/model-api-references/gemini-omni-1-2-flash.md). The quote rule and the
 * start both read this.
 */
export const GEMINI_OMNI_1_2_FRAME_PAIR_MAX_DURATION_SECONDS = 10;

/**
 * The Veo 3.1 variants that take reference pictures: Kie's "REFERENCE_2_VIDEO supports veo3_lite"
 * (docs/model-api-references/veo-3-1.md, Jobs API; re-read 2026-12-14). The start
 * (getVideoElementSupport), the quote rule and the catalog descriptor's references mode all read
 * this, so none of them offers or takes a picture on another variant.
 */
export const VEO_REFERENCE_MODES = ['veo3_lite'] as const satisfies readonly (
    (typeof VIDEO_MODELS)['veo-3.1']['modeOptions'][number]['value']
)[];

/**
 * The Veo 3.1 tiers Kie retired on 2026-12-09 (docs/model-api-references/veo-3-1.md). A request
 * can still name one (an installed app, an agent, a client on a catalog release published before
 * the retirement), so the start refuses it before any hold, in these words, rather than send a
 * run Kie will not make or quietly render a cheaper tier than the one asked for.
 *
 * A workflow's or a template's step never reaches that refusal: its node is read through
 * `normalizeNodeData` (workflow-canvas.ts), which moves a stored tier the model no longer offers
 * to the model's default before the step is quoted, so it shows, is priced and runs as Lite.
 */
export const VEO_RETIRED_MODES = ['veo3_fast', 'veo3'] as const;

export const VEO_RETIRED_MODE_MESSAGE = 'Veo 3.1 Fast and Quality are no longer available. Choose Lite.';

export function isRetiredVeoMode(mode: string | undefined): boolean {
    return (VEO_RETIRED_MODES as readonly (string | undefined)[]).includes(mode);
}

export function getVideoElementSupport(
    modelId: VideoModelId,
    options: { mode?: string; isMultiShot?: boolean } = {}
): { enabled: boolean; maxElements: number; maxNamed: number; reason: string | null } {
    // Kling O3 is the one model that carries named subjects across a multi-shot run, so
    // multi-shot no longer disables references for everything indiscriminately.
    if (options.isMultiShot && modelId !== 'kling-o3') {
        return {
            enabled: false,
            maxElements: 0,
            maxNamed: 0,
            reason: 'Reusable references are available in single-shot only.',
        };
    }

    if (modelId === 'seedance-1.5-pro') {
        return {
            enabled: true,
            maxElements: 2,
            maxNamed: 2,
            reason: null,
        };
    }

    if (modelId === 'seedance-2' || modelId === 'seedance-2-fast' || modelId === 'seedance-2-mini' || modelId === 'wan-2.7') {
        return {
            enabled: true,
            maxElements: 5,
            maxNamed: 5,
            reason: null,
        };
    }

    // 2.5's reference_image_urls takes 30 where the rest of the family stops at 5.
    if (modelId === 'seedance-2-5' || modelId === 'seedance-2-6') {
        return { enabled: true, maxElements: 30, maxNamed: 30, reason: null };
    }

    // The reference_image_urls of Seedance 2.5 Flash, Seedance 2.6 Flash and MAGI-2 stops at 10.
    if (modelId === 'seedance-2-5-flash' || modelId === 'seedance-2-6-flash' || modelId === 'magi-2') {
        return { enabled: true, maxElements: 10, maxNamed: 10, reason: null };
    }

    // Kling O3 accepts 7 reference images and names at most 3 of them as subjects the
    // provider resolves natively from @mentions.
    if (modelId === 'kling-o3') {
        return { enabled: true, maxElements: 7, maxNamed: 3, reason: null };
    }

    // minimax-h3/reference-to-video takes 9, but Kie bills 4 credits for each image past
    // the fifth, so references stop at the five it includes.
    if (modelId === 'minimax-h3') {
        return { enabled: true, maxElements: 5, maxNamed: 5, reason: null };
    }

    if (modelId === 'happyhorse-1.1') {
        return { enabled: true, maxElements: 9, maxNamed: 9, reason: null };
    }

    if (modelId === 'gemini-omni-video') {
        return { enabled: true, maxElements: 7, maxNamed: 7, reason: null };
    }

    if (modelId === 'veo-3.1') {
        if ((VEO_REFERENCE_MODES as readonly (string | undefined)[]).includes(options.mode)) {
            return {
                enabled: true,
                maxElements: 3,
                maxNamed: 3,
                reason: null,
            };
        }

        return {
            enabled: false,
            maxElements: 0,
            maxNamed: 0,
            reason: 'Reusable references require Veo Lite.',
        };
    }

    // Gemini Omni 1.1 Flash takes 7 `image_urls`, both Grok Imagine Video ids 7 `image_urls`,
    // and PixVerse V6 7 `image_references` (see docs/model-api-references for each). Gemini
    // Omni 1.2 Flash's `image_urls` stops at 6.
    if (
        modelId === 'gemini-omni-1.1-flash'
        || modelId === 'grok-imagine-video'
        || modelId === 'grok-imagine-video-1.5'
        || modelId === 'pixverse-v6'
    ) {
        return { enabled: true, maxElements: 7, maxNamed: 7, reason: null };
    }

    if (modelId === 'gemini-omni-1.2-flash') {
        return { enabled: true, maxElements: 6, maxNamed: 6, reason: null };
    }

    // Wan 3.0's `reference_image_urls` takes 10 where Wan 2.7's reference mode stops at 5, and
    // kling-4.0/reference-to-video's `image_urls` takes 10, each one @image_N in the prompt, as
    // its Flash tier's does.
    if (modelId === 'wan-3.0' || modelId === 'wan-3.0-prime' || modelId === 'kling-4.0' || modelId === 'kling-4.0-flash') {
        return { enabled: true, maxElements: 10, maxNamed: 10, reason: null };
    }

    // HappyWan's `reference_image_urls` takes 50 (docs/model-api-references/happywan.md); the app
    // offers Wan 3.0's 10.
    if (modelId === 'happywan' || modelId === 'happywan-prime') {
        return { enabled: true, maxElements: 10, maxNamed: 10, reason: null };
    }

    // vidu-q4/reference-to-video: `reference_image_urls`, 1 to 15.
    if (modelId === 'vidu-q4') {
        return { enabled: true, maxElements: 15, maxNamed: 15, reason: null };
    }

    // kling-4.5-preview/reference-to-video's `image_urls` takes 1 to 9, each one @image_N in the
    // prompt.
    if (modelId === 'kling-4.5-preview') {
        return { enabled: true, maxElements: 9, maxNamed: 9, reason: null };
    }

    // pixverse-v7/reference-to-video's `image_references` takes 30, each named by its `ref_name`,
    // and muse/video-2-0's `reference_images` 20, each @ImageN in the prompt; the app offers ten of
    // each (docs/model-api-references/pixverse-v7.md, muse-video-2-0.md).
    if (modelId === 'pixverse-v7' || modelId === 'muse-video-2.0') {
        return { enabled: true, maxElements: 10, maxNamed: 10, reason: null };
    }

    if (modelId === 'kling-3.0-video') {
        return {
            enabled: false,
            maxElements: 0,
            maxNamed: 0,
            reason: 'Reusable image references are not available for Kling yet.',
        };
    }

    return {
        enabled: false,
        maxElements: 0,
        maxNamed: 0,
        reason: 'Reusable references are not available for this model yet.',
    };
}

export function getVideoDurationRange(modelId: VideoModelId): { min: number; max: number; default: number } | null {
    const model = VIDEO_MODELS[modelId];

    if ('singleShotDurationRange' in model) {
        return model.singleShotDurationRange;
    }

    return null;
}

export function getDefaultVideoDuration(modelId: VideoModelId): number {
    return getVideoDurationRange(modelId)?.default ?? VIDEO_MODELS[modelId].durations[0];
}

export function isValidVideoDuration(modelId: VideoModelId, durationSeconds: number): boolean {
    const range = getVideoDurationRange(modelId);

    if (range) {
        return durationSeconds >= range.min && durationSeconds <= range.max;
    }

    return (VIDEO_MODELS[modelId].durations as readonly number[]).includes(durationSeconds);
}

export function clampVideoDuration(modelId: VideoModelId, durationSeconds: number): number {
    const range = getVideoDurationRange(modelId);

    if (range) {
        return Math.min(range.max, Math.max(range.min, durationSeconds));
    }

    return isValidVideoDuration(modelId, durationSeconds)
        ? durationSeconds
        : VIDEO_MODELS[modelId].durations[0];
}

// ─── Audio Models (ElevenLabs via KIE) ───────────────────────────────────────

export const VOICEOVER_MODELS = {
    'text-to-speech-turbo-2-5': {
        id: 'text-to-speech-turbo-2-5' as const,
        displayName: 'ElevenLabs TTS Turbo 2.5',
        description: 'Fast single-speaker text-to-speech',
        apiModelId: 'elevenlabs/text-to-speech-turbo-2-5',
        pricingPerThousandCharacters: 6,
        supportsDialogue: false,
    },
    'text-to-speech-multilingual-v2': {
        id: 'text-to-speech-multilingual-v2' as const,
        displayName: 'ElevenLabs TTS Multilingual V2',
        description: 'Higher-quality multilingual text-to-speech',
        apiModelId: 'elevenlabs/text-to-speech-multilingual-v2',
        pricingPerThousandCharacters: 12,
        supportsDialogue: false,
    },
    'text-to-dialogue-v3': {
        id: 'text-to-dialogue-v3' as const,
        displayName: 'ElevenLabs Text-to-Dialogue V3',
        description: 'Multi-speaker dialogue synthesis',
        apiModelId: 'elevenlabs/text-to-dialogue-v3',
        pricingPerThousandCharacters: 14,
        supportsDialogue: true,
    },
    // The video editor's (docs/model-api-references/elevenlabs/text-to-speech-v4.md): billed by the characters sent.
    'text-to-speech-v4': {
        id: 'text-to-speech-v4' as const,
        displayName: 'ElevenLabs v4',
        description: 'The most natural voices, directed with tags',
        apiModelId: 'elevenlabs/text-to-speech-v4',
        pricingPerThousandCharacters: 11.2,
        supportsDialogue: false,
    },
} as const;

export type VoiceoverModelId = keyof typeof VOICEOVER_MODELS;

export const SOUND_EFFECT_MODELS = {
    'sound-effect-v2': {
        id: 'sound-effect-v2' as const,
        displayName: 'ElevenLabs Sound Effect V2',
        description: 'Prompt-driven sound effect generation',
        apiModelId: 'elevenlabs/sound-effect-v2',
        pricingPerMinute: 14,
        outputFormats: ['mp3', 'wav'] as const,
    },
    // The video editor's (docs/model-api-references/suno-sounds.md): one price a sound, however long it comes back.
    'suno-sounds': {
        id: 'suno-sounds' as const,
        displayName: 'Suno Sounds',
        description: 'A sound made from its description',
        apiModelId: 'ai-music-api/sounds',
        pricingPerRequest: 2.5,
        outputFormats: ['mp3'] as const,
    },
} as const;

export type SoundEffectModelId = keyof typeof SOUND_EFFECT_MODELS;

const AUDIO_MODELS = {
    ...VOICEOVER_MODELS,
    ...SOUND_EFFECT_MODELS,
} as const;

export interface DialogueTurnPricingInput {
    text: string;
}

// ─── Pricing Helpers ──────────────────────────────────────────────────────────

/** Calculate credits for a motion generation. */
export function getMotionCost(
    modelId: MotionModelId,
    resolution: '720p' | '1080p',
    durationSeconds: number
): number {
    const model = MOTION_MODELS[modelId];
    const perSecond = model.pricing[resolution];
    return creditsUp(durationSeconds * perSecond);
}

/** Calculate credits for an image generation. */
export function getImageCost(
    modelId: ImageModelId,
    resolution: ImageResolution,
    options: {
        qualityMode?: ImageQualityMode;
        referenceCount?: number;
    } = {}
): number {
    if (modelId === 'grok-imagine-image') {
        const pricing = IMAGE_MODELS['grok-imagine-image'].qualityPricing;
        if ((options.referenceCount ?? 0) > 0) {
            return pricing.imageToImage;
        }

        return options.qualityMode === 'quality' ? pricing.quality : pricing.standard;
    }

    if (modelId === 'ideogram-v3' || modelId === 'ideogram-character') {
        const pricing = IMAGE_MODELS[modelId].qualityPricing;
        const qualityMode = options.qualityMode === 'quality'
            ? 'quality'
            : options.qualityMode === 'balanced'
                ? 'balanced'
                : 'turbo';
        return pricing[qualityMode];
    }

    if (
        modelId === 'seedream-5-pro'
        || modelId === 'seedream-5.5'
        || modelId === 'qwen3'
        || modelId === 'qwen3-pro'
        || modelId === 'minimax-h3-image'
        || modelId === 'kling-4.0-image'
    ) {
        const model = IMAGE_MODELS[modelId];
        const pricingTable = model.pricing as Partial<Record<ImageResolution, number>>;
        const baseCost = pricingTable[resolution] ?? pricingTable[model.resolutions[0] as ImageResolution] ?? 0;
        // Seedream 5 Pro bundles the first reference into the base price; Qwen, Seedream 5.5,
        // MiniMax H3 Image and Kling Image 4.0 bill every one.
        const freeReferences = 'referenceCreditIncludesFirst' in model && model.referenceCreditIncludesFirst ? 0 : 1;
        const chargeableReferences = Math.max(0, (options.referenceCount ?? 0) - freeReferences);
        return Math.ceil(baseCost + (chargeableReferences * model.additionalReferenceCredit));
    }

    const pricing = IMAGE_MODELS[modelId].pricing as Partial<Record<ImageResolution, number>>;
    return pricing[resolution] ?? pricing[IMAGE_MODELS[modelId].resolutions[0] as ImageResolution] ?? 0;
}

/** Calculate credits for a video generation. */
/**
 * The resolution a Kling 3.0 Cinematic run renders at. Its `mode` decides the size (std 720p, pro
 * 1080p, 4K 4k: Kie's Kling 3.0 page, re-read 2026-12-16) and the run sends no resolution, so every
 * start path stores this one.
 */
export function kling3VideoResolution(mode: unknown): '720p' | '1080p' | '4k' {
    return mode === '4K' ? '4k' : mode === 'pro' ? '1080p' : '720p';
}

/** The one `video_list` clip Gemini Omni Video and 1.1 Flash take is at most 30 s (both specs). */
export const GEMINI_OMNI_CLIP_CAP_SECONDS = 30;

/**
 * Gemini Omni Video and 1.1 Flash, at a resolution's credits a second: a run without a clip is
 * billed for its duration (4, 6, 8 or 10), and a run with one for the whole clip file, whatever
 * part of it is edited, with no output seconds added. A paid 1.1 Flash edit proved it on
 * 2026-12-16: a 12 s clip trimmed to 6 s came back 12 s long and cost 12 × 9 = 108
 * (docs/model-api-references/gemini-omni-1-1-flash.md). The catalog quote prices the clip from its
 * measured length (clipSecondsPricing in generation-model-runtime.ts). A start with no quote does
 * not know it, so its clip is priced at the 30 s cap, the most Kie can bill.
 */
function geminiOmniCost(
    ratePerSecond: number,
    options: { durationSeconds?: number; hasReferenceVideo?: boolean; referenceVideoSeconds?: readonly number[] },
): number {
    if (options.hasReferenceVideo || (options.referenceVideoSeconds?.length ?? 0) > 0) {
        const clipSeconds = options.referenceVideoSeconds?.length
            ? options.referenceVideoSeconds.reduce((total, seconds) => total + seconds, 0)
            : GEMINI_OMNI_CLIP_CAP_SECONDS;
        return Math.ceil(clipSeconds * ratePerSecond);
    }
    const duration = ([4, 6, 8, 10] as const).includes(options.durationSeconds as 4 | 6 | 8 | 10)
        ? options.durationSeconds as number
        : 4;
    return Math.ceil(duration * ratePerSecond);
}

export function getVideoCost(
    modelId: VideoModelId,
    options: {
        mode?: string;
        sound?: boolean;
        durationSeconds?: number;
        resolution?: string;
        hasReferenceVideo?: boolean;
        hasReferenceImage?: boolean;
        /**
         * Reference pictures beyond start and end frames. No model prices them apart since
         * PixVerse dropped its reference surcharge (2026-10-20); the video start still says.
         */
        hasReusableReference?: boolean;
        /**
         * The reference clips' measured lengths, for a model Kie bills by its clips' seconds
         * (Gemini Omni). Left out, such a clip is priced at the model's clip cap.
         */
        referenceVideoSeconds?: readonly number[];
    }
): number {
    if (modelId === 'kling-3.0-video') {
        const mode = options.mode === 'pro' || options.mode === '4K' ? options.mode : 'std';
        const durationSeconds = options.durationSeconds ?? 0;
        const pricing = VIDEO_MODELS['kling-3.0-video'].pricing[mode];
        const perSecond = options.sound ? pricing.withSound : pricing.noSound;
        return creditsUp(durationSeconds * perSecond);
    }

    if (modelId === 'seedance-1.5-pro') {
        const pricingTable = VIDEO_MODELS['seedance-1.5-pro'].pricing;
        const resolution = options.resolution && options.resolution in pricingTable
            ? options.resolution as keyof typeof pricingTable
            : '720p';
        const durationSeconds = Math.round(options.durationSeconds ?? 8) as 4 | 8 | 12;
        const pricing = VIDEO_MODELS['seedance-1.5-pro'].pricing[resolution];
        const durationKey = durationSeconds in pricing.noSound ? durationSeconds : 8;
        return options.sound ? pricing.withSound[durationKey] : pricing.noSound[durationKey];
    }

    if (
        modelId === 'seedance-2'
        || modelId === 'seedance-2-fast'
        || modelId === 'seedance-2-mini'
        || modelId === 'seedance-2-5'
        || modelId === 'seedance-2-6'
        || modelId === 'seedance-2-5-flash'
        || modelId === 'seedance-2-6-flash'
    ) {
        const pricingTable = VIDEO_MODELS[modelId].pricing;
        const resolution = options.resolution && options.resolution in pricingTable
            ? options.resolution as keyof typeof pricingTable
            : '720p';
        const durationSeconds = options.durationSeconds ?? getDefaultVideoDuration(modelId);
        const pricing = pricingTable[resolution];
        const perSecond = options.hasReferenceVideo ? pricing.withVideo : pricing.noVideo;
        return creditsUp(durationSeconds * perSecond);
    }

    if (modelId === 'kling-o3') {
        const pricingTable = VIDEO_MODELS['kling-o3'].pricing;
        const resolution = options.resolution && options.resolution in pricingTable
            ? options.resolution as keyof typeof pricingTable
            : '720p';
        const durationSeconds = options.durationSeconds ?? getDefaultVideoDuration(modelId);
        const pricing = pricingTable[resolution];
        return creditsUp(durationSeconds * (options.sound ? pricing.withSound : pricing.noSound));
    }

    if (modelId === 'minimax-h3') {
        const pricingTable = VIDEO_MODELS['minimax-h3'].pricing;
        const resolution = options.resolution && options.resolution in pricingTable
            ? options.resolution as keyof typeof pricingTable
            : '768P';
        const durationSeconds = options.durationSeconds ?? getDefaultVideoDuration(modelId);
        return creditsUp(durationSeconds * pricingTable[resolution]);
    }

    if (modelId === 'kling-3.0-turbo' || modelId === 'wan-2.7') {
        const pricingTable = VIDEO_MODELS[modelId].pricing;
        const resolution = options.resolution && options.resolution in pricingTable
            ? options.resolution as keyof typeof pricingTable
            : '720p';
        const durationSeconds = options.durationSeconds ?? getDefaultVideoDuration(modelId);
        return creditsUp(durationSeconds * pricingTable[resolution]);
    }

    if (modelId === 'happyhorse-1.1') {
        const pricing = VIDEO_MODELS['happyhorse-1.1'].pricing;
        const resolution = options.resolution === '1080p' ? '1080p' : '720p';
        return Math.ceil((options.durationSeconds ?? 5) * pricing[resolution]);
    }

    if (modelId === 'gemini-omni-video') {
        const pricing = VIDEO_MODELS['gemini-omni-video'].pricing;
        const resolution = options.resolution === '4k' ? '4k' : options.resolution === '1080p' ? '1080p' : '720p';
        return geminiOmniCost(pricing[resolution], options);
    }

    if (modelId === 'hailuo-2.3') {
        const mode = options.mode === 'pro' ? 'pro' : 'standard';
        const resolution = options.resolution === '1080P' ? '1080P' : '768P';
        const duration = options.durationSeconds === 10 ? 10 : 6;
        const table = VIDEO_MODELS['hailuo-2.3'].pricing[mode][resolution];
        return duration in table ? table[duration as keyof typeof table] : table[6];
    }

    if (modelId === 'grok-imagine-video') {
        const pricingTable = VIDEO_MODELS['grok-imagine-video'].pricing;
        const resolution = options.resolution && options.resolution in pricingTable
            ? options.resolution as keyof typeof pricingTable
            : '480p';
        const durationSeconds = options.durationSeconds ?? getDefaultVideoDuration(modelId);
        return creditsUp(durationSeconds * pricingTable[resolution]);
    }

    if (modelId === 'veo-3.1') {
        const resolution = options.resolution === '1080p' || options.resolution === '4k'
            ? options.resolution
            : '720p';
        // One tier, so one table. A retired tier named here is refused by the start, never
        // priced as Lite (isRetiredVeoMode).
        return VIDEO_MODELS['veo-3.1'].pricing.veo3_lite[resolution];
    }

    if (modelId === 'gemini-omni-1.1-flash') {
        const pricing = VIDEO_MODELS['gemini-omni-1.1-flash'].pricing;
        const resolution = options.resolution === '4k'
            ? '4k'
            : options.resolution === '1080p'
                ? '1080p'
                : options.resolution === '360p'
                    ? '360p'
                    : '720p';
        return geminiOmniCost(pricing[resolution], options);
    }

    if (modelId === 'wan-3.0' || modelId === 'wan-3.0-prime' || modelId === 'happywan' || modelId === 'happywan-prime') {
        // Kie bills output seconds plus reference-clip seconds; the catalog quote adds the
        // clips through its reference-adjustment pricing, and this start-path figure
        // covers a run that arrives without a quote. HappyWan Prime takes no clip.
        const pricingTable = VIDEO_MODELS[modelId].pricing;
        const resolution = options.resolution && options.resolution in pricingTable
            ? options.resolution as keyof typeof pricingTable
            : '480P';
        const durationSeconds = options.durationSeconds ?? getDefaultVideoDuration(modelId);
        return creditsUp(durationSeconds * pricingTable[resolution]);
    }

    if (modelId === 'grok-imagine-video-1.5') {
        const pricingTable = VIDEO_MODELS['grok-imagine-video-1.5'].pricing;
        const resolution = options.resolution && options.resolution in pricingTable
            ? options.resolution as keyof typeof pricingTable
            : '480p';
        const durationSeconds = options.durationSeconds ?? getDefaultVideoDuration(modelId);
        return creditsUp(durationSeconds * pricingTable[resolution]);
    }

    if (modelId === 'pixverse-v6' || modelId === 'pixverse-v6-max') {
        const table = VIDEO_MODELS[modelId].pricing;
        const resolution = options.resolution && options.resolution in table
            ? options.resolution as keyof typeof table
            : '360p';
        const durationSeconds = options.durationSeconds ?? getDefaultVideoDuration(modelId);
        const rates = table[resolution];
        return creditsUp(durationSeconds * (options.sound ? rates.withSound : rates.noSound));
    }

    // Kling 4.0 and its Flash tier take no clip here, so every run bills the no-video rate on
    // the output seconds; Vidu Q4 bills one rate per resolution, audio or not, and Gemini Omni
    // 1.2 Flash one rate per second of output.
    // LTX 2.5 Fast and Pro bill one rate per second of output by resolution, text and start
    // frame alike (docs/model-api-references/ltx-2-5.md). Kling 4.5 Preview bills one rate per
    // second of output by resolution, text and frames alike (kling-4-5-preview.md). PixVerse V7
    // bills one rate per second by resolution, audio or not, with no clip sent (pixverse-v7.md);
    // Muse Video 2.0 one rate per second at its one resolution (muse-video-2-0.md), and MAGI-2 the
    // same at 1080p, whatever references the run sends (magi-2.md).
    if (
        modelId === 'kling-4.0'
        || modelId === 'kling-4.0-flash'
        || modelId === 'vidu-q4'
        || modelId === 'gemini-omni-1.2-flash'
        || modelId === 'ltx-2.5-fast'
        || modelId === 'ltx-2.5-pro'
        || modelId === 'kling-4.5-preview'
        || modelId === 'pixverse-v7'
        || modelId === 'muse-video-2.0'
        || modelId === 'magi-2'
    ) {
        const pricingTable: Readonly<Record<string, number>> = VIDEO_MODELS[modelId].pricing;
        const resolution = options.resolution && options.resolution in pricingTable
            ? options.resolution
            : VIDEO_MODELS[modelId].resolutions[0];
        const durationSeconds = options.durationSeconds ?? getDefaultVideoDuration(modelId);
        return creditsUp(durationSeconds * pricingTable[resolution]);
    }

    // Every model must be matched explicitly. This used to fall through to Veo
    // pricing, which silently billed unmatched models at 30-250 credits/gen.
    throw new Error(`getVideoCost has no pricing branch for video model: ${modelId satisfies never}`);
}

/**
 * Whole credits for a per-second price, rounded up. Floating point lands some whole products a
 * hair over (25 × 8.8 = 220.00000000000003), which Math.ceil would bill a credit more, so the
 * product is snapped to a millionth first, as the catalog runtime's roundCost does.
 */
function creditsUp(credits: number): number {
    return Math.ceil(Math.round(credits * 1e6) / 1e6);
}

/** Calculate credits for a voiceover generation. */
export function getVoiceoverCost(
    modelId: VoiceoverModelId,
    options: {
        text?: string;
        dialogueTurns?: DialogueTurnPricingInput[];
    }
): number {
    const model = VOICEOVER_MODELS[modelId];
    const characterCount = model.supportsDialogue
        ? (options.dialogueTurns || []).reduce((total, turn) => total + turn.text.trim().length, 0)
        : (options.text || '').trim().length;

    return getVoiceoverCostForCharacters(modelId, characterCount);
}

/**
 * Credits for a voiceover of this many billed characters, as `getVoiceoverCost` counts them:
 * what the workflow canvas's audio quote prices a step by before it runs
 * (workflow-audio-quote-route-adapter-service.ts).
 */
export function getVoiceoverCostForCharacters(modelId: VoiceoverModelId, characterCount: number): number {
    return creditsUp((characterCount * VOICEOVER_MODELS[modelId].pricingPerThousandCharacters) / 1000);
}

/**
 * The run of character counts a voiceover price holds for: every count from `minCharacters`
 * to `maxCharacters` costs `costCredits` (whole credits per 1,000 characters, rounded up), so
 * the canvas asks again only once a text leaves it.
 */
export function getVoiceoverCostRange(modelId: VoiceoverModelId, characterCount: number): {
    costCredits: number;
    minCharacters: number;
    maxCharacters: number;
} {
    const rate = VOICEOVER_MODELS[modelId].pricingPerThousandCharacters;
    const costCredits = getVoiceoverCostForCharacters(modelId, characterCount);
    // The most characters a whole number of credits pays for, held to a millionth as the price is.
    const paidFor = (credits: number) => Math.floor(Math.round((credits * 1000 * 1e6) / rate) / 1e6);
    return {
        costCredits,
        minCharacters: costCredits === 0 ? 0 : paidFor(costCredits - 1) + 1,
        maxCharacters: paidFor(costCredits),
    };
}

/** Calculate credits for a sound-effect generation. */
export function getSoundEffectCost(
    modelId: SoundEffectModelId,
    durationSeconds: number
): number {
    const model = SOUND_EFFECT_MODELS[modelId];
    if ('pricingPerRequest' in model) return creditsUp(model.pricingPerRequest);
    return Math.ceil((durationSeconds * model.pricingPerMinute) / 60);
}

// ─── Helpers to check model type ──────────────────────────────────────────────

/** Returns true if the model ID is an image model. */
export function isImageModel(modelId: string): boolean {
    return modelId in IMAGE_MODELS;
}

/** Returns true if the model ID is a motion model. */
export function isMotionModel(modelId: string): boolean {
    return modelId in MOTION_MODELS;
}

/** Returns true if the model ID is a video model. */
export function isVideoModel(modelId: string): boolean {
    return modelId in VIDEO_MODELS;
}

/** Returns true if the model ID is an audio model or audio provider ID. */
export function isAudioModel(modelId: string): boolean {
    if (modelId in AUDIO_MODELS) {
        return true;
    }

    return Object.values(AUDIO_MODELS).some((model) => model.apiModelId === modelId);
}

/** Returns true if the model ID is a voiceover model or voiceover provider ID. */
export function isVoiceoverModel(modelId: string): boolean {
    if (modelId in VOICEOVER_MODELS) {
        return true;
    }

    return Object.values(VOICEOVER_MODELS).some((model) => model.apiModelId === modelId);
}

/** Returns true if the model ID is a sound-effect model or sound-effect provider ID. */
export function isSoundEffectModel(modelId: string): boolean {
    if (modelId in SOUND_EFFECT_MODELS) {
        return true;
    }

    return Object.values(SOUND_EFFECT_MODELS).some((model) => model.apiModelId === modelId);
}

export type AudioGenerationKind = 'voiceover' | 'sound-effect' | 'audio';

/**
 * Which kind of sound an audio generation is. Voiceovers and sound effects are
 * both stored as `audio`, so the model is what tells them apart; audio from a
 * model in neither table is plain audio.
 */
export function getAudioGenerationKind(modelId: string | null | undefined): AudioGenerationKind {
    if (modelId && isVoiceoverModel(modelId)) return 'voiceover';
    if (modelId && isSoundEffectModel(modelId)) return 'sound-effect';
    return 'audio';
}
