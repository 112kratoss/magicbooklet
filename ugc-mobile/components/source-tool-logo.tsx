import { Image } from 'expo-image';
import { View } from 'react-native';
import Svg, { Rect, Text as SvgText } from 'react-native-svg';

import { sourceToolBrand } from '@/lib/source-tool-brand/source-tool-brand';
import { useAppTheme } from '@/lib/theme-context';

// The app icon at 96 px: sharp up to 32 pt at 3x, and a fraction of icon.png's weight.
import APP_ICON from '@/assets/images/favicon.png';

/**
 * A Made With tool's tile, drawn beside its name in the composer's picker and
 * on a feed card's "made with" line (`lib/source-tool-brand`): the app's own
 * icon for a post made here, the brand's colour and monogram for any other.
 * A picture, not words: the name beside it is what a screen reader hears, so
 * the tile is hidden from it, and its letters are drawn as a graphic, not as
 * type held to the 11 pt floor.
 */
export function SourceToolLogo({ slug, label, size = 20 }: { slug?: string | null; label?: string | null; size?: number }) {
  const theme = useAppTheme();
  const brand = sourceToolBrand({ slug, label });
  const radius = Math.round(size * 0.28);

  if (brand.kind === 'app') {
    return (
      // The corner is cut by the View: expo-image's style takes no borderCurve.
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ width: size, height: size, borderRadius: radius, borderCurve: 'continuous', overflow: 'hidden' }}
      >
        <Image source={APP_ICON} style={{ width: size, height: size }} contentFit="cover" />
      </View>
    );
  }

  const fontSize = brand.letters.length > 1 ? 10 : 13;
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Rect
        x={0.5}
        y={0.5}
        width={23}
        height={23}
        rx={6.5}
        fill={brand.fill}
        stroke={theme.colors.border}
        strokeWidth={1}
      />
      <SvgText
        x={12}
        y={12 + fontSize * 0.36}
        textAnchor="middle"
        fontSize={fontSize}
        fontWeight="800"
        fill={brand.ink}
      >
        {brand.letters}
      </SvgText>
    </Svg>
  );
}
