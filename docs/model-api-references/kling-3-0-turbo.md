# Kling 3.0 Turbo (Kie `kling/v3-turbo-text-to-video`, `kling/v3-turbo-image-to-video`)

What Kie's two pages for the model said when read on 2026-12-14, in our words, for the one fact
the app's prompt enhancer and creator page rest on. Not a full capture of the endpoints.

- Pages: `docs.kie.ai/market/kling/v3-turbo-text-to-video` and
  `docs.kie.ai/market/kling/v3-turbo-image-to-video`. Both post to
  `/api/v1/jobs/createTask`.
- **Audio.** Each page's overview is one sentence: "Output videos always include an audio track;
  there is no option to turn it off." The request example sends `prompt`, `duration`,
  `aspect_ratio` and `resolution`, with no sound field.
- **Speech in the prompt.** The example prompt on both pages has two people speak, each line in
  double quotes after "says,". The pages do not otherwise describe how speech is written.

## What the app does with it

- `kling-3.0-turbo` keeps `supportsSound: false` in the catalog: there is no switch to offer.
- The creator page shows "This model always generates audio" for it
  (`ALWAYS_ON_AUDIO_VIDEO_MODELS` in `src/lib/client-generation-models.ts`).
- The prompt enhancer's playbook has `audioBehavior: 'always'`: a creator's spoken line is kept,
  in double quotes, and the sound is written or quiet room tone is asked for. Until 2026-12-14
  the playbook held the route silent and Enhance took the line out.

## Not checked

Whether a prompt that asks for silence gets a silent track, and how well the model speaks a quoted
line: both need a paid run.
