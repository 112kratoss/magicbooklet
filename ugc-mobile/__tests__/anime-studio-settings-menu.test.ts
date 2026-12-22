import { describe, expect, it, vi } from 'vitest';

import { ANIME_STUDIO_DEFAULT_SETTINGS } from '../lib/anime-studio-policy/anime-studio-policy';
import {
  animeStudioSettingsLabel,
  animeStudioSettingsSpoken,
  buildAnimeStudioSettingsMenu,
} from '../lib/anime-studio-settings-menu';
import { nativeMenuRows, type NativeMenuAction } from '../lib/native-menu';

const actions = (menu: ReturnType<typeof buildAnimeStudioSettingsMenu>) => nativeMenuRows(menu)
  .flatMap((row): NativeMenuAction[] => (row.kind === 'action' ? [row.action] : []));

describe("the Anime Studio chip's menu", () => {
  it('says the settings short on the chip and in full to a screen reader', () => {
    expect(animeStudioSettingsLabel(ANIME_STUDIO_DEFAULT_SETTINGS)).toBe('10 s · 480p');
    expect(animeStudioSettingsSpoken({ durationSeconds: 45, quality: '1080p' })).toBe('45 seconds, 1080p');
  });

  it('lists every length, then every quality, with the ones in use marked', () => {
    const menu = buildAnimeStudioSettingsMenu(ANIME_STUDIO_DEFAULT_SETTINGS, () => undefined);
    expect(menu.sections.map((section) => section.title)).toEqual(['Length', 'Quality']);
    expect(actions(menu).map((action) => [action.label, action.checked])).toEqual([
      ['5 seconds', false],
      ['10 seconds', true],
      ['15 seconds', false],
      ['30 seconds', false],
      ['45 seconds', false],
      ['480p', true],
      ['1080p', false],
    ]);
  });

  it('changes only what was picked', () => {
    const onChange = vi.fn();
    const rows = actions(buildAnimeStudioSettingsMenu(ANIME_STUDIO_DEFAULT_SETTINGS, onChange));
    rows.find((action) => action.label === '5 seconds')!.onSelect();
    rows.find((action) => action.label === '1080p')!.onSelect();
    expect(onChange.mock.calls).toEqual([[{ durationSeconds: 5 }], [{ quality: '1080p' }]]);
  });
});
