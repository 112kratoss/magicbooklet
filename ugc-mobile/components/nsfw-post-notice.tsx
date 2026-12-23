import { Linking, Platform, View } from 'react-native';
import { AppText, Pill, PrimaryButton, SecondaryButton } from '@/components/ui';
import { ShowcaseMediaPreview } from '@/components/showcase-media-preview';
import { env } from '@/lib/env';
import { canRevealNsfwInApp } from '@/lib/nsfw-reveal-policy';
import { PROJECT_WORDS, projectOfMedia } from '@/lib/post-project-policy/post-project-policy';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import type { NsfwReveal } from '@/lib/use-nsfw-reveal';

/**
 * The body of a post its creator marked NSFW, drawn where the post's own text
 * would be. The page around it — the byline, the ⋮ with Report and Block, save
 * and share — stays: the posts most likely to be reported keep the way to
 * report them. The original is the page's to hold (`useNsfwReveal`): its
 * thread, its Details page and its recipe wait for it too (D4, 2026-10-27).
 */
export function NsfwPostNotice({
  postId,
  width,
  reveal,
  onOpenRecipe,
  onOpenShots,
}: {
  postId: string;
  /** The column the notice is drawn in; revealed media fills it. */
  width: number;
  reveal: NsfwReveal;
  /** Opens the revealed post's Details at its recipe; offered while the revealed post carries one. */
  onOpenRecipe?: () => void;
  /** Opens the revealed post's Details, which a project's shots head; offered on a project. */
  onOpenShots?: () => void;
}) {
  const theme = useAppTheme();
  const { item, loading, error } = reveal;
  const revealAllowed = canRevealNsfwInApp(Platform.OS);
  const mediaWidth = Math.max(1, width);
  // One main button: a project's is its shots.
  const opensShots = Boolean(onOpenShots && projectOfMedia(item?.mediaItems));
  const RecipeButton = opensShots ? SecondaryButton : PrimaryButton;
  return <View style={{ gap: 16 }}>
    <Pill label="NSFW · 18+" />
    <AppText variant="pageTitle">{item?.title ?? 'Mature content'}</AppText>
    {item ? <>
      {item.body ? <AppText variant="body">{item.body}</AppText> : null}
      {item.mediaItems?.length ? <View style={{ width: mediaWidth }}><ShowcaseMediaPreview
        accent={theme.colors.primary}
        mediaItems={item.mediaItems}
        width={mediaWidth} height={mediaWidth * 1.25} radius={appTheme.radii.md}
        recyclingKey={`revealed:${postId}`} videoActivation="visible"
      /></View> : null}
      {/* A recipe on a mature post is reachable once the post is (D4): the
          cover drops it, and before this nothing showed it after a reveal. */}
      {opensShots ? <PrimaryButton label={PROJECT_WORDS.seeShots} onPress={onOpenShots} /> : null}
      {item.asset && onOpenRecipe ? <RecipeButton label="View recipe" onPress={onOpenRecipe} /> : null}
      <SecondaryButton label="Hide this post" onPress={reveal.hide} />
    </> : !revealAllowed ? <>
      <AppText variant="body">The creator marked this post NSFW. Mature posts stay covered in this app.</AppText>
    </> : <>
      <AppText variant="body">The creator marked this post NSFW. Its media and text stay hidden until you choose to reveal them.</AppText>
      <AppText variant="body" color="muted">Mature content is off by default. Adults can enable it on the Magic Booklet website, then return here to reveal individual posts.</AppText>
      <PrimaryButton label="Reveal post" loading={loading} loadingLabel="Loading…" onPress={() => void reveal.show()} />
      <SecondaryButton label="Manage on website" onPress={() => void Linking.openURL(`${env.siteUrl}/showcase/${encodeURIComponent(postId)}`)} />
    </>}
    {error ? <AppText variant="body" accessibilityRole="alert">{error}</AppText> : null}
  </View>;
}
