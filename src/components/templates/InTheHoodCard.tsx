import { IN_THE_HOOD_NAME, IN_THE_HOOD_TAGLINE } from '../../../ugc-mobile/lib/in-the-hood-policy/in-the-hood-policy';

import inTheHoodPoster from './in-the-hood-poster.webp';
import { StudioTemplateCard } from './TemplatePrimitives';

/** Its poster is where the first film the template made opens, as in the app. */
export function InTheHoodCard() {
  return (
    <StudioTemplateCard
      href="/templates/in-the-hood"
      name={IN_THE_HOOD_NAME}
      tagline={IN_THE_HOOD_TAGLINE}
      action="Make a clip"
      poster={inTheHoodPoster.src}
    />
  );
}
