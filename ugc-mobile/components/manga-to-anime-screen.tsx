import { Image } from 'expo-image';
import { ChevronDown, ImagePlus } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';

import animePicture from '../assets/images/manga-look-anime.jpg';
import film3dPicture from '../assets/images/manga-look-film-3d.jpg';

import { NativeMenu } from '@/components/native-menu';
import { StudioBox, StudioPicture, StudioTemplateScreen } from '@/components/studio-template-screen';
import { AppText, SecondaryButton } from '@/components/ui';
import { showActionSheet } from '@/lib/action-sheet';
import {
  addMangaPages,
  inPageNameOrder,
  MANGA_DEFAULT_LANGUAGE,
  MANGA_DEFAULT_LOOK,
  MANGA_LANGUAGE_HINT,
  MANGA_LANGUAGE_LABEL,
  MANGA_LANGUAGES,
  MANGA_LOOK_HINT,
  MANGA_LOOK_LABEL,
  MANGA_LOOKS,
  MANGA_MAX_PAGES,
  MANGA_NOTE_LABEL,
  MANGA_NOTE_PLACEHOLDER,
  MANGA_PAGES_HINT,
  MANGA_TO_ANIME_NAME,
  MANGA_TO_ANIME_TAGLINE,
  MANGA_TO_ANIME_TEMPLATE_ID,
  mangaLanguageName,
  mangaPagesLeftOutNote,
  moveMangaPage,
  removeMangaPage,
  type MangaLanguageId,
  type MangaLookId,
  type MangaPageChoice,
} from '@/lib/manga-to-anime-policy/manga-to-anime-policy';
import { haptic } from '@/lib/haptics';
import { pickMediaList } from '@/lib/media';
import { actionSheetFromMenu, menuAction, type NativeMenuModel } from '@/lib/native-menu';
import { appTheme, mediaColors } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import { useStudioRun, type PickedPicture } from '@/lib/use-studio-run';

type Page = MangaPageChoice<PickedPicture>;

let pagesPicked = 0;
const nextPageId = () => `page-${(pagesPicked += 1)}`;

/**
 * Manga to anime in the app: one to four comic pages in story order, a note if the person wants to
 * add one, the look it is made in, the language it is spoken in, and one price. The server reads the panels, draws the characters and
 * the places, and films the pages; the screen starts the run and follows it (`lib/use-studio-run.ts`). A page is moved or taken out from the
 * menu its picture opens. The web's page is `src/components/templates/MangaToAnimeClient.tsx`.
 */
export function MangaToAnimeScreen() {
  const [note, setNote] = useState('');
  const [look, setLook] = useState<MangaLookId>(MANGA_DEFAULT_LOOK);
  const [language, setLanguage] = useState<MangaLanguageId>(MANGA_DEFAULT_LANGUAGE);
  const [pages, setPages] = useState<Page[]>([]);
  const [leftOut, setLeftOut] = useState(0);
  const clearBox = useCallback(() => {
    setNote('');
    setPages([]);
    setLeftOut(0);
  }, []);
  const studio = useStudioRun({
    template: MANGA_TO_ANIME_TEMPLATE_ID,
    name: MANGA_TO_ANIME_NAME,
    quote: { pictureCount: pages.length },
    words: note,
    ready: pages.length > 0,
    pictures: pages.map(({ page }) => page),
    given: (pictures) => ({ idea: note, pictures, look, language }),
    clearBox,
  });
  const { locked } = studio;
  const leftOutNote = mangaPagesLeftOutNote(leftOut);

  const addPages = async () => {
    const assets = await pickMediaList('image', { allowsMultipleSelection: true });
    if (!assets.length) return;
    const picked = inPageNameOrder(assets, (asset) => asset.fileName).map((asset) => ({
      id: nextPageId(),
      page: { uri: asset.uri, mimeType: asset.mimeType ?? null, fileName: asset.fileName ?? null, sizeBytes: asset.fileSize ?? null },
    }));
    const kept = addMangaPages(pages, picked);
    setPages(kept.pages);
    setLeftOut(kept.leftOut);
  };
  const remove = (id: string) => {
    setPages((current) => removeMangaPage(current, id));
    setLeftOut(0);
  };
  const openPage = (id: string, number: number) => showActionSheet({
    title: `Page ${number}`,
    actions: [
      ...(number > 1 ? [{ label: 'Move earlier', onPress: () => setPages((current) => moveMangaPage(current, id, -1)) }] : []),
      ...(number < pages.length ? [{ label: 'Move later', onPress: () => setPages((current) => moveMangaPage(current, id, 1)) }] : []),
      { label: 'Remove', destructive: true, onPress: () => remove(id) },
    ],
  });

  return (
    <StudioTemplateScreen name={MANGA_TO_ANIME_NAME} tagline={MANGA_TO_ANIME_TAGLINE} returnTo="/templates/manga-to-anime" studio={studio}>
      <StudioBox label={MANGA_NOTE_LABEL} placeholder={MANGA_NOTE_PLACEHOLDER} words={note} onChangeWords={setNote} studio={studio}>
        {pages.map(({ id, page }, index) => (
          <Pressable
            key={id}
            accessibilityRole="button"
            accessibilityLabel={`Page ${index + 1}`}
            accessibilityHint="Moves or removes the page"
            accessibilityState={{ disabled: locked }}
            disabled={locked}
            onPress={() => openPage(id, index + 1)}
          >
            <StudioPicture uri={page.uri} removeLabel={`Remove page ${index + 1}`} locked={locked} onRemove={() => remove(id)} />
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: appTheme.spacing.unit,
                bottom: appTheme.spacing.unit,
                borderRadius: appTheme.radii.pill,
                paddingHorizontal: appTheme.spacing.unit + 2,
                backgroundColor: mediaColors.mediaChip,
              }}
            >
              <AppText variant="caption" color={mediaColors.onMedia}>{index + 1}</AppText>
            </View>
          </Pressable>
        ))}
        {pages.length < MANGA_MAX_PAGES ? (
          <SecondaryButton label="Pages" accessibilityLabel="Add pages" icon={ImagePlus} disabled={locked} onPress={() => void addPages()} />
        ) : null}
      </StudioBox>
      <AppText variant="caption" color="muted">{leftOutNote ?? MANGA_PAGES_HINT}</AppText>
      <LookPicker look={look} onChange={setLook} locked={locked} />
      <LanguagePicker language={language} onChange={setLanguage} locked={locked} />
    </StudioTemplateScreen>
  );
}

