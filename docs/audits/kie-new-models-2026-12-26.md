# Kie new models and changes, 2026-12-26

A full read of Kie's pages (sitemap, `llms.txt`, the price table and 271 documentation pages), compared
with the read of 2026-12-16 and with the catalog production ran (`model-lists-20261225`).

| Change at Kie | Decision |
| --- | --- |
| Muse Image 2.0, `muse/image-2-0`: Meta's picture model, 1K and 2K at 1 credit, up to 10 pictures | Added (`muse-image-2.0`), web and apps: Meta is a maker the apps already name |
| HappyWan Video Prime renders 4K at 102 credits a second, and 4K HDR at 118 | 4K added; HDR not |
| Kling 4.5 Preview takes 1 to 9 reference pictures, `kling-4.5-preview/reference-to-video`, at its usual prices | Added, Preview (draft) included |
| Nano Banana 2 takes 14 pictures again (10 since 2026-10-20) | Raised to 14 |
| Kling 4.5's prompt limit is 20,000 characters with no English, and on the reference endpoint | The app holds the model to 20,000 (20,480 before) |
| Every Seedance **video** page is gone: documentation, market pages, price rows | Nothing changed here. The ids are still known to the API: an empty request for `bytedance/seedance-2-5-draft` is answered "draft_task_id is required", where a made-up id is "not supported". Seedance 1.5 Pro left the pages the same way in October 2026 |
| Hailuo 2.3's prompt limit went from 3,000 to 5,000 characters | Not changed |

No price moved on any model still listed.

Evidence and shapes: `docs/model-api-references/muse-image-2-0.md`, `kling-4-5-preview.md`, `happywan.md` and
`nano_banana2.0.md`. Release `kie-additions-20261226`, on `kling-4-5-draft-20261226`.
