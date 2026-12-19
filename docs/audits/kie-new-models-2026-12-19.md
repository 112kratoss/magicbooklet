# Kie.ai — new models since 2026-12-12 (2026-12-19)

A pass over Kie's model sitemap (`kie.ai/sitemaps/models-0.xml`, 137 slugs; 134 on 2026-12-12)
against production's release `kling-4-5-preview-20261216` (27 image, 29 video and 2 motion
entries). The listing dates are the sitemap's `lastmod`.

## Method

Each market page's `pricingDesc` (never `pricingDescCn`); the OpenAPI bodies at
`docs.kie.ai/market/<path>.md`, whose paths came from `docs.kie.ai/llms.txt`; and a zero-cost
`input: {}` probe of every new id (each spec names a required field): the six ids answered 422
"… is required", a made-up id answered 422 "not supported", and no task was created. Raw copies:
`UGC copy/archive/kie-models-2026-12-19/evidence/` (specs, `pricingDesc-2026-12-19.txt`,
`slugs-2026-12-19.txt`, `sitemap.xml`).

## Added by release `kie-models-20261219` (not yet published)

| Model (listed) | App id | Provider ids | Credits | Evidence |
| --- | --- | --- | --- | --- |
| **PixVerse V7** (12-15) | `pixverse-v7` | `pixverse-v7/{text,image,reference}-to-video` | 7.2 / 14.2 / 28.4 / 53.4 per second (480p / 720p / 1080p / 2K), sound on or off | `pixverse-v7.md` |
| **Muse Video 2.0** (12-18) | `muse-video-2.0` | `muse/video-2-0` | 6 per second (720p) | `muse-video-2-0.md` |
| **Ideogram 4.6 Dev** (12-18) | `ideogram-4.6-dev` | `ideogram/v4-6-dev-{text-to-image,edit}` | 5 / 10 per picture (2K / 4K) | `ideogram-4-6-dev.md` |

Muse Video 2.0 is web only: Meta is a new maker, and the apps name the companies a run's data
goes to (`ugc-mobile/lib/ai-data-consent.ts`) only in a store build or OTA. What the release
leaves out, and why:

- **PixVerse V7**'s reference clips (each clip's seconds are billed on top of the output) and
  tracks, its `auto` ratio, and 30 pictures (the app offers ten).
- **Muse Video 2.0**'s `auto` ratio and `duration: -1` (neither can be priced before the run),
  reference clips and tracks (free on Kie's page, not yet wired), `previous_video`, and 20 pictures
  (the app offers ten).
- **Ideogram 4.6 Dev**'s `auto` size: an edit's `auto` takes the source picture's size, and with it
  the price tier, which the quote cannot measure.

## Listed, not added

- **Kling 4.5** (12-16, `kling-4-5`): only the Kling 4.5 Preview endpoints exist, which the app
  already runs. Its prices still read 8.8 / 35.4 per second under "Limited-Time Offer", the figures
  pinned on 2026-12-16 (`kling-4-5-preview.md`): no repricing yet.
- **Seed3D 3.0** (12-16): 3D models (GLB), outside the catalog's image, video and motion kinds.
- **GPT 6.3 Astra** (12-12): a chat model, not media.
