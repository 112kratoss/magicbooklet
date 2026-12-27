import { ImagePlus } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';

import { StudioBox, StudioPicture, StudioTemplateScreen } from '@/components/studio-template-screen';
import { AppText, SecondaryButton } from '@/components/ui';
import { showActionSheet } from '@/lib/action-sheet';
import { isAnimeStudioIdeaTooLong } from '@/lib/anime-studio-policy/anime-studio-policy';
import {
  addMangaPages,
  inPageNameOrder,
  MANGA_MAX_PAGES,
  MANGA_NOTE_LABEL,
  MANGA_NOTE_PLACEHOLDER,
  MANGA_PAGES_HINT,
  MANGA_TO_ANIME_NAME,
  MANGA_TO_ANIME_TAGLINE,
  MANGA_TO_ANIME_TEMPLATE_ID,
  mangaPagesLeftOutNote,
  moveMangaPage,
  removeMangaPage,
  type MangaPageChoice,
} from '@/lib/manga-to-anime-policy/manga-to-anime-policy';
import { pickMediaList } from '@/lib/media';
import { appTheme, mediaColors } from '@/lib/theme';
import { useStudioRun, type PickedPicture } from '@/lib/use-studio-run';

type Page = MangaPageChoice<PickedPicture>;

let pagesPicked = 0;
const nextPageId = () => `page-${(pagesPicked += 1)}`;

/**
 * Manga to anime in the app: one to four comic pages in story order, a note if the person wants to
 * add one, and one price. The server reads the panels, colours the first and films it; the screen
 * starts the run and follows it (`lib/use-studio-run.ts`). A page is moved or taken out from the
 * menu its picture opens. The web's page is `src/components/templates/MangaToAnimeClient.tsx`.
 */
export function MangaToAnimeScreen() {
  const [note, setNote] = useState('');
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
    ready: pages.length > 0 && !isAnimeStudioIdeaTooLong(note),
    pictures: pages.map(({ page }) => page),
    given: (pictures) => ({ idea: note, pictures }),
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
    </StudioTemplateScreen>
  );
}
