import { router } from 'expo-router';
import { ArrowRight } from 'lucide-react-native';
import type { ComponentType } from 'react';
import { Pressable, View } from 'react-native';

import animeStudioPoster from '../assets/images/anime-studio-poster.jpg';
import inTheHoodPoster from '../assets/images/in-the-hood-poster.jpg';
import animeStudioLoop from '../assets/video/anime-studio-loop.mp4';
import inTheHoodLoop from '../assets/video/in-the-hood-loop.mp4';

import { BundledClipLoop } from '@/components/bundled-clip-loop';
import { AppText, Card, Pill } from '@/components/ui';
import { ANIME_STUDIO_NAME, ANIME_STUDIO_TAGLINE } from '@/lib/anime-studio-policy/anime-studio-policy';
import { IN_THE_HOOD_NAME, IN_THE_HOOD_TAGLINE } from '@/lib/in-the-hood-policy/in-the-hood-policy';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';

/**
 * The shape of the preview on a studio template's card: a strip, about 140pt tall on a phone, so the
 * card stays short. A shape and not a height, so a wider card never cuts the clip down to its middle.
 */
const PREVIEW_ASPECT_RATIO = 2.5;

/**
 * The card of a template Anime Studio's engine makes, on Templates: it has no catalog row, so it is
 * drawn on its own. Its preview plays by itself and ships with the app: a few seconds of a clip the
 * template made (owner, 2026-12-22). Shorter than a one-tap template's card, by the owner's word the
 * same day: a lower preview, and the name, "New" and the way in on one line, which wraps for larger
 * text.
 */
export function StudioCatalogCard({ route, name, tagline, action, clip, firstFrame }: {
  route: string;
  name: string;
  tagline: string;
  /** What pressing it does. */
  action: string;
  clip: number;
  firstFrame: number;
}) {
  const theme = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}. ${tagline} ${action}`}
      onPress={() => router.push(route as never)}
      style={({ pressed }) => ({ opacity: pressed ? appTheme.opacity.pressed : 1 })}
    >
      <Card padding="sm" style={{ gap: 10 }}>
        <View style={{ aspectRatio: PREVIEW_ASPECT_RATIO, borderRadius: appTheme.radii.md, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: theme.colors.surfaceStrong }}>
          <BundledClipLoop clip={clip} firstFrame={firstFrame} />
        </View>
        <View style={{ gap: 4, paddingHorizontal: 4, paddingBottom: 4 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 4 }}>
            <AppText variant="cardTitle" heading>{name}</AppText>
            <Pill label="New" />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginLeft: 'auto' }}>
              <AppText variant="label">{action}</AppText>
              <ArrowRight color={theme.colors.text} size={appTheme.icon.sm} />
            </View>
          </View>
          <AppText variant="bodySm" color="muted" numberOfLines={2}>{tagline}</AppText>
        </View>
      </Card>
    </Pressable>
  );
}

/** Its preview is a clip of ours with characters of its own (owner, 2026-12-22). */
function AnimeStudioCard() {
  return (
    <StudioCatalogCard
      route="/templates/anime-studio"
      name={ANIME_STUDIO_NAME}
      tagline={ANIME_STUDIO_TAGLINE}
      action="Make a scene"
      clip={animeStudioLoop}
      firstFrame={animeStudioPoster}
    />
  );
}

/** The clip is a tall one and the card a wide strip, so it plays the clip's three scenes side by side. */
function InTheHoodCard() {
  return (
    <StudioCatalogCard
      route="/templates/in-the-hood"
      name={IN_THE_HOOD_NAME}
      tagline={IN_THE_HOOD_TAGLINE}
      action="Make a clip"
      clip={inTheHoodLoop}
      firstFrame={inTheHoodPoster}
    />
  );
}

/**
 * The templates Anime Studio's engine makes, as Templates shows them ahead of the catalog's own: a
 * new one is its card and a line here. The web's list is `src/components/templates/studio-template-cards.ts`.
 */
export const STUDIO_TEMPLATE_CARDS: ReadonlyArray<Readonly<{ template: string; Card: ComponentType }>> = [
  { template: 'anime-studio', Card: AnimeStudioCard },
  { template: 'in-the-hood', Card: InTheHoodCard },
];
