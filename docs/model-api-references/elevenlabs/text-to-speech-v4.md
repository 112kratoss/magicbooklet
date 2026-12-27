# ElevenLabs v4 and v4 Turbo: verified provider evidence (2026-12-27)

Read on 2026-12-26 and 2026-12-27 from `https://docs.kie.ai/market/elevenlabs/text-to-speech-v4.md` and
`…/text-to-speech-v4-turbo.md` (OpenAPI bodies) and the market page `https://kie.ai/elevenlabs-v4`. The two
pages differ in their title, `model` and wording alone (diffed). Raw copy:
`UGC copy/archive/ai-editor-plan-2026-12-27/evidence/`. Maker: ElevenLabs.

## Provider ids

| App id | `model` enum | What for |
| --- | --- | --- |
| `text-to-speech-v4` | `elevenlabs/text-to-speech-v4` | "the quality-first ElevenLabs voice model" |
| none | `elevenlabs/text-to-speech-v4-turbo` | "the low-latency version of Eleven v4" |

Turbo is not in the app: up to 89 characters both are sold for 1 credit, so it would be a choice that
changes nothing for a line in a film.

Not probed with `input: {}`: the schema marks no field of `input` as required, and such an input can start
a paid task ([model-onboarding.md](../../model-onboarding.md), "Probe").

## Inputs

`additionalProperties: false`, on the request and on `input`: a field of the older voices (`style`, `speed`,
`timestamps`) is refused.

- `text`: up to 10,000 characters, "**Required when `dialogue` is not provided.**" Takes inline tags that
  direct the voice (`[laughs]`, `[whispers]`, `[sighs]`, `[excitedly]`), which "count toward the length like
  normal characters".
- `voice`: a voice id. Twenty are listed, with a free sample of each at
  `https://static.aiquickdraw.com/elevenlabs/voice/<voice_id>.mp3` (all twenty answered 200, 16 to 46 KB, on
  2026-12-27). "You can also pass the voice name from this list."
- `stability` 0 to 1, default 0.5. `similarity_boost` 0 to 1, default 0.75.
- `language_code`: "**Omit this field for automatic detection.**" Not sent.
- `dialogue` (several speakers) and `audio_effects` (filters, noise, rooms, at no extra cost) are not sent.

Result: `resultJson.resultUrls`, as every market model's. Usually 4 to 12 seconds.

## Price (`kie.ai/elevenlabs-v4`, 2026-12-27)

```
ElevenLabs Eleven v4: 11.2 credits per 1,000 characters (≈ $0.056), billed by actual character count — 30% below official pricing.
ElevenLabs Eleven v4 Turbo: 5.6 credits per 1,000 characters (≈ $0.028), billed by actual character count — 30% below official pricing.
Failed async generations consume 0 credits
```

The price follows the text to the character, as ours does (`getVoiceoverCostForCharacters`).

## Used by

The video editor (`src/lib/video-edit-sound-start-service.ts`): one speaker, `text` and `voice`, up to 5,000
characters. No run has been made with either model yet.
