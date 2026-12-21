import {
  ANIME_STUDIO_DURATIONS,
  ANIME_STUDIO_QUALITIES,
  type AnimeStudioSettings,
} from '@/lib/anime-studio-policy/anime-studio-policy';
import { menuAction, type NativeMenuModel } from '@/lib/native-menu';

/** The chip's words, "10 s · 480p": on the box a scene is written in, and on the run it became. */
export function animeStudioSettingsLabel(settings: AnimeStudioSettings): string {
  return `${settings.durationSeconds} s · ${settings.quality}`;
}

/** The same, as a screen reader says it: "10 seconds, 480p". */
export function animeStudioSettingsSpoken(settings: AnimeStudioSettings): string {
  return `${settings.durationSeconds} seconds, ${settings.quality}`;
}

/** What the chip opens: a scene's length and its quality, each a list to pick one from. */
export function buildAnimeStudioSettingsMenu(
  settings: AnimeStudioSettings,
  onChange: (change: Partial<AnimeStudioSettings>) => void,
): NativeMenuModel {
  return {
    quickActions: [],
    sections: [
      {
        id: 'length',
        title: 'Length',
        items: ANIME_STUDIO_DURATIONS.map((durationSeconds) => menuAction({
          id: `length-${durationSeconds}`,
          label: `${durationSeconds} seconds`,
          checked: durationSeconds === settings.durationSeconds,
          onSelect: () => onChange({ durationSeconds }),
        })),
      },
      {
        id: 'quality',
        title: 'Quality',
        items: ANIME_STUDIO_QUALITIES.map((quality) => menuAction({
          id: `quality-${quality}`,
          label: quality,
          checked: quality === settings.quality,
          onSelect: () => onChange({ quality }),
        })),
      },
    ],
  };
}
