import { Layers } from 'lucide-react';

import type { ShowcaseMediaItem } from '@/lib/showcase';

import { projectChipLabel, projectOfMedia } from '../../../ugc-mobile/lib/post-project-policy/post-project-policy';

/**
 * What a project's picture says of it on a card, "Project · 29 shots", or its count alone where
 * the card has no room for the words. Nothing on any other post. Each card gives it a corner that
 * is free there.
 */
export default function ProjectChip({ mediaItems, countOnly = false, className = '' }: {
  mediaItems: ShowcaseMediaItem[];
  countOnly?: boolean;
  className?: string;
}) {
  const project = projectOfMedia(mediaItems);
  if (!project) return null;
  const { text, spoken } = projectChipLabel(project);
  return (
    <span
      data-testid="project-chip"
      className={`${className} pointer-events-none inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/65 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-md`}
    >
      <Layers className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="sr-only">{spoken}</span>
      <span aria-hidden="true" className="tabular-nums">{countOnly ? project.shotCount : text}</span>
    </span>
  );
}
