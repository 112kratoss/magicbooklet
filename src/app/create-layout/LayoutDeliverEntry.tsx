'use client';

import dynamic from 'next/dynamic';

import { Surface, Text } from '@/components/DesignSystem';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';

import { STUDIO_SECTION_STYLE } from './layout-studio-styles';
import { StudioSectionTitle } from './LayoutStudioFields';

function DeliverLoading() {
  return (
    <Surface variant="panel" padding="sm" className="rounded-3xl">
      <StudioSectionTitle>{LAYOUT_STUDIO_WORDS.deliver.modelTitle}</StudioSectionTitle>
      <div style={STUDIO_SECTION_STYLE} role="status">
        <Text variant="bodySm">{LAYOUT_STUDIO_WORDS.deliver.modelsLoading}</Text>
      </div>
    </Surface>
  );
}

// Deliver's panel reads the model catalog as the creators do, which the rest of the studio has no
// use for: it arrives when Deliver is first opened, as the encoder does.
const LayoutDeliverPanel = dynamic(() => import('./LayoutDeliverPanel'), { ssr: false, loading: DeliverLoading });

export default LayoutDeliverPanel;
