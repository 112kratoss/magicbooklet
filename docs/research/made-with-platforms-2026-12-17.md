# Made With: platforms and their current models (2026-12-17)

Why: the owner asked for "a research on the available platforms and all supported models" before Made With shows a logo beside each platform, on the composer and on Home. This is the state of the platforms a creator might name under Made With, against what our catalog lists (`source_tools` and `source_tool_models` on production, 63 tools, 28 featured; code fallbacks `FALLBACK_SOURCE_TOOLS` in `src/lib/source-tools.ts` and `POST_COMPOSER_SOURCE_OPTIONS` in `ugc-mobile/lib/post-new-view-model.ts`).

Nothing here is applied. Refreshing the catalog is a Supabase migration plus both fallback lists: a risky diff under the review rule, so it waits for the owner's word.

## Platforms, newest models first

| Platform | Current models (newest first) | Our catalog | Sources |
|---|---|---|---|
| Midjourney | V8.2 (default since 2026-07-24), V8.1, V7, Niji 8 (2026-11-25), Video V1 | Listed; versions behind | [itechguides](https://www.itechguides.com/midjourney-8-incoming-v8-2-has-arrived-with-faster-performance-and-a-new-model-generation/), [emergent: Niji 8](https://emergent.sh/news/midjourney-niji-v8-launches-built-anime) |
| Runway | Gen-4.5 (latest; there is no Gen-5), Gen-4, Aleph | Listed; a user-made "Gen-3" row exists | [Runway research](https://runwayml.com/research/introducing-runway-gen-4.5) |
| Google Flow | Veo 3.1 Lite / Fast / Quality, Gemini Omni, Nano Banana 2 Lite / 2.1 / Pro | Listed | [Google blog](https://blog.google/innovation-and-ai/models-and-research/google-labs/flow-updates-february-2026/), [Flow help](https://support.google.com/flow/answer/16352836) |
| OpenAI (ChatGPT) | ChatGPT Images 2.5 (GPT-Image-2.5, 2026-09-08). The Sora app closed 2026-03-24 | Sora should move to historical | [OpenAI](https://openai.com/index/introducing-chatgpt-images-2-5/), [Axios: Sora](https://www.axios.com/2026/03/24/openai-discontinue-sora-video-app) |
| Kling AI | 4.5 Preview (2026-12-14), 4.0, 4.0 Flash, Image 4.0, 3.0 Omni | Listed; a user-made "4.5" row exists | [Zawya: 4.5 Preview](https://www.zawya.com/en/press-release/asia-press-releases/kling-ai-launches-kling-4.5-preview-bringing-45-second-video-generation-and-cost-effective-draft-mode-to-creators-2942062), [nocode.mba: 4.0](https://www.nocode.mba/ai-release-tracker/releases/kling-4-0) |
| Higgsfield | Soul 2.0 (own), plus Seedance 2.5, Kling, FLUX 3 and others it hosts | Listed | [Higgsfield](https://higgsfield.ai/blog/SOUL-2.0-Realistic-AI-Image-Generator-for-Creative-Direction) |
| Freepik → Magnific | Renamed Magnific; Mystic, Krea 2 / 3 hosted | Listed as Freepik; alias added for Magnific | [Magnific: Krea 2](https://www.magnific.com/krea-2) |
| Leonardo | Lucid Origin, Lucid Realism, Phoenix 1.0, Motion 2.0, partner Seedream 5.0 Pro | Listed | [Leonardo models](https://www.leonardo.ai/models) |
| Black Forest Labs | FLUX 3 (2026-07-23, early access), FLUX.2 family | Listed | [VentureBeat](https://venturebeat.com/ai/black-forest-labs-launches-flux-3-capable-of-generating-images-and-20-second-video-with-audio-but-in-limited-release-to-start/) |
| Ideogram | 4.5 (2026-09-30), 4.0 | Listed; behind | [AlternativeTo](https://alternativeto.net/news/2026/10/ideogram-4-5-introduces-multi-turn-editing-at-native-2k/) |
| Krea | Krea 2 Large / Medium, K2 Turbo / Raw, Krea 3 | Listed | [Krea](https://www.krea.ai/index/krea-2-on-artificial-analysis) |
| Luma (Dream Machine) | Ray3.2 (2026-06), Ray3.14, Ray3, Ray3 Modify | Listed at Ray 2: stale | [Luma: Ray 3.2](https://lumalabs.ai/news/introducing-ray-3-2), [Business Wire: Ray3.14](https://www.businesswire.com/news/home/20260126744711/en) |
| Pika | H3 Flex (2026-10-29), 2.5 | Listed | [HackerNoon](https://hackernoon.com/pika-h3-flex-brings-more-control-to-ai-video-generation) |
| ByteDance Dreamina / CapCut | Seedance 2.5 (2026-07-31), Seedream 5.0 Pro | Listed; a user-made "seedance 2.0" row exists | [CapCut newsroom](https://www.capcut.com/newsroom/giving-creators-more-control-with-dreamina-seedance-2-5-and-dola-seedream-5-0-pro) |
| Adobe Firefly | Firefly Image 5, Video, plus partner models (Google, OpenAI, Luma, Runway, others) | Listed | [TechCrunch](https://techcrunch.com/2025/10/28/adobe-firefly-image-5-brings-support-for-layers-will-let-creators-make-custom-models/), [Adobe partner models](https://helpx.adobe.com/firefly/get-set-up/learn-the-basics/non-adobe-models-in-adobe-products.html) |

## Platforms not yet in the catalog

Each is now branded in the tile table (`ugc-mobile/lib/source-tool-brand/source-tool-brand.ts`), so a creator who types one gets a proper tile today.

- **Hedra**: talking-character video ([Hedra](https://hedra.com/blog/best-ai-video-generators)).
- **Moonvalley**: Marey, a licensed-data video model ([Slashdot](https://slashdot.org/software/p/Marey/alternatives)).
- **Meta AI / Vibes**: Meta's AI video feed and creation studio ([ContentGrip](https://www.contentgrip.com/meta-vibes-standalone-ai-video/)).
- **OpenArt**: an image and video aggregator.
- **Magnific**: Freepik's new name. It is an alias for now, not a row of its own.

## Already covered by our Kie catalog

Wan 3.0, Vidu Q4, PixVerse V6 and V6 Max, LTX 2.5, Grok Imagine 1.5, MiniMax H3, Hailuo 2.3 and Qwen Image 3.0 are current there. Nothing to add for them under Made With.

## Proposed catalog refresh (not applied)

1. Add the newer models:
   - Midjourney V8.2 and Niji 8
   - Kling 4.5 Preview
   - Luma Ray3.2, Ray3.14 and Ray3
   - Ideogram 4.5
   - Pika H3 Flex
   - Seedance 2.5 and Seedream 5.0 Pro
   - ChatGPT Images 2.5
   - FLUX 3
2. Move Sora to `historical` and Luma Ray 2 to `legacy`.
3. Add Hedra and Moonvalley as tools, with Magnific as Freepik's alias.
4. Merge the user-made duplicates into the catalog rows they stand for:
   - "superkling" and Kling "4.5" → Kling 4.5 Preview
   - "seedance 2.0" → Seedance 2.5
   - Runway "Gen-3" → Runway's own Gen-3 row
5. Mirror all of it in `FALLBACK_SOURCE_TOOLS` and `POST_COMPOSER_SOURCE_OPTIONS`.

## Logos

The tiles are lettered monograms in each brand's colour, and every tile reads at 4.5:1 or better (`src/__tests__/source-tool-brand.test.ts`). The app's own creations show the app icon.

Real brand marks would come from Simple Icons (npm `simple-icons`, CC0), but that package is not installed or cached here. Adding it is a download the owner has to approve. The marks would then drop into the same tile component, with no other change.

Trademark note: the brand names and marks belong to their owners. Here they only identify which tool made a post, the same way the platforms' own "made with" credits do.
