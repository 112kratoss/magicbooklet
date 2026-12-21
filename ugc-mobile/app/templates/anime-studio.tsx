import { AiDataConsentOnOpen } from '@/components/ai-data-consent-on-open';
import { AnimeStudioScreen } from '@/components/anime-studio-screen';
import { ContentPolicyGate } from '@/components/content-policy-gate';

export default function AnimeStudioRoute() {
  return (
    <ContentPolicyGate>
      <AiDataConsentOnOpen />
      <AnimeStudioScreen />
    </ContentPolicyGate>
  );
}