const LOOK_PICTURES: Readonly<Record<MangaLookId, number>> = { 'film-3d': film3dPicture, anime: animePicture };
/** Two side by side on the narrowest phone, and no larger than a picture needs to be to tell one look from the other. */
const LOOK_TILE_MAX_WIDTH = 160;

/** The look the film is made in: a picture of each, drawn in it, with its name under it. The web's is `MangaLookPicker.tsx`. */
function LookPicker({ look, onChange, locked }: { look: MangaLookId; onChange: (look: MangaLookId) => void; locked: boolean }) {
  const theme = useAppTheme();
  return (
    <View style={{ gap: appTheme.spacing.gap }}>
      <View style={{ gap: 2 }}>
        <AppText variant="label" heading>{MANGA_LOOK_LABEL}</AppText>
        <AppText variant="caption" color="muted">{MANGA_LOOK_HINT}</AppText>
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel={MANGA_LOOK_LABEL} style={{ flexDirection: 'row', gap: appTheme.spacing.gap }}>
        {MANGA_LOOKS.map(({ id, name }) => {
          const chosen = look === id;
          return (
            <Pressable
              key={id}
              accessibilityRole="radio"
              accessibilityLabel={name}
              accessibilityState={{ checked: chosen, selected: chosen, disabled: locked }}
              disabled={locked}
              onPress={() => {
                if (chosen) return;
                haptic.select();
                onChange(id);
              }}
              style={({ pressed }) => ({ flex: 1, maxWidth: LOOK_TILE_MAX_WIDTH, gap: 6, opacity: locked ? appTheme.opacity.disabled : pressed ? appTheme.opacity.pressed : 1 })}
            >
              <View
                style={{
                  aspectRatio: 1,
                  borderRadius: appTheme.radii.lg,
                  borderCurve: 'continuous',
                  borderWidth: 2,
                  borderColor: chosen ? theme.colors.primary : 'transparent',
                  overflow: 'hidden',
                }}
              >
                <Image source={LOOK_PICTURES[id]} contentFit="cover" style={{ width: '100%', height: '100%' }} accessibilityIgnoresInvertColors />
              </View>
              <AppText variant="label" color={chosen ? 'text' : 'muted'} selectable={false}>{name}</AppText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** The language the characters speak, on a button that opens the phone's own menu of them. The web's is `MangaLanguagePicker.tsx`. */
function LanguagePicker({ language, onChange, locked }: { language: MangaLanguageId; onChange: (language: MangaLanguageId) => void; locked: boolean }) {
  const menu: NativeMenuModel = {
    quickActions: [],
    sections: [{
      id: 'language',
      items: MANGA_LANGUAGES.map(({ id, name }) => menuAction({ id: `language-${id}`, label: name, checked: id === language, onSelect: () => onChange(id) })),
    }],
  };
  const spoken = `${MANGA_LANGUAGE_LABEL}, ${mangaLanguageName(language)}`;
  return (
    <View style={{ gap: appTheme.spacing.gap }}>
      <View style={{ gap: 2 }}>
        <AppText variant="label" heading>{MANGA_LANGUAGE_LABEL}</AppText>
        <AppText variant="caption" color="muted">{MANGA_LANGUAGE_HINT}</AppText>
      </View>
      <View style={{ alignItems: 'flex-start' }}>
        <NativeMenu
          model={menu}
          trigger="button"
          disabled={locked}
          accessibilityLabel={spoken}
          accessibilityHint="Chooses the language"
          renderButton={(open) => (
            <SecondaryButton
              label={mangaLanguageName(language)}
              trailingIcon={ChevronDown}
              accessibilityLabel={spoken}
              accessibilityHint="Chooses the language"
              disabled={locked}
              onPress={open}
            />
          )}
          onFallbackPress={() => showActionSheet(actionSheetFromMenu(MANGA_LANGUAGE_LABEL, menu))}
        />
      </View>
    </View>
  );
}
