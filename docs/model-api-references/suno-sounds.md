# Suno Sounds: verified provider evidence (2026-12-27)

Captured on 2026-12-27 from `https://docs.kie.ai/suno-api/generate-sounds.md` (OpenAPI body),
`https://docs.kie.ai/market/common/get-task-detail.md`, `https://docs.kie.ai/suno-api/generate-music-callbacks.md`
and the market page `https://kie.ai/music-api`. Raw copies:
`UGC copy/archive/ai-editor-plan-2026-12-27/evidence/`. Maker: Suno, by Kie's price table (`provider`), which
calls it "Suno, Generate sounds".

It is what makes a sound effect on Kie now. `elevenlabs/sound-effect-v2` is gone: a zero-cost probe
(`input: {}`) on 2026-12-27 answered "The model name you specified is not supported", the same words as for a
made-up name, and neither the docs nor the price table lists it.

## Provider id

| App id | `model` | `required` in `input` |
| --- | --- | --- |
| `suno-sounds` | `ai-music-api/sounds` | `prompt`, `model` |

The same probe answered `422 Please enter prompt.` for this one: the id is live and no task was created.
It runs on the shared endpoints, `jobs/createTask` and `jobs/recordInfo`.

## Inputs

- `prompt`: "Description of the sound (max 500 characters)."
- `model`: the version, one of `V5`, `V5_5`, `V6`, `V6_WILD`, `V6_MINI`, `V6_1`, `V6_1_WILD`. Sent `V6_1`:
  "clearer sound throughout the track … and closer adherence to longer, more detailed prompts".
- `sound_loop`: "Whether the generated sound loops seamlessly", default false.
- `sound_tempo`, `sound_key`, `grab_lyrics`: not sent. There is no field for a length: Suno decides it.

## Result, which is not in `resultUrls`

"When polling GET /api/v1/jobs/recordInfo, the clips are in data.response.data[] (audio_url,
stream_audio_url, image_url, id, duration)." `response` is "Parsed form of resultJson". One request makes
two clips. `src/lib/sound-provider-result.ts` reads the first with a file.

The callback has a shape of its own, with no `state`: `{ code, msg, data: { callbackType, task_id, data: [] } }`,
sent up to three times (`text`, `first`, `complete`), and for a failure `code` is not 200 and `data.data` is
absent. The app reads the task id from it and asks `recordInfo`, which has `state` as for every task, so an
early callback finds the task still running and the last one settles it.

Usually 20 to 43 seconds.

## Price (`kie.ai/music-api`, 2026-12-27)

```
Sounds costs 2.5 credits ($0.0125)
Failed async generations consume 0 credits
```

Per request, whatever comes back. Sold at 3, since a price here is whole credits.

## Used by

The video editor (`src/lib/video-edit-sound-start-service.ts`). No run has been made yet. **Before it is
relied on, one run has to show which host `audio_url` is on**: an output is fetched only from the hosts of
`MEDIA_IMPORT_HOST_ALLOWLIST`, and one on another host would be refunded a day later.
