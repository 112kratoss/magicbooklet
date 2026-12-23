import { AiDataConsentOnOpen } from '@/components/ai-data-consent-on-open';
import { ContentPolicyGate } from '@/components/content-policy-gate';
import { InTheHoodScreen } from '@/components/in-the-hood-screen';

export default function InTheHoodRoute() {
  return (
    <ContentPolicyGate>
      <AiDataConsentOnOpen />
      <InTheHoodScreen />
    </ContentPolicyGate>
  );
}
