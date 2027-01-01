function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function readJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/**
 * Where Kie puts a Suno sound's file (docs/model-api-references/suno-sounds.md). Every other market model
 * answers with `resultUrls`; these answer with the clips themselves, `response.data[]` of the task, and one
 * asked for comes back as two. The first that is written is the one that is kept: a clip still being
 * written has an empty `audio_url`, and its `stream_audio_url` is a stream and no file.
 */
export function readSoundClipUrl(task: unknown): string | null {
  if (!isRecord(task)) return null;
  for (const answer of [task.response, readJson(task.resultJson)]) {
    const clips = isRecord(answer) && Array.isArray(answer.data) ? answer.data : [];
    for (const clip of clips) {
      if (isRecord(clip) && typeof clip.audio_url === 'string' && clip.audio_url.trim() !== '') return clip.audio_url.trim();
    }
  }
  return null;
}
