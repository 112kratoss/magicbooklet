import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { ShowcaseMediaPreview } from '@/components/showcase-media-preview';
import { AppText, SecondaryButton } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { hexWithAlpha } from '@/lib/eased-fade';
import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import {
  clipLengthLabel,
  projectOfMedia,
  PROJECT_WORDS,
  shotCountLabel,
  shotFrame,
  shotName,
  shotPlaceLabel,
} from '@/lib/post-project-policy/post-project-policy';
import { handOverUncoveredProject, projectShotHref, shotGrid, shotsShownFirst, type ShotGrid } from '@/lib/project-shot-viewer';
import { appTheme, mediaColors } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import type { GenerationShareSourceSurface, ShowcaseMediaItem } from '@/lib/types';
import { seedProject, useProjectShots } from '@/lib/use-project-shots';
import { getViewerShareSourceSurface } from '@/lib/viewer-actions';

/**
 * What a project was made of (owner, 2026-12-23), on its Details page: every shot in play order,
 * numbered, with its title and model. A press opens the shot full screen, where it plays with what
 * it was made with, its exact prompt and a Remix of its own (`app/post/shots/[id].tsx`).
 */
export function ProjectShots({ item, active, shareSurface, width }: {
  item: ImmersivePreviewItem;
  /** Whether the page is the one on screen: its shots are read then, and not for a reel's next slide. */
  active: boolean;
  /** The page they are on, where it is not the one its item came from (a post's own page). */
  shareSurface?: GenerationShareSourceSurface;
  /** The column the grid is drawn in. */
  width: number;
}) {
  const theme = useAppTheme();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [showsAll, setShowsAll] = useState(false);
  const read = useProjectShots(item, active);
  const total = read.shots.length || projectOfMedia(item.mediaItems)?.shotCount || 0;
  if (total === 0) return null;

  // Until the shots are here the cover says their shape.
  const grid = shotGrid(shotFrame(read.shots.length ? read.shots : item.mediaItems.slice(0, 1)), width);
  const shownCount = showsAll ? total : shotsShownFirst(total, grid.columns);

  const open = (index: number) => {
    const project = read.project;
    if (!project) return;
    if (project.isNsfw) handOverUncoveredProject(project);
    else seedProject(queryClient, project, user?.id);
    router.push(projectShotHref(project, index, {
      deliveryId: item.recommendation?.deliveryId,
      surface: shareSurface ?? getViewerShareSourceSurface(item.source),
    }) as never);
  };

  return (
    <View testID="project-shots" style={{ gap: appTheme.spacing.gap }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
        <AppText heading variant="cardTitle">{PROJECT_WORDS.shots}</AppText>
        <Text style={{ color: theme.colors.muted, ...appTheme.type.bodySm, fontVariant: ['tabular-nums'] }}>
          {shotCountLabel(total)}
        </Text>
      </View>
      {read.withdrawn ? (
        <AppText variant="bodySm" color="muted">These shots are no longer on show.</AppText>
      ) : read.failed ? (
        <View style={{ gap: 10 }}>
          <AppText variant="bodySm" color="muted">Could not load the shots. Check your connection, then try again.</AppText>
          <SecondaryButton label="Try again" loading={read.retrying} loadingLabel="Loading…" onPress={read.retry} />
        </View>
      ) : (
        <View
          accessible={read.shots.length === 0}
          accessibilityLabel={read.shots.length === 0 ? 'Loading shots' : ''}
          style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: grid.gap, rowGap: appTheme.spacing.gap }}
        >
          {read.shots.length > 0
            ? read.shots.slice(0, shownCount).map((shot, index) => (
              <ShotTile key={shot.id} shot={shot} index={index} total={total} grid={grid} onPress={() => open(index)} />
            ))
            : Array.from({ length: shownCount }, (_, index) => <ShotPlaceholder key={index} grid={grid} />)}
        </View>
      )}
      {!read.failed && shownCount < total ? (
        <SecondaryButton
          disabled={read.shots.length === 0}
          label={`Show all ${shotCountLabel(total)}`}
          onPress={() => setShowsAll(true)}
        />
      ) : null}
    </View>
  );
}

function ShotTile({ shot, index, total, grid, onPress }: {
  shot: ShowcaseMediaItem;
  index: number;
  total: number;
  grid: ShotGrid;
  onPress: () => void;
}) {
  const theme = useAppTheme();
  const length = shot.mediaKind === 'video' ? clipLengthLabel(shot.durationSeconds) : '';
  const madeWith = shot.creation?.modelLabel ?? (shot.creationDeleted ? PROJECT_WORDS.deletedShot : '');
  const name = shotName(shot.shotTitle, index);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[shotPlaceLabel(index, total), shot.shotTitle?.trim(), madeWith].filter(Boolean).join(', ')}
      accessibilityHint="Opens the shot full screen"
      testID="project-shot"
      onPress={onPress}
      style={({ pressed }) => ({ width: grid.tileWidth, gap: 6, opacity: pressed ? appTheme.opacity.pressed : 1 })}
    >
      <View
        style={{
          height: grid.tileHeight,
          overflow: 'hidden',
          borderRadius: appTheme.radii.sm,
          borderCurve: 'continuous',
          backgroundColor: theme.colors.mediaPlaceholder,
        }}
      >
        <ShowcaseMediaPreview
          accent={theme.colors.primary}
          mediaItems={[shot]}
          width={grid.tileWidth}
          height={grid.tileHeight}
          radius={appTheme.radii.sm}
          recyclingKey={`project-shot:${shot.id}`}
          videoActivation="never"
          videoContentFit="cover"
        />
        <TileMark text={String(index + 1)} style={{ left: 6, top: 6 }} />
        {length ? <TileMark text={length} style={{ right: 6, bottom: 6 }} /> : null}
      </View>
      <View>
        <Text numberOfLines={1} style={{ color: theme.colors.text, ...appTheme.type.bodySm, fontWeight: '700' }}>{name}</Text>
        {madeWith ? (
          <Text numberOfLines={1} style={{ color: theme.colors.muted, ...appTheme.type.caption }}>{madeWith}</Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/** A shot's number, or its length, over its picture: the media's own colours in both schemes. */
function TileMark({ text, style }: { text: string; style: { left?: number; right?: number; top?: number; bottom?: number } }) {
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        ...style,
        minWidth: 22,
        alignItems: 'center',
        borderRadius: appTheme.radii.pill,
        backgroundColor: hexWithAlpha(mediaColors.mediaGround, 0.68),
        paddingHorizontal: 7,
        paddingVertical: 2,
      }}
    >
      <Text style={{ color: mediaColors.onMedia, ...appTheme.type.caption, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{text}</Text>
    </View>
  );
}

function ShotPlaceholder({ grid }: { grid: ShotGrid }) {
  const theme = useAppTheme();
  return (
    <View style={{ width: grid.tileWidth, gap: 6 }}>
      <View style={{ height: grid.tileHeight, borderRadius: appTheme.radii.sm, borderCurve: 'continuous', backgroundColor: theme.colors.mediaPlaceholder }} />
      {/* The two lines a tile has, so nothing under the grid moves as the shots land. */}
      <View style={{ height: appTheme.type.bodySm.lineHeight + appTheme.type.caption.lineHeight }} />
    </View>
  );
}
