/** Who puts moments into a prompt's ACTION. A lane adds its own at the end (layout-handoff-moments.ts says how). */

import { effectMoments } from './layout-effects-moments';
import type { LayoutMomentProvider } from './layout-handoff-moments';
import { faceMoments } from './layout-face-moments';
import { crowdMoments } from './layout-handoff-crowd';
import { fightMoments } from './layout-handoff-fight';
import { movementMoments } from './layout-handoff-movement';

export const LAYOUT_MOMENT_PROVIDERS: readonly LayoutMomentProvider[] = [
  movementMoments,
  fightMoments,
  faceMoments,
  effectMoments,
  crowdMoments,
];
