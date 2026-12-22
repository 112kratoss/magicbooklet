import { AiDataConsentOnOpen } from '@/components/ai-data-consent-on-open';
import { ContentPolicyGate } from '@/components/content-policy-gate';
import { MangaToAnimeScreen } from '@/components/manga-to-anime-screen';

export default function MangaToAnimeRoute() {
  return (
    <ContentPolicyGate>
      <AiDataConsentOnOpen />
      <MangaToAnimeScreen />
    </ContentPolicyGate>
  );
}
