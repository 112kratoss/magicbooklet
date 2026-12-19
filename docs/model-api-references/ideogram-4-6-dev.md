# Ideogram 4.6 Dev — verified provider evidence (2026-12-19)

Captured on 2026-12-19 from `https://docs.kie.ai/market/ideogram/v4-6-dev-text-to-image.md` and
`v4-6-dev-edit.md` (OpenAPI bodies) and the market page `https://kie.ai/ideogram-v4-6-dev`
(`pricingDesc`). Raw copies: `UGC copy/archive/kie-models-2026-12-19/evidence/`
(`full_ideogram_v4-6-dev-*.md`, `pricingDesc-2026-12-19.txt`). Listed by Kie on 2026-12-18
(sitemap `lastmod`). Maker: Ideogram, already named by the app (Ideogram V3, Character).

## Provider ids

| App id | Shape | `model` enum | `required` |
| --- | --- | --- | --- |
| `ideogram-4.6-dev` | Text | `ideogram/v4-6-dev-text-to-image` | `prompt` |
| `ideogram-4.6-dev` | Edit (any picture) | `ideogram/v4-6-dev-edit` | `prompt`, `image_url` |

Zero-cost probes (`input: {}`) on 2026-12-19 answered `422 prompt is required` (text) and
`422 image_url is required` (edit), and `not-a-model/xyz` answered "not supported": both ids are
live and no task was created.

## Inputs

- `prompt` — `minLength: 1`, `maxLength: 5000` on both (text :246-249, edit :265-268).
- `image_size` — a preset (`auto`, `square_hd` 1024², `square` 512², `portrait_4_3` 768×1024,
  `portrait_16_9` 576×1024, `landscape_4_3` 1024×768, `landscape_16_9` 1024×576) or
  `{"width": W, "height": H}`, "each side 256–4096 px and a multiple of 32; the long side may be at
  most 6 times the short side". Text `auto` is 2048×2048; edit `auto` is the source picture's size,
  and "Only with `auto` are the parts of the source image you did not ask to change kept as they
  are" (edit description, :45-72). "4K output is only available with a custom size larger than
  2048×2048 (total pixels)" (text description, :64-65).
- `enable_prompt_expansion` (text only) — default `true`, "your prompt is first rewritten into a
  more detailed description". The edit endpoint refuses it: `enable_prompt_expansion is not
  supported by Ideogram 4.6 Dev` (edit :140-141).
- `image_url` (edit) — "JPG, PNG or WEBP, up to 30 MB; the long side may be at most 6 times the
  short side" (:276-285). `reference_image_urls` — 0–4, "Same requirements as `image_url`"
  (:286-292).
- `seed` — not sent. Unsupported fields return 422 (`num_images`, `quality`, `mask_url`,
  `enable_safety_checker` … "is not supported by Ideogram 4.6 Dev").

## Price (`pricingDesc`, 2026-12-19)

```
Ideogram 4.6 Dev is billed per image by output size: 5 credits ($0.025) for 2K (output up to 2048×2048 pixels) and 10 credits ($0.05) for 4K (output larger than 2048×2048 pixels). Failed generations are not charged.
```

No per-picture charge for inputs, no "limited-time" or "% off" wording.

## Shipped (2026-12-19)

- App id `ideogram-4.6-dev`, hand-written body in `startImageGeneration`, maker Ideogram; on web
  and mobile.
- 2K (5 credits) and 4K (10 credits) at 1:1, 4:3, 3:4, 16:9, 9:16, 3:2 and 2:3, always sent as a
  custom width and height (`IDEOGRAM_4_6_IMAGE_SIZES` in `src/lib/models.ts`): every 2K size holds
  at most 2048×2048 pixels and every 4K size more, so the quote is the bill.
- Any attached picture makes an edit: the first goes as `image_url`, up to four more as
  `reference_image_urls` (five pictures in all).
- Text runs send `enable_prompt_expansion`, off when the prompt locks exact wording, as Ideogram V3's
  `expand_prompt` is; edits send no such field.
- Not offered: `auto` (an edit's `auto` takes the source picture's size, so its price tier follows
  a picture the quote cannot measure). An edit therefore renders at the chosen size, and areas it
  was not asked to change may be redrawn rather than kept pixel for pixel.
- Enhance has its own playbook (intent-compact profile): Ideogram's own pages (docs.ideogram.ai
  "Prompting Basics", "Prompt structure", "Text in images", "Edit", read 2026-12-19) and Runware's
  Ideogram 4.6 guides (`runware.ai/docs/models/ideogram-4-6/guides/`, read 2026-12-19). Our
  summary: the image type first, then the subject and its place, the setting, the light and one
  style; sentences, not tags, main idea first; every rendered word in double quotes, early, with its
  place and a described type style; with pictures attached the prompt is an edit instruction (the
  change, where each element comes from, what stays).
