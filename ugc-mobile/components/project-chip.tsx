import { Layers } from 'lucide-react-native';
import { Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { hexWithAlpha } from '@/lib/eased-fade';
import { projectChipLabel, type ProjectSummary } from '@/lib/post-project-policy/post-project-policy';
import { appTheme, mediaColors } from '@/lib/theme';

/**
 * What a project's picture says of it on a card (owner, 2026-12-23): "Project · 28 shots", or its
 * count alone on a tile, which has no room for the words and says them in its own label. It is
 * drawn over pictures, so its colours are the media's own in both schemes; never a control. Each
 * surface gives it a corner that is free there.
 */
export function ProjectChip({ project, countOnly = false, style }: {
  project: ProjectSummary;
  countOnly?: boolean;
  /** Its place over the picture. */
  style?: StyleProp<ViewStyle>;
}) {
  const label = projectChipLabel(project);
  return (
    <View
      accessible={!countOnly}
      accessibilityRole="text"
      accessibilityLabel={label.spoken}
      pointerEvents="none"
      testID="project-chip"
      style={[{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        borderRadius: appTheme.radii.pill,
        borderWidth: 1,
        borderColor: hexWithAlpha(mediaColors.onMedia, 0.1),
        backgroundColor: hexWithAlpha(mediaColors.mediaGround, 0.68),
        paddingHorizontal: countOnly ? 8 : 10,
        paddingVertical: 3,
      }, style]}
    >
      <Layers size={appTheme.icon.xs} color={mediaColors.onMedia} />
      <Text
        numberOfLines={1}
        style={{ color: mediaColors.onMedia, ...appTheme.type.caption, fontWeight: '800', fontVariant: ['tabular-nums'] }}
      >
        {countOnly ? project.shotCount : label.text}
      </Text>
    </View>
  );
}

/** A tile's label with what its chip counts: "Open King of anime, project with 28 shots". */
export function withSpokenProject(label: string, project: ProjectSummary | null): string {
  return project ? `${label}, ${projectChipLabel(project).spoken.toLowerCase()}` : label;
}
