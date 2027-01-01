/** Caption files, read and written: SubRip (.srt) and WebVTT (.vtt), as players, editors and sites pass them on. Pure. */
import { VIDEO_EDIT_LIMITS, plainVideoEditText } from './video-edit-doc';
import type { CaptionCue } from './video-edit-moments';
import type { VideoEditPlan } from './video-edit-time';

const TIME = /(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})/u;

const secondsOf = (written: string): number | null => {
  const found = TIME.exec(written);
  if (!found) return null;
  const [, hours = '0', minutes, seconds, part] = found;
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds) + Number(part.padEnd(3, '0')) / 1000;
};

/** What a caption says: without the marks a file may dress it with, and no longer than words may be. */
const plain = (lines: readonly string[]): string => plainVideoEditText(
  lines
    .map((line) => line.replace(/<[^>]*>|\{\\[^}]*\}/gu, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&nbsp;', ' ').replaceAll('&amp;', '&').replace(/[\u0000-\u001f\u007f]/gu, ' ').trim())
    .filter(Boolean)
    .join('\n'),
  VIDEO_EDIT_LIMITS.wordsLength,
  true,
).trim();

/** The captions of a file in either way of writing them, in order. What is not one is passed over. */
export function readCaptions(file: string): CaptionCue[] {
  const lines = file.replace(/^\ufeff/u, '').split(/\r\n|\r|\n/u);
  const cues: CaptionCue[] = [];
  for (let index = 0; index < lines.length; index++) {
    const [from, to] = lines[index].split('-->');
    const [start, end] = [secondsOf(from), to === undefined ? null : secondsOf(to)];
    if (start === null || end === null || end <= start) continue;
    const said: string[] = [];
    while (index + 1 < lines.length && lines[index + 1].trim() !== '' && !lines[index + 1].includes('-->')) said.push(lines[++index]);
    // A file with no empty line between two has the number of the next at its end.
    if (lines[index + 1]?.includes('-->') && /^\d+$/u.test(said[said.length - 1]?.trim() ?? '')) said.pop();
    const words = plain(said);
    if (words) cues.push({ start, end, words });
  }
  return cues.sort((a, b) => a.start - b.start);
}

const written = (seconds: number): string => {
  const all = Math.round(seconds * 1000);
  const two = (value: number) => String(value).padStart(2, '0');
  return `${two(Math.floor(all / 3_600_000))}:${two(Math.floor(all / 60_000) % 60)}:${two(Math.floor(all / 1000) % 60)},${String(all % 1000).padStart(3, '0')}`;
};

/** The captions on a film. */
export const captionsOf = (plan: VideoEditPlan): CaptionCue[] => plan.texts
  .filter(({ item }) => item.caption)
  .map(({ item, start, end }) => ({ start, end, words: item.accent ? item.words.replaceAll('*', '') : item.words }))
  .sort((a, b) => a.start - b.start);

/** Captions as a file every player and site takes. A caption ends at the first empty line, so none may stand inside one. */
export const writeCaptions = (cues: readonly CaptionCue[]): string => cues
  .map(({ start, end, words }, index) => `${index + 1}\n${written(start)} --> ${written(end)}\n${words.replaceAll('-->', '→').split('\n').filter((line) => line.trim() !== '').join('\n')}\n`)
  .join('\n');
