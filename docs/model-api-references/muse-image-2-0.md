# Muse Image 2.0 — verified provider evidence (2026-12-26)

Captured on 2026-12-26 from `https://docs.kie.ai/market/muse/image-2-0.md` (OpenAPI body) and the
market page `https://kie.ai/muse-image-2` (`pricingDesc`). Raw copies:
`UGC copy/archive/kie-additions-2026-12-26/evidence/` (`market__muse__image-2-0.md`; the price in
`UGC copy/archive/kie-model-sync-2026-12-26/kie/prices-by-docs.json`). Maker: Meta, which the app
names already for Muse Video 2.0. Line numbers below are of the saved page.

## Provider id

| App id | Shapes | `model` enum | `required` |
| --- | --- | --- | --- |
| `muse-image-2.0` | Text, 1 to 10 pictures | `muse/image-2-0` | `prompt` |

A zero-cost probe (`input: {}`) on 2026-12-26 answered `422 prompt is required`, and a made-up id
answered "not supported": the id is live and no task was created.

## Inputs

`additionalProperties: false`, and "any other field in `input`, such as `n` or `model`, returns 422"
(:169-173).

- `prompt` — `minLength: 1`, `maxLength: 32000` (:331-341). Pictures are named `@Image1` …
  `@Image10` "in array order", case-sensitive; "they must match the `images` you send" (:48-50).
- `images` — 1 to 10 links, JPEG, PNG or WebP (:444-456). No file size is documented.
- `aspect_ratio` — `auto` (default), `1:1`, `2:3`, `3:2`, `3:4`, `4:3`, `4:5`, `5:4`, `9:16`, `16:9`,
  `21:9`, `1:4`, `4:1` (:348-372).
- `resolution` — `1K` (default) or `2K`; "when `aspect_ratio` is `auto` or omitted it has no
  effect" (:415-427). 1:1 is 1024 or 2048 a side; 16:9 is 1376×768 or 2752×1536 (:85-104).
- `output_format` — `webp` (default), `png`, `jpeg` (:460-470).
- `image_size` — an exact `WxH`, which overrides the two above (:430-441). Not sent.

One picture a request; usually 30 to 65 seconds (:24-28).

**What Meta refuses** (:151-163): "A-list celebrities, national politicians and iconic characters
from major film studios, whether the prompt names them or a reference image shows them", as well as
sexual content involving minors, humiliating content of real people and deceptive content. A refused
run fails and is refunded.

## Price (`pricingDesc`, 2026-12-26)

```
Muse Image 2.0 costs 1 credit ($0.005) per image at any resolution (1K or 2K) - 50% below official pricing. Failed generations are not charged.
```

"50% below official pricing" is Kie's standing rate against Meta's; there is no "limited-time",
"until" or "% off" wording, so 1 credit is the full price.

## Shipped (2026-12-26, release `kie-additions-20261226`)

- App id `muse-image-2.0`, on the web and in the apps, on `image-v1` as Kling Image 4.0 is. The
  declarative `kie-task-v1` adapter starts a run without `startImageGeneration`, which is what writes
  each picture's place into the prompt.
- Every ratio above, 1K and 2K at 1 credit, JPG (sent as `jpeg`) or PNG. `auto` is offered at 1K alone,
  since 2K would do nothing there.
- Up to ten pictures. The start rewrites each picture's @name to the `@ImageN` of its place
  (`src/lib/muse-prompt.ts`), as for Muse Video 2.0.
- **A name counts each time it is written.** Runware's guide to the model (`reference-images`, read
  2026-12-26, in the evidence folder) says each `@ImageN` in the prompt counts toward the ten, and so
  does each picture never named. Kie's page does not say so. So a prompt that would pass ten keeps
  the first name of each picture and writes the later ones as plain `Image1`.
- **A name with no picture behind it** (`@Image3` with two pictures) is refused before a credit is held.
- Enhance has a playbook of its own, `muse-image-2.0` in `src/lib/prompt-enhancer-playbooks.ts`, from
  Kie's tips (:134-145) and Runware's four guides (prompting, text and layouts, editing, reference
  images), our own summary.
- Not offered: `image_size`, WebP output.

Not verified by a run: no picture has been made on this account.
